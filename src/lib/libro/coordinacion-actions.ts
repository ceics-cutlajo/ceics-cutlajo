"use server";

/**
 * Acciones de la coordinación del libro: cargar capítulos, asignar revisores,
 * administrar el equipo y la configuración, y reabrir una revisión emitida
 * por error. Todas comprueban que quien llama pertenezca a `libro_equipo`.
 */
import { randomBytes } from "node:crypto";
import { revalidatePath } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";
import { obtenerExpedienteCapitulo } from "./queries";
import { EVENTO_MENORES } from "./seguimiento";
import { esCorreoLibro } from "./correos";
import { errorDeTextoNoImprimible } from "@/lib/pdf/oficio-base";
import { BUCKET_LIBRO, NUMERO_CAPITULO_PRUEBA, LIMITE_PDF_CAPITULO_BYTES } from "./constantes";
import { RUTA_LIBRO } from "./rutas";
import {
  normalizarCorreo,
  normalizarBorrador,
  parsearAsignaciones,
  type ErrorAsignacion,
} from "./reglas";
import { obtenerSesionLibro, type UsuarioLibro } from "./sesion";
import { esPathDeCapitulo, pathCapitulo } from "./acta/formatos";
import {
  esUuid,
  registrarEvento,
  SESION_TERMINADA,
  SOLO_COORDINACION,
} from "./bitacora";
import type { ResultadoAccion } from "./tipos";

type Admin = ReturnType<typeof createAdminClient>;

async function coordinador(): Promise<
  { ok: true; u: UsuarioLibro; admin: Admin } | { ok: false; error: string }
> {
  const u = await obtenerSesionLibro();
  if (!u) return { ok: false, error: SESION_TERMINADA };
  if (!u.esCoordinador) return { ok: false, error: SOLO_COORDINACION };
  return { ok: true, u, admin: createAdminClient() };
}

const limpio = (v: unknown, max: number) =>
  String(v ?? "").trim().replace(/\s+/g, " ").slice(0, max);

function refrescar(): void {
  revalidatePath(RUTA_LIBRO, "layout");
}

// ---------------------------------------------------------------------------
// Capítulos
// ---------------------------------------------------------------------------

export type SubidaPreparada = {
  capituloId: string;
  version: number;
  path: string;
  token: string;
};

/**
 * Paso 1 de la carga de un PDF: asegura la fila del capítulo y entrega un
 * permiso de subida de un solo uso. El archivo viaja del navegador directo al
 * almacén (los capítulos pesan más de lo que admite una acción de servidor).
 */
export async function prepararSubidaAction(input: {
  numero: number;
  titulo: string;
  tamano: number;
}): Promise<ResultadoAccion<SubidaPreparada>> {
  const c = await coordinador();
  if (!c.ok) return c;
  const { admin, u } = c;

  const numero = Number(input.numero);
  if (!Number.isInteger(numero) || numero < 0 || numero > 999) {
    return { ok: false, error: "El número de capítulo debe estar entre 0 y 999." };
  }
  const tamano = Number(input.tamano);
  if (!Number.isFinite(tamano) || tamano <= 0) {
    return { ok: false, error: "El archivo está vacío." };
  }
  if (tamano > LIMITE_PDF_CAPITULO_BYTES) {
    return { ok: false, error: "El PDF supera el tamaño máximo de 50 MB." };
  }
  const titulo = limpio(input.titulo, 300);
  const noImprimible = await errorDeTextoNoImprimible(titulo);
  if (noImprimible) return { ok: false, error: `Título: ${noImprimible}` };

  let { data: capitulo } = await admin
    .from("libro_capitulos")
    .select("id, titulo")
    .eq("numero", numero)
    .maybeSingle();
  if (!capitulo) {
    const alta = await admin
      .from("libro_capitulos")
      .insert({ numero, titulo })
      .select("id, titulo")
      .single();
    capitulo = alta.data;
    if (!capitulo) {
      // Otra carga simultánea creó el mismo número: se usa esa fila.
      const otra = await admin
        .from("libro_capitulos")
        .select("id, titulo")
        .eq("numero", numero)
        .maybeSingle();
      capitulo = otra.data;
    }
    if (!capitulo) {
      console.error("[libro/coordinacion] alta de capítulo:", alta.error?.message);
      return { ok: false, error: "No se pudo registrar el capítulo." };
    }
    await registrarEvento({
      tipo: "capitulo_creado",
      actorEmail: u.email,
      capituloId: capitulo.id,
      detalle: { numero },
    });
  } else if (titulo && titulo !== capitulo.titulo) {
    await admin
      .from("libro_capitulos")
      .update({ titulo, updated_at: new Date().toISOString() })
      .eq("id", capitulo.id);
  }

  const { data: versiones } = await admin
    .from("libro_capitulo_versiones")
    .select("version")
    .eq("capitulo_id", capitulo.id);
  const version =
    Math.max(0, ...((versiones ?? []) as Array<{ version: number }>).map((v) => v.version)) + 1;

  const path = pathCapitulo(capitulo.id, version, randomBytes(6).toString("hex"));
  const { data: firmada, error } = await admin.storage
    .from(BUCKET_LIBRO)
    .createSignedUploadUrl(path);
  if (error || !firmada?.token) {
    console.error("[libro/coordinacion] permiso de subida:", error?.message);
    return { ok: false, error: "No se pudo preparar la carga del archivo." };
  }
  return {
    ok: true,
    data: { capituloId: capitulo.id, version, path, token: firmada.token },
  };
}

/** Primeros bytes y tamaño de un objeto del almacén, sin bajarlo completo. */
async function inspeccionarObjeto(
  admin: Admin,
  path: string,
): Promise<{ cabecera: Uint8Array; tamano: number } | null> {
  const { data } = await admin.storage.from(BUCKET_LIBRO).createSignedUrl(path, 60);
  if (!data?.signedUrl) return null;
  // Con señal propia, Next no guarda una copia de la respuesta; sin ella la
  // duplica, y cancelar una sola de las dos copias no termina nunca.
  const corte = new AbortController();
  try {
    const r = await fetch(data.signedUrl, {
      headers: { Range: "bytes=0-15" },
      cache: "no-store",
      signal: corte.signal,
    });
    if (!r.ok || !r.body) return null;
    const total = /\/(\d+)\s*$/.exec(r.headers.get("content-range") ?? "");
    const tamano = total
      ? Number(total[1])
      : Number(r.headers.get("content-length") ?? NaN);
    const lector = r.body.getReader();
    const { value } = await lector.read();
    // No se espera la cancelación: basta con soltar la descarga (si el
    // almacén ignorara el rango, aquí se corta en vez de bajar todo el PDF).
    void lector.cancel().catch(() => {});
    if (!value || !Number.isFinite(tamano)) return null;
    return { cabecera: value.slice(0, 16), tamano };
  } catch {
    return null;
  } finally {
    corte.abort();
  }
}

/**
 * Paso 2: el servidor comprueba lo que realmente quedó en el almacén (que sea
 * un PDF, de tamaño permitido y en la ruta que él mismo entregó) y solo
 * entonces registra la versión. Si no pasa, borra el archivo.
 */
export async function confirmarSubidaAction(input: {
  capituloId: string;
  version: number;
  path: string;
  nombreOriginal: string;
}): Promise<ResultadoAccion<{ version: number }>> {
  const c = await coordinador();
  if (!c.ok) return c;
  const { admin, u } = c;

  const version = Number(input.version);
  if (
    !esUuid(input.capituloId) ||
    !Number.isInteger(version) ||
    version < 1 ||
    typeof input.path !== "string" ||
    !esPathDeCapitulo(input.path, input.capituloId, version)
  ) {
    return { ok: false, error: "La carga no corresponde a este capítulo." };
  }
  const path = input.path;
  const descartar = async (error: string): Promise<ResultadoAccion<never>> => {
    await admin.storage.from(BUCKET_LIBRO).remove([path]);
    return { ok: false, error };
  };

  const objeto = await inspeccionarObjeto(admin, path);
  if (!objeto) {
    return {
      ok: false,
      error: "El archivo no llegó completo al almacén. Vuelve a cargarlo.",
    };
  }
  if (objeto.tamano > LIMITE_PDF_CAPITULO_BYTES) {
    return descartar("El PDF supera el tamaño máximo de 50 MB.");
  }
  const firma = Buffer.from(objeto.cabecera.slice(0, 5)).toString("latin1");
  if (firma !== "%PDF-") {
    return descartar("El archivo no es un PDF válido (se descartó).");
  }

  const { error } = await admin.from("libro_capitulo_versiones").insert({
    capitulo_id: input.capituloId,
    version,
    storage_path: path,
    nombre_original: limpio(input.nombreOriginal, 200) || null,
    tamano_bytes: objeto.tamano,
    subido_por_email: u.email,
  });
  if (error) {
    // ¿Es la misma carga confirmada dos veces? Entonces ya quedó.
    const { data: previa } = await admin
      .from("libro_capitulo_versiones")
      .select("id")
      .eq("storage_path", path)
      .maybeSingle();
    if (previa) return { ok: true, data: { version } };
    console.error("[libro/coordinacion] versión:", error.message);
    return descartar(
      "No se pudo registrar el archivo (otra carga del mismo capítulo llegó antes). Vuelve a cargarlo.",
    );
  }

  await registrarEvento({
    tipo: "capitulo_cargado",
    actorEmail: u.email,
    capituloId: input.capituloId,
    detalle: { version, tamano: objeto.tamano },
  });
  refrescar();
  return { ok: true, data: { version } };
}

export async function guardarCapituloAction(input: {
  capituloId: string;
  numero: number;
  titulo: string;
  autores: string;
}): Promise<ResultadoAccion> {
  const c = await coordinador();
  if (!c.ok) return c;
  const { admin, u } = c;
  if (!esUuid(input.capituloId)) return { ok: false, error: "Capítulo no válido." };
  const numero = Number(input.numero);
  if (!Number.isInteger(numero) || numero < 0 || numero > 999) {
    return { ok: false, error: "El número de capítulo debe estar entre 0 y 999." };
  }
  const titulo = limpio(input.titulo, 300);
  const autores = limpio(input.autores, 600);
  const noImprimible = await errorDeTextoNoImprimible([titulo, autores]);
  if (noImprimible) return { ok: false, error: noImprimible };

  const { data: previo } = await admin
    .from("libro_capitulos")
    .select("numero")
    .eq("id", input.capituloId)
    .maybeSingle();
  if (!previo) return { ok: false, error: "Ese capítulo ya no existe." };
  const numeroAnterior = Number(previo.numero);

  // El capítulo de prueba es el único que se puede eliminar con sus actas:
  // por eso ese número solo se asigna al crear el capítulo. Ningún capítulo
  // real puede pasar a ser «de prueba», ni el de prueba volverse real.
  if (
    numero !== numeroAnterior &&
    (numero === NUMERO_CAPITULO_PRUEBA || numeroAnterior === NUMERO_CAPITULO_PRUEBA)
  ) {
    return {
      ok: false,
      error:
        numero === NUMERO_CAPITULO_PRUEBA
          ? `El número ${NUMERO_CAPITULO_PRUEBA} está reservado para el capítulo de prueba y solo se asigna al cargarlo. Elige otro número.`
          : `El capítulo de prueba conserva el número ${NUMERO_CAPITULO_PRUEBA}. Para un capítulo real, cárgalo con su propio número.`,
    };
  }

  const { data: cambiado, error } = await admin
    .from("libro_capitulos")
    .update({
      numero,
      titulo,
      autores: autores || null,
      updated_at: new Date().toISOString(),
    })
    .eq("id", input.capituloId)
    // Si alguien lo renumeró entre la lectura y este guardado, no se aplica.
    .eq("numero", numeroAnterior)
    .select("id");
  if (!error && (cambiado ?? []).length === 0) {
    return {
      ok: false,
      error: "El capítulo cambió mientras lo editabas. Actualiza la página e intenta de nuevo.",
    };
  }
  if (error) {
    return {
      ok: false,
      error:
        error.code === "23505"
          ? `Ya existe otro capítulo con el número ${numero}.`
          : "No se pudieron guardar los datos del capítulo.",
    };
  }
  await registrarEvento({
    tipo: "capitulo_editado",
    actorEmail: u.email,
    capituloId: input.capituloId,
    detalle:
      numero !== numeroAnterior
        ? { numero_anterior: numeroAnterior, numero }
        : { numero },
  });
  refrescar();
  return { ok: true };
}

/** Visto bueno de coordinación sobre el archivo corregido, sin emitir otra acta. */
export async function validarMenoresAction(input: {
  capituloId: string;
  cierreId: string;
  comprobado: boolean;
}): Promise<ResultadoAccion> {
  const c = await coordinador();
  if (!c.ok) return c;
  if (input?.comprobado !== true || !esUuid(input.capituloId)) {
    return { ok: false, error: "Confirma que revisaste las correcciones." };
  }
  const expediente = await obtenerExpedienteCapitulo(input.capituloId);
  const cierre = expediente?.menores;
  if (!cierre?.corregida || cierre.id !== input.cierreId) {
    return { ok: false, error: "El expediente cambió. Revisa el archivo vigente y los dictámenes." };
  }
  if (!cierre.aprobado) {
    const { error } = await c.admin.from("libro_eventos").insert({
      id: cierre.id, tipo: EVENTO_MENORES, capitulo_id: input.capituloId,
      actor_email: c.u.email, detalle: cierre.detalle,
    });
    if (error && error.code !== "23505") {
      return { ok: false, error: "No se pudo registrar la aprobación. Vuelve a intentarlo." };
    }
  }
  refrescar();
  return { ok: true };
}

/** Quita la versión más reciente de un capítulo si nadie la ha dictaminado. */
export async function quitarVersionAction(input: {
  versionId: string;
}): Promise<ResultadoAccion> {
  const c = await coordinador();
  if (!c.ok) return c;
  const { admin, u } = c;
  if (!esUuid(input.versionId)) return { ok: false, error: "Versión no válida." };

  const { data: version } = await admin
    .from("libro_capitulo_versiones")
    .select("id, capitulo_id, version, storage_path")
    .eq("id", input.versionId)
    .maybeSingle();
  if (!version) return { ok: false, error: "Esa versión ya no existe." };

  const [cierres, { data: hermanas }, { data: usos }, { data: actas }] = await Promise.all([
    admin.from("libro_eventos").select("detalle").eq("tipo", EVENTO_MENORES)
      .eq("capitulo_id", version.capitulo_id),
    admin
      .from("libro_capitulo_versiones")
      .select("version")
      .eq("capitulo_id", version.capitulo_id),
    admin.from("libro_revisiones").select("id").eq("version_id", version.id).limit(1),
    // Un acta vigente puede nombrar la versión aunque su revisión aún no
    // termine de cerrarse (una emisión en curso).
    admin
      .from("libro_actas")
      .select("datos")
      .eq("capitulo_id", version.capitulo_id)
      .eq("estado", "vigente"),
  ]);
  if (cierres.error || !hermanas || !usos || !actas) {
    return { ok: false, error: "No se pudo comprobar el expediente." };
  }
  if (cierres.data?.some(e => e.detalle?.version_corregida === version.id)) {
    return { ok: false, error: "Debes conservar la versión que aprobó coordinación." };
  }
  const certificada = ((actas ?? []) as Array<{ datos: unknown }>).some(
    (a) =>
      (a.datos as { capitulo?: { version_id?: string } } | null)?.capitulo
        ?.version_id === version.id,
  );
  const ultima = Math.max(
    ...((hermanas ?? []) as Array<{ version: number }>).map((v) => v.version),
  );
  if (version.version !== ultima) {
    return { ok: false, error: "Solo se puede quitar la versión más reciente." };
  }
  if ((usos ?? []).length > 0 || certificada) {
    return {
      ok: false,
      error: "Esta versión ya tiene una revisión emitida y debe conservarse.",
    };
  }

  const { error } = await admin
    .from("libro_capitulo_versiones")
    .delete()
    .eq("id", version.id);
  if (error) return { ok: false, error: "No se pudo quitar la versión." };
  await admin.storage.from(BUCKET_LIBRO).remove([version.storage_path]);
  await registrarEvento({
    tipo: "version_quitada",
    actorEmail: u.email,
    capituloId: version.capitulo_id,
    detalle: { version: version.version },
  });
  refrescar();
  return { ok: true };
}

/** Elimina un capítulo dado de alta por error (sin revisores ni actas). */
export async function eliminarCapituloAction(input: {
  capituloId: string;
}): Promise<ResultadoAccion> {
  const c = await coordinador();
  if (!c.ok) return c;
  const { admin, u } = c;
  if (!esUuid(input.capituloId)) return { ok: false, error: "Capítulo no válido." };

  const [asignaciones, actas, versiones, capitulo] = await Promise.all([
    admin
      .from("libro_asignaciones")
      .select("id")
      .eq("capitulo_id", input.capituloId)
      .limit(1),
    admin
      .from("libro_actas")
      .select("storage_path, datos")
      .eq("capitulo_id", input.capituloId),
    admin
      .from("libro_capitulo_versiones")
      .select("storage_path")
      .eq("capitulo_id", input.capituloId),
    admin
      .from("libro_capitulos")
      .select("numero")
      .eq("id", input.capituloId)
      .maybeSingle(),
  ]);
  if (actas.error || versiones.error || asignaciones.error) return {ok:false,error:"No se pudo comprobar el expediente."};
  if (!capitulo.data) return { ok: false, error: "Ese capítulo ya no existe." };
  // El capítulo de prueba se va completo, con sus revisiones y actas; los
  // demás solo se eliminan si nadie ha trabajado en ellos.
  const esPrueba = capitulo.data.numero === NUMERO_CAPITULO_PRUEBA;
  if (
    !esPrueba &&
    ((asignaciones.data ?? []).length > 0 || (actas.data ?? []).length > 0)
  ) {
    return {
      ok: false,
      error:
        "El capítulo ya tiene revisores o actas y no se puede eliminar. Si solo cambió el archivo, carga una versión nueva.",
    };
  }
  const { error } = await admin
    .from("libro_capitulos")
    .delete()
    .eq("id", input.capituloId);
  if (error) return { ok: false, error: "No se pudo eliminar el capítulo." };
  const rutas = [
    ...((versiones.data ?? []) as Array<{ storage_path: string }>),
    ...((actas.data ?? []) as Array<{ storage_path: string | null; datos?: {editorial?: {storage_path?: string}} }>).flatMap(a=>[a,{storage_path:a.datos?.editorial?.storage_path??null}]),
  ]
    .map((f) => f.storage_path)
    .filter((ruta): ruta is string => !!ruta);
  if (rutas.length > 0) await admin.storage.from(BUCKET_LIBRO).remove(rutas);
  await registrarEvento({
    tipo: esPrueba ? "capitulo_prueba_eliminado" : "capitulo_eliminado",
    actorEmail: u.email,
    detalle: { numero: capitulo.data.numero, archivos: rutas.length },
  });
  refrescar();
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Asignaciones
// ---------------------------------------------------------------------------

export type ResultadoAsignar =
  | { ok: true; nuevas: number; yaExistian: number; revisores: number }
  | { ok: false; error: string; errores?: ErrorAsignacion[] };

/**
 * Asigna capítulos a revisores a partir de una lista pegada
 * («correo: 4, 5, 20-22», un revisor por renglón). O se aplica completa o no
 * se aplica: si algún renglón tiene un problema se devuelve la lista de
 * problemas y no se cambia nada.
 */
export async function asignarAction(input: {
  texto: string;
}): Promise<ResultadoAsignar> {
  const c = await coordinador();
  if (!c.ok) return c;
  const { admin, u } = c;

  const texto = String(input.texto ?? "").slice(0, 20_000);
  const { data: capitulos } = await admin
    .from("libro_capitulos")
    .select("id, numero");
  const lista = (capitulos ?? []) as Array<{ id: string; numero: number }>;
  const idPorNumero = new Map(lista.map((x) => [x.numero, x.id]));

  const { asignaciones, errores } = parsearAsignaciones(texto, {
    esCorreoValido: esCorreoLibro,
    numerosExistentes: new Set(idPorNumero.keys()),
  });
  if (errores.length > 0) {
    return {
      ok: false,
      error: "Hay renglones con problemas; no se asignó nada.",
      errores,
    };
  }
  if (asignaciones.length === 0) {
    return { ok: false, error: "Escribe al menos un renglón «correo: capítulos»." };
  }

  const { data: existentes } = await admin
    .from("libro_asignaciones")
    .select("id, capitulo_id, revisor_email, activa")
    .in(
      "revisor_email",
      asignaciones.map((a) => a.correo),
    );
  const previas = (existentes ?? []) as Array<{
    id: string;
    capitulo_id: string;
    revisor_email: string;
    activa: boolean;
  }>;

  const porCrear: Array<Record<string, unknown>> = [];
  const porReactivar: string[] = [];
  let yaExistian = 0;
  for (const a of asignaciones) {
    for (const numero of a.capitulos) {
      const capituloId = idPorNumero.get(numero)!;
      const previa = previas.find(
        (p) => p.revisor_email === a.correo && p.capitulo_id === capituloId,
      );
      if (!previa) {
        porCrear.push({
          capitulo_id: capituloId,
          revisor_email: a.correo,
          asignado_por_email: u.email,
        });
      } else if (!previa.activa) {
        porReactivar.push(previa.id);
      } else {
        yaExistian++;
      }
    }
  }

  if (porCrear.length > 0) {
    const { error } = await admin.from("libro_asignaciones").insert(porCrear);
    if (error) {
      console.error("[libro/coordinacion] asignar:", error.message);
      return {
        ok: false,
        error: "No se pudieron guardar las asignaciones. Intenta de nuevo.",
      };
    }
  }
  if (porReactivar.length > 0) {
    await admin
      .from("libro_asignaciones")
      .update({ activa: true })
      .in("id", porReactivar);
  }

  await registrarEvento({
    tipo: "asignaciones_cargadas",
    actorEmail: u.email,
    detalle: { nuevas: porCrear.length + porReactivar.length, yaExistian },
  });
  refrescar();
  return {
    ok: true,
    nuevas: porCrear.length + porReactivar.length,
    yaExistian,
    revisores: asignaciones.length,
  };
}

/** Retira a un revisor de un capítulo (si ya emitió, primero hay que reabrir). */
export async function quitarAsignacionAction(input: {
  asignacionId: string;
}): Promise<ResultadoAccion> {
  const c = await coordinador();
  if (!c.ok) return c;
  const { admin, u } = c;
  if (!esUuid(input.asignacionId)) return { ok: false, error: "Asignación no válida." };

  const { data: asignacion } = await admin
    .from("libro_asignaciones")
    .select("id, capitulo_id")
    .eq("id", input.asignacionId)
    .maybeSingle();
  if (!asignacion) return { ok: false, error: "Esa asignación ya no existe." };

  const { data: revisiones } = await admin
    .from("libro_revisiones")
    .select("id, estado")
    .eq("asignacion_id", asignacion.id);
  const lista = (revisiones ?? []) as Array<{ id: string; estado: string }>;
  if (lista.some((r) => r.estado === "emitida")) {
    return {
      ok: false,
      error:
        "Este revisor ya emitió su revisión de este capítulo; su acta debe conservarse.",
    };
  }
  // Sin nada escrito se borra; con borrador se desactiva (lo escrito se conserva).
  const { error } =
    lista.length === 0
      ? await admin.from("libro_asignaciones").delete().eq("id", asignacion.id)
      : await admin
          .from("libro_asignaciones")
          .update({ activa: false })
          .eq("id", asignacion.id);
  if (error) return { ok: false, error: "No se pudo retirar la asignación." };

  await registrarEvento({
    tipo: "asignacion_retirada",
    actorEmail: u.email,
    capituloId: asignacion.capitulo_id,
  });
  refrescar();
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Equipo y configuración
// ---------------------------------------------------------------------------

export async function agregarEquipoAction(input: {
  email: string;
  nota: string;
}): Promise<ResultadoAccion> {
  const c = await coordinador();
  if (!c.ok) return c;
  const { admin, u } = c;
  const email = normalizarCorreo(String(input.email ?? ""));
  if (!esCorreoLibro(email)) {
    return {
      ok: false,
      error: "Escribe un correo institucional de la UDG, sin «+etiqueta».",
    };
  }
  const { error } = await admin.from("libro_equipo").upsert(
    {
      email,
      nota: limpio(input.nota, 120) || null,
      agregado_por_email: u.email,
    },
    { onConflict: "email" },
  );
  if (error) return { ok: false, error: "No se pudo agregar a la persona." };
  await registrarEvento({
    tipo: "equipo_agregado",
    actorEmail: u.email,
    detalle: { email },
  });
  refrescar();
  return { ok: true };
}

export async function quitarEquipoAction(input: {
  email: string;
}): Promise<ResultadoAccion> {
  const c = await coordinador();
  if (!c.ok) return c;
  const { admin, u } = c;
  const email = normalizarCorreo(String(input.email ?? ""));
  if (email === u.email) {
    return {
      ok: false,
      error: "No puedes quitarte a ti mismo; pídeselo a otra persona del equipo.",
    };
  }
  const { error } = await admin.from("libro_equipo").delete().eq("email", email);
  if (error) return { ok: false, error: "No se pudo quitar a la persona." };
  await registrarEvento({
    tipo: "equipo_retirado",
    actorEmail: u.email,
    detalle: { email },
  });
  refrescar();
  return { ok: true };
}

export async function guardarConfigAction(
  formData: FormData,
): Promise<ResultadoAccion> {
  const c = await coordinador();
  if (!c.ok) return c;
  const { admin, u } = c;

  const titulo = limpio(formData.get("titulo_obra"), 200);
  const linea3 = limpio(formData.get("encabezado_linea3"), 80).toLocaleUpperCase("es-MX");
  const adscripcion = limpio(formData.get("adscripcion_revisores"), 240);
  const cargo = limpio(formData.get("cargo_revisor_linea"), 120);
  const prefijo = limpio(formData.get("prefijo_folio"), 12).toUpperCase();
  const lema = limpio(formData.get("lema_anual"), 200);
  const declaracion = limpio(formData.get("declaracion_revisor"), 600);
  const tope = Number(formData.get("tope_correos_dia"));

  if (titulo.length < 3) return { ok: false, error: "Escribe el título de la obra." };
  if (linea3.length < 3) {
    return { ok: false, error: "Escribe la dependencia que va en el membrete." };
  }
  if (adscripcion.length < 3) {
    return { ok: false, error: "Escribe la adscripción de los revisores." };
  }
  if (!/^[A-Z0-9]+(-[A-Z0-9]+)*$/.test(prefijo) || prefijo.length < 2) {
    return {
      ok: false,
      error: "El prefijo del folio solo lleva letras, números y guiones (p. ej. RP-IC).",
    };
  }
  if (!Number.isInteger(tope) || tope < 0 || tope > 500) {
    return { ok: false, error: "El tope diario de correos va de 0 a 500." };
  }
  const noImprimible = await errorDeTextoNoImprimible([
    titulo,
    linea3,
    adscripcion,
    cargo,
    lema,
    declaracion,
  ]);
  if (noImprimible) return { ok: false, error: noImprimible };

  const { error } = await admin
    .from("libro_config")
    .update({
      titulo_obra: titulo,
      encabezado_linea3: linea3,
      adscripcion_revisores: adscripcion,
      cargo_revisor_linea: cargo,
      prefijo_folio: prefijo,
      lema_anual: lema,
      declaracion_revisor: declaracion,
      registro_abierto: formData.get("registro_abierto") === "si",
      tope_correos_dia: tope,
      updated_at: new Date().toISOString(),
    })
    .eq("id", 1);
  if (error) return { ok: false, error: "No se pudo guardar la configuración." };
  await registrarEvento({ tipo: "config_actualizada", actorEmail: u.email });
  refrescar();
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Reapertura
// ---------------------------------------------------------------------------

/**
 * Reabre una revisión emitida por error: su acta queda ANULADA (conserva su
 * folio y sigue apareciendo así en la verificación pública) y el revisor
 * recupera su borrador para corregir y emitir de nuevo, con folio nuevo.
 */
export async function reabrirRevisionAction(input: {
  revisionId: string;
  motivo: string;
}): Promise<ResultadoAccion> {
  const c = await coordinador();
  if (!c.ok) return c;
  const { admin, u } = c;
  if (!esUuid(input.revisionId)) return { ok: false, error: "Revisión no válida." };
  const motivo = limpio(input.motivo, 300);
  if (motivo.length < 10) {
    return {
      ok: false,
      error: "Escribe el motivo de la reapertura (al menos 10 caracteres).",
    };
  }

  const { data: revision } = await admin
    .from("libro_revisiones")
    .select("id, capitulo_id, estado, borrador")
    .eq("id", input.revisionId)
    .maybeSingle();
  if (!revision) return { ok: false, error: "Esa revisión ya no existe." };
  if (revision.estado !== "emitida") {
    return { ok: false, error: "La revisión ya está abierta." };
  }

  const ahora = new Date().toISOString();
  const { error: errorActa } = await admin
    .from("libro_actas")
    .update({
      estado: "anulada",
      anulada_at: ahora,
      anulada_por_email: u.email,
      motivo_anulacion: motivo,
    })
    .eq("revision_id", revision.id)
    .in("estado", ["en_proceso", "vigente"]);
  if (errorActa) return { ok: false, error: "No se pudo anular el acta." };

  await admin.from("libro_observaciones").delete().eq("revision_id", revision.id);
  const { error } = await admin
    .from("libro_revisiones")
    .update({
      estado: "borrador",
      borrador: { ...normalizarBorrador(revision.borrador), declaracion: false },
      dictamen: null,
      formulario_respuestas: null,
      comentario_general: null,
      emitida_at: null,
      updated_at: ahora,
    })
    .eq("id", revision.id);
  if (error) return { ok: false, error: "No se pudo reabrir la revisión." };

  await registrarEvento({
    tipo: "revision_reabierta",
    actorEmail: u.email,
    capituloId: revision.capitulo_id,
    detalle: { revision_id: revision.id, motivo },
  });
  refrescar();
  return { ok: true };
}
