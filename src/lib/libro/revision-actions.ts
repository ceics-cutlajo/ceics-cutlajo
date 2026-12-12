"use server";

/**
 * Lo que hace el revisor par: guardar el borrador de su revisión y emitirla.
 *
 * Emitir genera el acta firmada y el dictamen editorial en PDF y cierra la revisión. Es
 * repetible sin riesgo: si algo falla a medio camino, volver a emitir retoma
 * el MISMO folio (una sola acta viva por revisión, por índice único).
 */
import { randomUUID } from "node:crypto";
import { SHA256_PLANTILLA_CC } from "./acta/plantilla-editorial";
import { textosCC } from "./editorial";
import { generarDictamenEditorialPdf } from "./acta/generar-dictamen-editorial";
import { revalidatePath } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";
import { fechaLarga, hoyIso } from "@/lib/actas/formatos";
import { errorDeTextoNoImprimible } from "@/lib/pdf/oficio-base";
import { BUCKET_LIBRO, DICTAMEN_ACTA } from "./constantes";
import { RUTA_LIBRO } from "./rutas";
import {
  normalizarBorrador,
  observacionesEscritas,
  validarParaEmitir,
  type BorradorRevision,
} from "./reglas";
import {
  asignacionVigente,
  nombrePerfil,
  nombrePerfilConGrado,
  obtenerSesionLibro,
  tienePerfil,
  type RevisorConPerfil,
} from "./sesion";
import { obtenerCapitulo, obtenerConfigLibro } from "./queries";
import { generarActaRevisionPdf } from "./acta/generar-acta-revision";
import {
  folioActaLibro,
  hashFolioLibro,
  pathActaLibro,
  sha256Hex,
} from "./acta/formatos";
import { revisarFirmaPng } from "./firma-png";
import { esUuid, registrarEvento, SESION_TERMINADA, urlBase } from "./bitacora";
import { diaMexico } from "./fechas";
import type { DatosImpresosActa, ResultadoAccion } from "./tipos";

type Admin = ReturnType<typeof createAdminClient>;

type FilaRevision = { id: string; estado: "borrador" | "emitida" };

async function revisorDe(
  capituloId: string,
): Promise<
  | { ok: true; u: RevisorConPerfil; asignacionId: string; admin: Admin }
  | { ok: false; error: string }
> {
  const u = await obtenerSesionLibro();
  if (!u) return { ok: false, error: SESION_TERMINADA };
  if (!tienePerfil(u)) {
    return { ok: false, error: "Completa tus datos antes de revisar." };
  }
  if (!esUuid(capituloId)) return { ok: false, error: "Capítulo no válido." };
  const asignacion = await asignacionVigente(u.email, capituloId);
  if (!asignacion) {
    return { ok: false, error: "Este capítulo no está asignado a tu cuenta." };
  }
  return {
    ok: true,
    u,
    asignacionId: asignacion.id,
    admin: createAdminClient(),
  };
}

/** La revisión (ronda 1) de esa asignación; la crea vacía si no existe. */
async function obtenerOCrearRevision(
  admin: Admin,
  o: { asignacionId: string; capituloId: string; usuarioId: string },
): Promise<FilaRevision | null> {
  const buscar = async () =>
    (
      await admin
        .from("libro_revisiones")
        .select("id, estado")
        .eq("asignacion_id", o.asignacionId)
        .eq("ronda", 1)
        .maybeSingle()
    ).data as FilaRevision | null;

  const existente = await buscar();
  if (existente) return existente;
  const { data } = await admin
    .from("libro_revisiones")
    .insert({
      asignacion_id: o.asignacionId,
      capitulo_id: o.capituloId,
      revisor_usuario_id: o.usuarioId,
      ronda: 1,
    })
    .select("id, estado")
    .single();
  // Si otra pestaña la creó en el mismo instante, se toma esa.
  return (data as FilaRevision | null) ?? (await buscar());
}

const YA_EMITIDA = "Esta revisión ya se emitió y no admite cambios.";

/**
 * Guarda lo escrito hasta ahora. Nunca rechaza el texto: si hay un carácter
 * que el acta no podrá imprimir (un emoji, por ejemplo) lo guarda igual y lo
 * avisa, para que se corrija antes de emitir.
 */
export async function guardarBorradorAction(input: {
  capituloId: string;
  borrador: unknown;
}): Promise<ResultadoAccion<{ aviso: string | null }>> {
  const r = await revisorDe(input.capituloId);
  if (!r.ok) return r;
  const { admin, u } = r;

  const borrador = normalizarBorrador(input.borrador);
  const revision = await obtenerOCrearRevision(admin, {
    asignacionId: r.asignacionId,
    capituloId: input.capituloId,
    usuarioId: u.usuarioId,
  });
  if (!revision) return { ok: false, error: "No se pudo guardar tu borrador." };
  if (revision.estado === "emitida") return { ok: false, error: YA_EMITIDA };

  const { error } = await admin
    .from("libro_revisiones")
    .update({ borrador, updated_at: new Date().toISOString() })
    .eq("id", revision.id)
    .eq("estado", "borrador");
  if (error) {
    console.error("[libro/revision] borrador:", error.message);
    return { ok: false, error: "No se pudo guardar tu borrador." };
  }
  return {
    ok: true,
    data: { aviso: await errorDeTextoNoImprimible(textosDe(borrador)) },
  };
}

function textosDe(b: BorradorRevision): string[] {
  return [
    b.comentario_general,
    ...textosCC(b.editorial),
    ...b.observaciones.flatMap((o) => [o.ubicacion, o.texto]),
  ];
}

type ActaViva = {
  id: string;
  anio: number;
  consecutivo: number;
  folio: string;
  fecha_emision: string;
  estado: "en_proceso" | "vigente";
};

const COLUMNAS_ACTA_VIVA =
  "id, anio, consecutivo, folio, fecha_emision, estado";

async function actaVivaDe(
  admin: Admin,
  revisionId: string,
): Promise<ActaViva | null> {
  const { data } = await admin
    .from("libro_actas")
    .select(COLUMNAS_ACTA_VIVA)
    .eq("revision_id", revisionId)
    .eq("tipo", "revision")
    .in("estado", ["en_proceso", "vigente"])
    .maybeSingle();
  return (data as ActaViva | null) ?? null;
}

/**
 * Aparta el folio: reutiliza el acta en proceso de esta revisión o inserta
 * una con el consecutivo siguiente del año. Si otra emisión tomó ese número
 * en el mismo instante, la base rechaza la fila y se intenta con el que sigue.
 */
async function apartarFolio(
  admin: Admin,
  o: { revisionId: string; capituloId: string; prefijo: string },
): Promise<ActaViva | null> {
  const hoy = hoyIso();
  const anio = Number(hoy.slice(0, 4));

  for (let intento = 0; intento < 6; intento++) {
    const viva = await actaVivaDe(admin, o.revisionId);
    if (viva) {
      if (viva.estado === "vigente" || viva.fecha_emision === hoy) return viva;
      if (viva.anio === anio) {
        // Emisión que quedó a medias otro día: conserva el folio, fecha de hoy.
        await admin
          .from("libro_actas")
          .update({ fecha_emision: hoy })
          .eq("id", viva.id);
        return { ...viva, fecha_emision: hoy };
      }
      // Quedó a medias el año pasado: ese folio ya no corresponde.
      await admin
        .from("libro_actas")
        .update({
          estado: "anulada",
          anulada_at: new Date().toISOString(),
          motivo_anulacion: "Emisión no concluida",
        })
        .eq("id", viva.id);
    }

    const { data: delAnio } = await admin
      .from("libro_actas")
      .select("consecutivo")
      .eq("anio", anio);
    const consecutivo =
      Math.max(
        0,
        ...((delAnio ?? []) as Array<{ consecutivo: number }>).map((a) =>
          Number(a.consecutivo),
        ),
      ) + 1;
    const { data, error } = await admin
      .from("libro_actas")
      .insert({
        tipo: "revision",
        revision_id: o.revisionId,
        capitulo_id: o.capituloId,
        anio,
        consecutivo,
        folio: folioActaLibro(o.prefijo, anio, consecutivo),
        fecha_emision: hoy,
        estado: "en_proceso",
      })
      .select(COLUMNAS_ACTA_VIVA)
      .single();
    if (data) return data as ActaViva;
    if (error?.code !== "23505") {
      console.error("[libro/revision] folio:", error?.message);
      return null;
    }
    // 23505: alguien tomó ese consecutivo (o esta misma revisión ya tiene
    // acta en proceso por otro clic). Se vuelve a mirar y se reintenta.
  }
  return null;
}

export type RevisionEmitida = { actaId: string; folio: string };

/** Deja las observaciones de la revisión exactamente como las dice el acta. */
async function escribirObservaciones(
  admin: Admin,
  revisionId: string,
  observaciones: Array<{ ubicacion: string; texto: string }>,
): Promise<boolean> {
  await admin
    .from("libro_observaciones")
    .delete()
    .eq("revision_id", revisionId);
  if (observaciones.length === 0) return true;
  const { error } = await admin.from("libro_observaciones").insert(
    observaciones.map((o, i) => ({
      revision_id: revisionId,
      numero: i + 1,
      ubicacion: o.ubicacion,
      texto: o.texto,
    })),
  );
  // 23505: otro intento del mismo revisor las está escribiendo en este
  // instante, con el mismo contenido (ambos copian lo impreso en el acta).
  if (error && error.code !== "23505") {
    console.error("[libro/revision] observaciones:", error.message);
    return false;
  }
  return true;
}

/**
 * Cierra la revisión con lo que quedó impreso en su acta ya vigente. Sirve al
 * terminar una emisión, al retomar una que se interrumpió en el último paso y
 * cuando otra ventana del mismo revisor emitió primero. Repetirlo no cambia
 * nada: la revisión solo se cierra si seguía en borrador.
 */
async function cerrarConLoImpreso(
  admin: Admin,
  o: { revisionId: string; actaId: string; versionId: string },
): Promise<boolean> {
  const { data: acta } = await admin
    .from("libro_actas")
    .select("datos, emitida_at")
    .eq("id", o.actaId)
    .eq("estado", "vigente")
    .maybeSingle();
  const impreso = (acta?.datos ?? null) as DatosImpresosActa | null;
  if (!impreso) return false;

  const { data: revision } = await admin
    .from("libro_revisiones")
    .select("estado")
    .eq("id", o.revisionId)
    .maybeSingle();
  if (!revision) return false;
  if (revision.estado === "emitida") return true;

  if (
    !(await escribirObservaciones(admin, o.revisionId, impreso.observaciones))
  ) {
    return false;
  }
  // Un acta vigente nunca debe dejar la revisión a medio cerrar. Si la versión
  // impresa ya no existe (la coordinación la retiró en ese instante), la
  // revisión se cierra sin referencia a ella: lo impreso queda en el acta.
  const versionImpresa = impreso.capitulo.version_id ?? o.versionId;
  const { data: sigue } = await admin
    .from("libro_capitulo_versiones")
    .select("id")
    .eq("id", versionImpresa)
    .maybeSingle();
  const ahora = new Date().toISOString();
  const cerrar = (versionId: string | null) =>
    admin
      .from("libro_revisiones")
      .update({
        estado: "emitida",
        dictamen: impreso.dictamen,
        formulario_respuestas: impreso.editorial?.respuestas ?? null,
        ...(impreso.editorial
          ? {
              borrador: {
                dictamen: impreso.dictamen,
                observaciones: impreso.observaciones,
                comentario_general: impreso.comentario_general,
                declaracion: impreso.declaracion_aceptada ?? false,
                editorial: impreso.editorial.respuestas,
              },
            }
          : {}),
        comentario_general: impreso.comentario_general || null,
        version_id: versionId,
        emitida_at: acta?.emitida_at ?? ahora,
        updated_at: ahora,
      })
      .eq("id", o.revisionId)
      .eq("estado", "borrador");
  let { error } = await cerrar(sigue ? versionImpresa : null);
  // 23503: la versión desapareció entre la consulta y el cierre.
  if (error?.code === "23503") ({ error } = await cerrar(null));
  if (error) {
    console.error("[libro/revision] cerrar revisión:", error.message);
    return false;
  }
  return true;
}

const NO_SE_CERRO = "No se pudo cerrar la revisión. Intenta de nuevo.";

/**
 * Emite la revisión: guarda lo que está en pantalla, genera el acta con la
 * firma del revisor y cierra la revisión.
 *
 * El paso que decide es volver «vigente» el acta en proceso: solo un intento
 * lo logra. Ese intento escribe después las observaciones y cierra la
 * revisión con lo impreso; cualquier otro (doble clic, otra ventana) responde
 * con el acta que quedó, sin tocar nada.
 */
export async function emitirRevisionAction(input: {
  capituloId: string;
  /** Versión del archivo que el revisor tenía a la vista. */
  versionId: string;
  /** Huella de la imagen que se mostró al confirmar esta emisión. */
  firmaConfirmada: string;
  borrador: unknown;
}): Promise<ResultadoAccion<RevisionEmitida>> {
  const r = await revisorDe(input.capituloId);
  if (!r.ok) return r;
  const { admin, u } = r;
  const capituloId = input.capituloId;

  const [config, expediente] = await Promise.all([
    obtenerConfigLibro(),
    obtenerCapitulo(capituloId),
  ]);
  if (!config || !expediente) {
    return { ok: false, error: "No se encontró el capítulo." };
  }
  const { capitulo, versiones } = expediente;
  const version = versiones[0];
  if (!version) {
    return { ok: false, error: "Este capítulo aún no tiene archivo cargado." };
  }

  const revision = await obtenerOCrearRevision(admin, {
    asignacionId: r.asignacionId,
    capituloId,
    usuarioId: u.usuarioId,
  });
  if (!revision) return { ok: false, error: "No se pudo abrir tu revisión." };

  // ¿Ya estaba emitida (doble clic, otra pestaña)? Se responde con su acta.
  if (revision.estado === "emitida") {
    const previa = await actaVivaDe(admin, revision.id);
    return previa?.estado === "vigente"
      ? { ok: true, data: { actaId: previa.id, folio: previa.folio } }
      : { ok: false, error: YA_EMITIDA };
  }

  // ¿El acta ya había quedado y solo faltó cerrar la revisión? (un intento
  // anterior se interrumpió en el último paso): se cierra con lo impreso.
  const pendienteDeCierre = await actaVivaDe(admin, revision.id);
  if (pendienteDeCierre?.estado === "vigente") {
    const cerrada = await cerrarConLoImpreso(admin, {
      revisionId: revision.id,
      actaId: pendienteDeCierre.id,
      versionId: version.id,
    });
    if (!cerrada) return { ok: false, error: NO_SE_CERRO };
    revalidatePath(RUTA_LIBRO, "layout");
    return {
      ok: true,
      data: { actaId: pendienteDeCierre.id, folio: pendienteDeCierre.folio },
    };
  }

  // Lo escrito se guarda antes que nada: ningún rechazo posterior lo pierde.
  const borrador = normalizarBorrador(input.borrador);
  const { error: errorGuardar } = await admin
    .from("libro_revisiones")
    .update({ borrador, updated_at: new Date().toISOString() })
    .eq("id", revision.id)
    .eq("estado", "borrador");
  if (errorGuardar)
    return { ok: false, error: "No se pudo guardar tu revisión." };

  // El acta certifica la versión que el revisor leyó, no la que haya llegado
  // después: si se cargó otra mientras revisaba, debe verla antes de emitir.
  if (input.versionId !== version.id) {
    return {
      ok: false,
      error:
        "Se cargó una versión nueva de este capítulo mientras lo revisabas. Actualiza la página, revisa la versión nueva y vuelve a emitir.",
    };
  }

  const declaracion = config.declaracion_revisor.trim();
  const valida = validarParaEmitir(borrador, {
    requiereDeclaracion: declaracion.length > 0,
  });
  if (!valida.ok) return valida;

  const dictamen = borrador.dictamen!;
  const observaciones = observacionesEscritas(borrador);
  const comentario = borrador.comentario_general.trim();
  const noImprimible = await errorDeTextoNoImprimible([
    ...textosCC(borrador.editorial),
    capitulo.titulo,
    comentario,
    ...observaciones.flatMap((o) => [o.ubicacion, o.texto]),
  ]);
  if (noImprimible) return { ok: false, error: noImprimible };

  if (!capitulo.titulo?.trim()) {
    return {
      ok: false,
      error:
        "La coordinación debe completar el título del capítulo antes de emitir los documentos. Tu borrador se conserva.",
    };
  }
  // Firma del revisor.
  if (!u.perfil.firma_storage_path) {
    return {
      ok: false,
      error: "Falta tu firma. Súbela en «Mis datos» y vuelve a emitir.",
    };
  }
  const { data: archivoFirma } = await admin.storage
    .from(BUCKET_LIBRO)
    .download(u.perfil.firma_storage_path);
  const firma = archivoFirma
    ? new Uint8Array(await archivoFirma.arrayBuffer())
    : null;
  if (!firma || !revisarFirmaPng(firma).ok) {
    return {
      ok: false,
      error:
        "No se pudo leer tu firma. Vuelve a subirla en «Mis datos» e intenta de nuevo.",
    };
  }
  // La ruta de la firma se reutiliza. Comparamos los mismos bytes que
  // insertaremos en el acta, antes de reservar un folio o generar los PDF.
  if (input.firmaConfirmada !== sha256Hex(firma)) {
    return {
      ok: false,
      error:
        "La firma cambió o falta confirmarla. Tu borrador se guardó. Vuelve a abrir la vista previa y verifica la firma antes de emitir.",
    };
  }

  // La plantilla privada solo se solicita en el servidor y al emitir.
  const { data: formato } = await admin
    .from("libro_config")
    .select("formulario_editorial")
    .eq("id", 1)
    .maybeSingle();
  const base = formato?.formulario_editorial?.plantilla_cc;
  const plantilla =
    typeof base === "string" ? Buffer.from(base, "base64") : null;
  if (!plantilla || sha256Hex(plantilla) !== SHA256_PLANTILLA_CC) {
    return {
      ok: false,
      error:
        "La plantilla de la editorial no está disponible. Avisa a la coordinación. Tu borrador se conserva.",
    };
  }
  const acta = await apartarFolio(admin, {
    revisionId: revision.id,
    capituloId,
    prefijo: config.prefijo_folio,
  });
  if (!acta) {
    return {
      ok: false,
      error: "No se pudo asignar el folio del acta. Intenta de nuevo.",
    };
  }

  /** Otro intento del mismo revisor dejó el acta vigente: se responde con ella. */
  const responderConLaVigente = async (
    vigente: ActaViva,
  ): Promise<ResultadoAccion<RevisionEmitida>> => {
    const cerrada = await cerrarConLoImpreso(admin, {
      revisionId: revision.id,
      actaId: vigente.id,
      versionId: version.id,
    });
    if (!cerrada) return { ok: false, error: NO_SE_CERRO };
    revalidatePath(RUTA_LIBRO, "layout");
    return { ok: true, data: { actaId: vigente.id, folio: vigente.folio } };
  };
  if (acta.estado === "vigente") return responderConLaVigente(acta);

  let pdfCC: Buffer;
  try {
    pdfCC = await generarDictamenEditorialPdf({
      titulo: capitulo.titulo,
      dictamen,
      respuestas: borrador.editorial,
      plantilla,
    });
  } catch {
    return {
      ok: false,
      error:
        "No se pudo preparar el dictamen editorial. Revisa los textos o avisa a la coordinación. Tu borrador se conserva.",
    };
  }
  const huellaCC = sha256Hex(pdfCC);
  const hash = hashFolioLibro({
    sha256_editorial: huellaCC,
    folio: acta.folio,
    capitulo_numero: capitulo.numero,
    codigo_udg: u.perfil.codigo_udg,
    fecha_emision_iso: acta.fecha_emision,
    dictamen,
    observaciones,
    comentario_general: comentario,
  });
  const versionTexto = `${version.version} (recibida el ${fechaLarga(
    diaMexico(version.created_at),
  )})`;

  let pdf: Buffer;
  try {
    pdf = await generarActaRevisionPdf({
      folio: acta.folio,
      fecha_emision_larga: fechaLarga(acta.fecha_emision),
      membrete_linea3: config.encabezado_linea3,
      obra_titulo: config.titulo_obra,
      capitulo: {
        numero: capitulo.numero,
        titulo: capitulo.titulo,
        version: versionTexto,
      },
      revisor: {
        nombre: nombrePerfilConGrado(u.perfil),
        codigo_udg: u.perfil.codigo_udg,
        adscripcion: config.adscripcion_revisores,
        cargo_lineas: ["Revisor(a) par", config.cargo_revisor_linea].filter(
          (l) => l.trim().length > 0,
        ),
      },
      dictamen: DICTAMEN_ACTA[dictamen],
      observaciones,
      comentario_general: comentario,
      declaracion,
      lema_anual: config.lema_anual.trim(),
      firma_png: firma,
      verificacion: { hash, url: `${urlBase()}${RUTA_LIBRO}/v/${hash}` },
    });
  } catch (e) {
    console.error("[libro/revision] acta:", e);
    return {
      ok: false,
      error:
        e instanceof Error && /imprim/i.test(e.message)
          ? e.message
          : "No se pudo generar el acta. Intenta de nuevo.",
    };
  }

  // La ruta lleva la huella del archivo: cada intento escribe el suyo y la
  // huella guardada en el acta siempre corresponde al PDF de esa ruta.
  const huella = sha256Hex(pdf);
  // Cada intento tiene rutas propias. Un doble clic nunca elimina uno de los
  // dos PDF ganadores, ni siquiera si los bytes resultan idénticos.
  const intento = randomUUID();
  const ruta = pathActaLibro(capituloId, acta.folio + "-" + intento, huella);
  const rutaCC = pathActaLibro(
    capituloId,
    "CC-" + acta.folio + "-" + intento,
    huellaCC,
  );
  const almacen = admin.storage.from(BUCKET_LIBRO);
  const descartarPdf = async () => {
    const limpieza = await almacen.remove([ruta, rutaCC]);
    if (limpieza.error)
      console.error("[libro/revision] limpiar intento", limpieza.error.message);
  };
  const { error: errorSubida } = await admin.storage
    .from(BUCKET_LIBRO)
    .upload(ruta, pdf, { contentType: "application/pdf", upsert: false });
  if (errorSubida) {
    await descartarPdf();
    console.error("[libro/revision] guardar acta:", errorSubida.message);
    return {
      ok: false,
      error: "No se pudo guardar el acta. Intenta de nuevo.",
    };
  }
  const { error: errorCC } = await almacen.upload(rutaCC, pdfCC, {
    contentType: "application/pdf",
    upsert: false,
  });
  if (errorCC) {
    await descartarPdf();
    return {
      ok: false,
      error:
        "No se pudo guardar el dictamen editorial. Tu revisión sigue en borrador. Inténtalo de nuevo.",
    };
  }

  // Si la coordinación retiró la asignación mientras se generaba el acta, no
  // se emite.
  if (!(await asignacionVigente(u.email, capituloId))) {
    await descartarPdf();
    return {
      ok: false,
      error: "Este capítulo ya no está asignado a tu cuenta.",
    };
  }
  // Tampoco si en ese rato la versión dejó de ser la vigente (se cargó otra o
  // se retiró): el acta solo certifica el archivo que sigue en el expediente.
  const { data: ultimas } = await admin
    .from("libro_capitulo_versiones")
    .select("id")
    .eq("capitulo_id", capituloId)
    .order("version", { ascending: false })
    .limit(1);
  if (((ultimas ?? []) as Array<{ id: string }>)[0]?.id !== version.id) {
    await descartarPdf();
    return {
      ok: false,
      error:
        "El archivo de este capítulo cambió mientras se generaba tu acta. Actualiza la página, revisa la versión vigente y vuelve a emitir.",
    };
  }

  const ahora = new Date().toISOString();
  const datos: DatosImpresosActa = {
    declaracion_aceptada: !!declaracion && borrador.declaracion,
    editorial: {
      respuestas: borrador.editorial,
      storage_path: rutaCC,
      sha256: huellaCC,
    },
    obra_titulo: config.titulo_obra,
    capitulo: {
      numero: capitulo.numero,
      titulo: capitulo.titulo,
      version: versionTexto,
      version_id: version.id,
    },
    revisor: {
      nombre: nombrePerfil(u.perfil),
      grado: u.perfil.grado,
      codigo_udg: u.perfil.codigo_udg,
      email: u.email,
    },
    dictamen,
    observaciones,
    comentario_general: comentario,
  };

  // Paso que decide: el acta en proceso pasa a vigente una sola vez.
  const { data: ganada, error: errorActa } = await admin
    .from("libro_actas")
    .update({
      estado: "vigente",
      hash_folio: hash,
      storage_path: ruta,
      sha256: huella,
      datos,
      emitida_at: ahora,
    })
    .eq("id", acta.id)
    .eq("estado", "en_proceso")
    .select("id");
  if (errorActa) {
    // Si la escritura sí se confirmó y se perdió la respuesta, conservar ambos PDF.
    const chequeo = await admin
      .from("libro_actas")
      .select("estado, storage_path")
      .eq("id", acta.id)
      .maybeSingle();
    if (!chequeo.error && chequeo.data?.storage_path !== ruta)
      await descartarPdf();
    console.error("[libro/revision] cerrar acta:", errorActa.message);
    return { ok: false, error: "No se pudo cerrar el acta. Intenta de nuevo." };
  }
  if ((ganada ?? []).length === 0) {
    // Otro intento la cerró primero (o el acta ya no existe).
    const { data: quedo, error: lecturaFallida } = await admin
      .from("libro_actas")
      .select(`${COLUMNAS_ACTA_VIVA}, storage_path`)
      .eq("id", acta.id)
      .maybeSingle();
    const vigente = quedo as
      | (ActaViva & { storage_path: string | null })
      | null;
    if (!lecturaFallida && vigente?.storage_path !== ruta) await descartarPdf();
    return vigente?.estado === "vigente"
      ? responderConLaVigente(vigente)
      : { ok: false, error: "No se pudo cerrar el acta. Intenta de nuevo." };
  }

  const cerrada = await cerrarConLoImpreso(admin, {
    revisionId: revision.id,
    actaId: acta.id,
    versionId: version.id,
  });
  if (!cerrada) return { ok: false, error: NO_SE_CERRO };

  await registrarEvento({
    tipo: "revision_emitida",
    actorEmail: u.email,
    capituloId,
    detalle: {
      folio: acta.folio,
      dictamen,
      observaciones: observaciones.length,
    },
  });
  revalidatePath(RUTA_LIBRO, "layout");
  return { ok: true, data: { actaId: acta.id, folio: acta.folio } };
}
