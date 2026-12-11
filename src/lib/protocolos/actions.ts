"use server";

/**
 * Server Actions de protocolos.
 *
 * Convención de seguridad: todas las acciones obtienen el usuario actual desde
 * la sesión (cookie) y verifican explícitamente la propiedad del protocolo
 * comparando `protocolo.investigador_principal_id` con `usuarios.id` (NO con
 * auth.uid()). Las queries usan admin client para evitar la inconsistencia
 * de RLS heredada — el filtrado se hace en código.
 */
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createAdminClient } from "@/lib/supabase/admin";
import { extraerTextoDeBuffer } from "./extraccion";
import {
  datosBasicosSchema,
  datosClinicosSchema,
  coInvestigadorSchema,
  documentosObligatorios,
  TIPOS_DOCUMENTO_TODOS,
  TIPO_ANEXO,
  ETIQUETAS_AREA,
  ETIQUETAS_TIPO_INV,
  ETIQUETAS_RIESGO,
  type TipoDocumento,
} from "./schemas";
import { formatearErrorZodClinico } from "./errores";
import { obtenerUsuarioId, verificarPropiedadEditable } from "./autorizacion";
import { notificarPresidente } from "@/lib/email/notificar-presidente";
import { obtenerPresidente } from "@/lib/evaluaciones/queries";
import {
  construirActualizacionNuevaRonda,
  derivarTipoRonda,
  mensajeRespuestasFaltantes,
  parsearObservacionesActa,
  puedeEliminarDocumento,
  rondaEnPreparacion,
  validarRespuestasInvestigador,
  type ObservacionActa,
  type TipoRonda,
} from "@/lib/reevaluacion/reglas";
import {
  estadoEsquemaVerificacion,
  listarRespuestasObservaciones,
} from "@/lib/reevaluacion/queries";

export type ActionResult<T = void> =
  | { ok: true; data?: T }
  | { ok: false; error: string };

const BUCKET = "protocolos";

type AdminClient = ReturnType<typeof createAdminClient>;

/** Acta más reciente del protocolo: la que planteó las observaciones a atender. */
async function obtenerActaVigente(admin: AdminClient, protocoloId: string) {
  const { data } = await admin
    .from("actas")
    .select("numero_oficio, resolucion, observaciones, ronda")
    .eq("protocolo_id", protocoloId)
    .order("ronda", { ascending: false })
    .limit(1)
    .maybeSingle();
  return data as {
    numero_oficio: string;
    resolucion: string;
    observaciones: string | null;
    ronda: number;
  } | null;
}

/** Nombre completo y correo de un usuario (para saludos y acuses). */
async function obtenerNombreYCorreo(
  admin: AdminClient,
  usuarioId: string,
): Promise<{ nombre: string; email: string | null }> {
  const { data } = await admin
    .from("usuarios")
    .select("nombre, apellido_paterno, apellido_materno, email")
    .eq("id", usuarioId)
    .maybeSingle();
  if (!data) return { nombre: "Investigador", email: null };
  return {
    nombre:
      `${data.nombre} ${data.apellido_paterno}${data.apellido_materno ? " " + data.apellido_materno : ""}`.trim(),
    email: (data.email as string | null) ?? null,
  };
}

/**
 * Deja en la bitácora que un correo no salió. La descripción no lleva correos
 * (el historial es visible para el investigador); el detalle va en `datos`.
 */
async function registrarNotificacionFallida(
  admin: AdminClient,
  protocoloId: string,
  descripcion: string,
  datos: Record<string, unknown>,
) {
  const { error } = await admin.from("protocolo_eventos").insert({
    protocolo_id: protocoloId,
    tipo: "notificacion_fallida",
    descripcion,
    datos,
  });
  if (error) console.error("[bitácora] notificacion_fallida:", error.message);
}

// ============================================================
// crearBorrador
// ============================================================

export async function crearBorradorAction(): Promise<ActionResult<{ id: string }>> {
  const usuarioId = await obtenerUsuarioId();
  if (!usuarioId)
    return { ok: false, error: "Completa tu perfil antes de someter un protocolo." };

  const admin = createAdminClient();
  const { data, error } = await admin
    .from("protocolos")
    .insert({
      titulo: "Protocolo sin título",
      investigador_principal_id: usuarioId,
      estado: "borrador",
      involucra_humanos: true,
      involucra_menores: false,
      involucra_datos_geneticos: false,
      involucra_medicamento: false,
    })
    .select("id")
    .single();

  if (error || !data) {
    return { ok: false, error: error?.message ?? "No se pudo crear el borrador." };
  }

  // Registrar evento
  await admin.from("protocolo_eventos").insert({
    protocolo_id: data.id,
    tipo: "borrador_creado",
    descripcion: "Borrador creado por el investigador",
    actor_id: usuarioId,
  });

  revalidatePath("/dashboard");
  return { ok: true, data: { id: data.id } };
}

/** Action invocable directamente desde un <form>: crea borrador y redirige al editor. */
export async function crearYEditarProtocoloAction() {
  const res = await crearBorradorAction();
  if (!res.ok) {
    // Devolver al dashboard con mensaje
    redirect(`/dashboard?error=${encodeURIComponent(res.error)}`);
  }
  redirect(`/protocolo/${res.data!.id}/editar`);
}

// ============================================================
// guardarDatosBasicos
// ============================================================

export async function guardarDatosBasicosAction(
  protocoloId: string,
  payload: unknown,
): Promise<ActionResult> {
  const check = await verificarPropiedadEditable(protocoloId);
  if (!check.ok) return check;

  const parsed = datosBasicosSchema.safeParse(payload);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.errors[0]?.message ?? "Datos inválidos",
    };
  }

  const admin = createAdminClient();
  const { error } = await admin
    .from("protocolos")
    .update({
      titulo: parsed.data.titulo,
      resumen: parsed.data.resumen,
      area_conocimiento_id: parsed.data.area_conocimiento_id,
      tipo_investigacion_id: parsed.data.tipo_investigacion_id,
      clasificacion_riesgo: parsed.data.clasificacion_riesgo,
      involucra_humanos: parsed.data.involucra_humanos,
      involucra_menores: parsed.data.involucra_menores,
      involucra_datos_geneticos: parsed.data.involucra_datos_geneticos,
      involucra_medicamento: parsed.data.involucra_medicamento,
      solicita_dispensa_consentimiento:
        parsed.data.solicita_dispensa_consentimiento,
    })
    .eq("id", protocoloId);

  if (error) return { ok: false, error: error.message };

  revalidatePath(`/protocolo/${protocoloId}`);
  revalidatePath(`/protocolo/${protocoloId}/editar`);
  return { ok: true };
}

// ============================================================
// guardarDatosClinicos
// ============================================================

export async function guardarDatosClinicosAction(
  protocoloId: string,
  payload: unknown,
): Promise<ActionResult> {
  const check = await verificarPropiedadEditable(protocoloId);
  if (!check.ok) return check;

  const parsed = datosClinicosSchema.safeParse(payload);
  if (!parsed.success) {
    return { ok: false, error: formatearErrorZodClinico(parsed.error) };
  }

  const admin = createAdminClient();
  const { error } = await admin
    .from("protocolos")
    .update({
      objetivo_general: parsed.data.objetivo_general,
      objetivos_especificos: parsed.data.objetivos_especificos,
      criterios_inclusion: parsed.data.criterios_inclusion,
      criterios_exclusion: parsed.data.criterios_exclusion,
      metodologia: parsed.data.metodologia,
      cronograma: parsed.data.cronograma,
    })
    .eq("id", protocoloId);

  if (error) return { ok: false, error: error.message };

  revalidatePath(`/protocolo/${protocoloId}`);
  revalidatePath(`/protocolo/${protocoloId}/editar`);
  return { ok: true };
}

// ============================================================
// Co-investigadores
// ============================================================

export async function agregarCoInvestigadorAction(
  protocoloId: string,
  payload: unknown,
): Promise<ActionResult<{ id: string }>> {
  const check = await verificarPropiedadEditable(protocoloId);
  if (!check.ok) return check;

  const parsed = coInvestigadorSchema.safeParse(payload);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.errors[0]?.message ?? "Datos inválidos" };
  }

  const admin = createAdminClient();
  const { data: existentes } = await admin
    .from("protocolo_co_investigadores")
    .select("orden")
    .eq("protocolo_id", protocoloId)
    .order("orden", { ascending: false })
    .limit(1);

  const siguienteOrden = (existentes?.[0]?.orden ?? 0) + 1;

  const { data, error } = await admin
    .from("protocolo_co_investigadores")
    .insert({
      protocolo_id: protocoloId,
      nombre: parsed.data.nombre,
      apellido_paterno: parsed.data.apellido_paterno,
      apellido_materno: parsed.data.apellido_materno || null,
      adscripcion: parsed.data.adscripcion,
      email: parsed.data.email || null,
      orden: siguienteOrden,
    })
    .select("id")
    .single();

  if (error || !data) return { ok: false, error: error?.message ?? "Error al agregar" };

  revalidatePath(`/protocolo/${protocoloId}/editar`);
  return { ok: true, data: { id: data.id } };
}

export async function eliminarCoInvestigadorAction(
  protocoloId: string,
  coInvId: string,
): Promise<ActionResult> {
  const check = await verificarPropiedadEditable(protocoloId);
  if (!check.ok) return check;

  const admin = createAdminClient();
  const { error } = await admin
    .from("protocolo_co_investigadores")
    .delete()
    .eq("id", coInvId)
    .eq("protocolo_id", protocoloId);

  if (error) return { ok: false, error: error.message };

  revalidatePath(`/protocolo/${protocoloId}/editar`);
  return { ok: true };
}

// ============================================================
// Documentos
// ============================================================

const MIME_PERMITIDOS = [
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/msword",
];

const MAX_BYTES = 25 * 1024 * 1024;

export async function subirDocumentoAction(
  protocoloId: string,
  formData: FormData,
): Promise<ActionResult<{ id: string }>> {
  const check = await verificarPropiedadEditable(protocoloId);
  if (!check.ok) return check;

  const tipo = formData.get("tipo_documento_id") as TipoDocumento | null;
  const file = formData.get("archivo") as File | null;
  const etiqueta = ((formData.get("etiqueta") as string | null) ?? "").trim() || null;

  if (!tipo || !TIPOS_DOCUMENTO_TODOS.includes(tipo))
    return { ok: false, error: "Tipo de documento inválido." };
  if (!file || file.size === 0)
    return { ok: false, error: "Selecciona un archivo." };
  if (file.size > MAX_BYTES)
    return { ok: false, error: "El archivo excede el límite de 25 MB." };
  if (!MIME_PERMITIDOS.includes(file.type))
    return { ok: false, error: "Formato no permitido. Sube PDF o Word (.doc/.docx)." };

  const admin = createAdminClient();

  // Versionado por ronda: un documento subido mientras el protocolo está en
  // "observaciones" pertenece a la PRÓXIMA ronda (la que se prepara para
  // reenviar), no a la actual — así no sobrescribe la versión de la ronda
  // previa, que se conserva como historial. Alinea con `nuevaRonda` de
  // enviarProtocoloAction (que incrementa ronda_actual al reenviar).
  const rondaDoc = rondaEnPreparacion(check.estado, check.rondaActual);

  // Los anexos son acumulativos (varios por ronda). Los tipos fijos se
  // reemplazan: si ya hay uno de este tipo EN ESTA MISMA RONDA, se sustituye
  // (las versiones de rondas anteriores se conservan intactas).
  //
  // El archivo anterior de la misma ronda se retira HASTA que el nuevo quedó
  // guardado y registrado (antes se borraba primero: si la subida fallaba, el
  // investigador se quedaba sin ninguno de los dos).
  let existente: { id: string; storage_path: string } | null = null;
  if (tipo !== TIPO_ANEXO) {
    const { data } = await admin
      .from("protocolo_documentos")
      .select("id, storage_path")
      .eq("protocolo_id", protocoloId)
      .eq("tipo_documento_id", tipo)
      .eq("ronda", rondaDoc)
      .maybeSingle();
    existente = data ?? null;
  }

  // Subir a Storage — path por ronda: {protocolo}/r{ronda}/{tipo}-{ts}.{ext}
  const ext = file.name.split(".").pop() ?? "bin";
  const storagePath = `${protocoloId}/r${rondaDoc}/${tipo}-${Date.now()}.${ext}`;
  const buffer = Buffer.from(await file.arrayBuffer());

  const { error: errorUpload } = await admin.storage
    .from(BUCKET)
    .upload(storagePath, buffer, {
      contentType: file.type,
      upsert: false,
    });

  if (errorUpload) {
    return { ok: false, error: "Error al subir: " + errorUpload.message };
  }

  // Registrar metadata. Si ya había un archivo de este tipo en esta ronda, se
  // actualiza su registro en un solo paso (el índice único por tipo y ronda
  // no admite dos filas) y después se retira el archivo anterior.
  const { data: doc, error: errorDoc } = existente
    ? await admin
        .from("protocolo_documentos")
        .update({
          nombre_original: file.name,
          storage_path: storagePath,
          mime_type: file.type,
          tamano_bytes: file.size,
          uploaded_at: new Date().toISOString(),
          uploaded_by: check.usuarioId,
        })
        .eq("id", existente.id)
        .select("id")
        .single()
    : await admin
        .from("protocolo_documentos")
        .insert({
          protocolo_id: protocoloId,
          tipo_documento_id: tipo,
          nombre_original: file.name,
          storage_path: storagePath,
          mime_type: file.type,
          tamano_bytes: file.size,
          ronda: rondaDoc,
          etiqueta: tipo === TIPO_ANEXO ? (etiqueta ?? "Anexo") : null,
          uploaded_by: check.usuarioId,
        })
        .select("id")
        .single();

  if (errorDoc || !doc) {
    // Rollback del storage (el archivo anterior, si había, sigue intacto)
    await admin.storage.from(BUCKET).remove([storagePath]);
    return { ok: false, error: errorDoc?.message ?? "Error al registrar documento." };
  }
  if (existente) {
    await admin.storage.from(BUCKET).remove([existente.storage_path]);
  }

  await admin.from("protocolo_eventos").insert({
    protocolo_id: protocoloId,
    tipo: "documento_subido",
    descripcion: `Documento "${tipo}" subido: ${file.name}`,
    actor_id: check.usuarioId,
    datos: {
      tipo_documento: tipo,
      nombre: file.name,
      tamano: file.size,
      ronda: rondaDoc,
      reemplazo: existente !== null,
    },
  });

  revalidatePath(`/protocolo/${protocoloId}/editar`);
  return { ok: true, data: { id: doc.id } };
}

export async function eliminarDocumentoAction(
  protocoloId: string,
  documentoId: string,
): Promise<ActionResult> {
  const check = await verificarPropiedadEditable(protocoloId);
  if (!check.ok) return check;

  const admin = createAdminClient();
  const { data: doc } = await admin
    .from("protocolo_documentos")
    .select("storage_path, tipo_documento_id, ronda")
    .eq("id", documentoId)
    .eq("protocolo_id", protocoloId)
    .single();

  if (!doc) return { ok: false, error: "Documento no encontrado." };

  // Lo que el comité ya evaluó forma parte del expediente: solo se puede
  // quitar un documento de la ronda que se está preparando. (Antes, al
  // corregir tras un acta con observaciones, "Reemplazar / eliminar" borraba
  // para siempre la versión que el comité había revisado.)
  if (
    !puedeEliminarDocumento(
      check.estado,
      check.rondaActual,
      doc.ronda as number | null,
    )
  ) {
    return {
      ok: false,
      error:
        "Este documento ya fue evaluado por el comité y se conserva en el expediente. Sube la versión corregida; la anterior queda como historial.",
    };
  }

  await admin.storage.from(BUCKET).remove([doc.storage_path]);
  const { error } = await admin
    .from("protocolo_documentos")
    .delete()
    .eq("id", documentoId);
  if (error) return { ok: false, error: error.message };

  await admin.from("protocolo_eventos").insert({
    protocolo_id: protocoloId,
    tipo: "documento_eliminado",
    descripcion: `Documento "${doc.tipo_documento_id}" eliminado`,
    actor_id: check.usuarioId,
  });

  revalidatePath(`/protocolo/${protocoloId}/editar`);
  return { ok: true };
}

// ============================================================
// Enviar correcciones menores (carril ligero, sin nueva votación)
// ============================================================

/** Falla transitoria al comprobar si la verificación por observación está activa. */
const ERROR_COMPROBACION_ENVIO =
  "No se pudo comprobar tus respuestas a las observaciones. Inténtalo de nuevo en unos segundos.";

/**
 * Si al investigador le falta responder alguna observación del acta, devuelve
 * el mensaje que debe ver; si están completas, null.
 */
async function respuestasFaltantes(
  admin: AdminClient,
  protocoloId: string,
  rondaDestino: number,
  observaciones: ObservacionActa[],
): Promise<string | null> {
  if (observaciones.length === 0) return null;
  const respuestas = await listarRespuestasObservaciones(protocoloId, rondaDestino, admin);
  const validacion = validarRespuestasInvestigador(observaciones, respuestas);
  return validacion.ok ? null : mensajeRespuestasFaltantes(validacion.faltantes);
}

/**
 * Avisa a TODO el comité de un envío: protocolo nuevo, versión corregida para
 * re-evaluación o correcciones menores por verificar. No se excluye a ningún
 * miembro. Nunca lanza: el envío no se revierte porque falle un correo, pero
 * cada fallo queda en la bitácora.
 */
async function avisarComiteDeEnvio(
  admin: AdminClient,
  protocoloId: string,
  p: {
    ronda: number;
    tipoRonda: TipoRonda;
    observacionesPrevias: string[];
    oficioPrevio: string | null;
    /** Nombre de la acción que avisa (para los registros del servidor). */
    origen: string;
  },
): Promise<void> {
  try {
    const { data: ipFull } = await admin
      .from("protocolos")
      .select(
        "clave, titulo, area_conocimiento_id, tipo_investigacion_id, clasificacion_riesgo, usuarios:investigador_principal_id (nombre, apellido_paterno, apellido_materno)",
      )
      .eq("id", protocoloId)
      .single();
    type ProtJoin = {
      clave: string | null;
      titulo: string;
      area_conocimiento_id: number | null;
      tipo_investigacion_id: string | null;
      clasificacion_riesgo: string | null;
      usuarios:
        | {
            nombre: string;
            apellido_paterno: string;
            apellido_materno: string | null;
          }
        | null;
    };
    const prot = ipFull as ProtJoin | null;
    if (!prot) return;

    const u = prot.usuarios;
    const ipNombre = u
      ? `${u.nombre} ${u.apellido_paterno}${u.apellido_materno ? " " + u.apellido_materno : ""}`.trim()
      : "(no especificado)";

    const { data: coInvRows } = await admin
      .from("protocolo_co_investigadores")
      .select("nombre, apellido_paterno, apellido_materno, orden")
      .eq("protocolo_id", protocoloId)
      .order("orden", { ascending: true });
    const coInvestigadores = (coInvRows ?? []).map((c) =>
      `${c.nombre} ${c.apellido_paterno}${c.apellido_materno ? " " + c.apellido_materno : ""}`.trim(),
    );

    const area =
      prot.area_conocimiento_id != null
        ? ETIQUETAS_AREA[prot.area_conocimiento_id]
        : undefined;
    const tipoInvestigacion =
      prot.tipo_investigacion_id != null
        ? ETIQUETAS_TIPO_INV[
            prot.tipo_investigacion_id as keyof typeof ETIQUETAS_TIPO_INV
          ]
        : undefined;
    const riesgo =
      prot.clasificacion_riesgo != null
        ? ETIQUETAS_RIESGO[
            prot.clasificacion_riesgo as keyof typeof ETIQUETAS_RIESGO
          ]
        : undefined;

    const { listarMiembrosElegiblesComite } = await import(
      "@/lib/evaluaciones/queries"
    );
    const { notificarComiteSometimiento } = await import(
      "@/lib/email/notificar-comite-sometimiento"
    );
    const { enviarConReintento, pausa, PAUSA_ENTRE_CORREOS_MS } = await import(
      "@/lib/email/throttle"
    );
    const miembros = await listarMiembrosElegiblesComite();

    // En fila con pausa y reintento: Resend limita a 2 envíos/s; en ráfaga
    // (Promise.all) la mayoría rebotaba con 429 y esos avisos al comité se
    // perdían en silencio.
    const fallidos: { email: string; error: string }[] = [];
    for (const [idx, m] of miembros.entries()) {
      if (idx > 0) await pausa(PAUSA_ENTRE_CORREOS_MS);
      const r = await enviarConReintento(() =>
        notificarComiteSometimiento({
          protocoloId,
          claveProtocolo: prot.clave,
          tituloProtocolo: prot.titulo,
          ipNombre,
          coInvestigadores,
          area,
          tipoInvestigacion,
          riesgo,
          destinatarioEmail: m.email,
          destinatarioNombre: `${m.nombre} ${m.apellidoPaterno}`.trim(),
          ronda: p.ronda,
          tipoRonda: p.tipoRonda,
          observacionesPrevias: p.observacionesPrevias,
          oficioPrevio: p.oficioPrevio,
        }),
      );
      if (!r.ok) {
        console.error(`[${p.origen}] notificarComiteSometimiento error:`, r.error);
        fallidos.push({ email: m.email, error: r.error });
      }
    }
    // Los fallos quedan en la bitácora (descripción sin correos: el historial
    // es visible para el investigador; el detalle va en `datos`).
    if (fallidos.length > 0) {
      const cual =
        p.tipoRonda === "verificacion_menores"
          ? "de verificación de observaciones"
          : p.tipoRonda === "reevaluacion"
            ? "de re-evaluación"
            : "de nuevo protocolo";
      await registrarNotificacionFallida(
        admin,
        protocoloId,
        `No se pudo enviar el aviso ${cual} por correo a ${fallidos.length} miembro(s) del comité.`,
        { destino: "comite", fallidos, ronda: p.ronda },
      );
    }
  } catch (e) {
    console.error(`[${p.origen}] excepción notificando al comité:`, e);
  }
}

/**
 * El IP, tras un dictamen "APROBADO CON OBSERVACIONES MENORES", responde cada
 * observación (puede actualizar documentos en el editor) y envía sus
 * correcciones. Se abre una ronda nueva:
 *
 *  - Con la migración 028: VERIFICACIÓN LIGERA del comité. El protocolo pasa a
 *    'en_revision_comite' con `tipo_ronda = 'verificacion_menores'`; se avisa a
 *    todos los miembros, que marcan observación por observación si quedó
 *    atendida, y Presidencia emite el acta de la ronda.
 *  - Sin la migración 028 (o si el acta no enlistó observaciones): carril
 *    anterior, 'correcciones_menores', que ratifica Presidencia sin votación.
 */
export async function enviarCorreccionesMenoresAction(
  protocoloId: string,
): Promise<ActionResult<{ modalidad: "verificacion_comite" | "ratificacion_presidencia" }>> {
  const check = await verificarPropiedadEditable(protocoloId);
  if (!check.ok) return check;
  if (check.estado !== "aprobado_con_observaciones") {
    return {
      ok: false,
      error:
        "Esta acción solo aplica a protocolos aprobados con observaciones menores.",
    };
  }

  const admin = createAdminClient();
  const actaPrevia = await obtenerActaVigente(admin, protocoloId);
  const observaciones = parsearObservacionesActa(actaPrevia?.observaciones);
  const esquema = await estadoEsquemaVerificacion(admin);
  if (esquema === "error") return { ok: false, error: ERROR_COMPROBACION_ENVIO };
  const conVerificacion = esquema === "disponible" && observaciones.length > 0;
  const nuevaRonda = check.rondaActual + 1;

  if (conVerificacion) {
    const falta = await respuestasFaltantes(admin, protocoloId, nuevaRonda, observaciones);
    if (falta) return { ok: false, error: falta };
  }

  // Abrir ronda: mismos reinicios que cualquier otra ronda nueva (fecha del
  // envío vigente, aviso a Presidencia y recomendación de la ronda anterior).
  const base = construirActualizacionNuevaRonda({
    rondaPrevia: check.rondaActual,
    ahoraIso: new Date().toISOString(),
    estadoDestino: conVerificacion ? "en_revision_comite" : "correcciones_menores",
  });
  const cambios = conVerificacion
    ? { ...base, tipo_ronda: "verificacion_menores" }
    : base;

  const { data: actualizado, error } = await admin
    .from("protocolos")
    .update(cambios)
    .eq("id", protocoloId)
    .eq("estado", "aprobado_con_observaciones")
    .select("id, clave, titulo")
    .maybeSingle();
  if (error) return { ok: false, error: error.message };
  if (!actualizado) {
    return {
      ok: false,
      error: "El protocolo cambió de estado; recarga el expediente e inténtalo de nuevo.",
    };
  }

  await admin.from("protocolo_eventos").insert({
    protocolo_id: protocoloId,
    tipo: "correcciones_menores_enviadas",
    descripcion: conVerificacion
      ? `Correcciones de observaciones menores enviadas para verificación del comité (ronda ${nuevaRonda}).`
      : `Correcciones de observaciones menores enviadas para ratificación de Presidencia (ronda ${nuevaRonda}).`,
    actor_id: check.usuarioId,
    datos: {
      ronda: nuevaRonda,
      modalidad: conVerificacion ? "verificacion_comite" : "ratificacion_presidencia",
    },
  });

  // Avisos (fail-soft: el envío no se revierte si un correo falla, pero el
  // fallo queda en la bitácora — antes se perdía en silencio).
  try {
    const { enviarConReintento, pausa, PAUSA_ENTRE_CORREOS_MS } = await import(
      "@/lib/email/throttle"
    );
    const ip = await obtenerNombreYCorreo(admin, check.usuarioId);

    if (conVerificacion) {
      await avisarComiteDeEnvio(admin, protocoloId, {
        ronda: nuevaRonda,
        tipoRonda: "verificacion_menores",
        observacionesPrevias: observaciones.map((o) => o.texto),
        oficioPrevio: actaPrevia?.numero_oficio ?? null,
        origen: "enviarCorreccionesMenoresAction",
      });
    } else {
      const presidente = await obtenerPresidente();

      // Quién ratifica: Presidencia; si el Presidente es el propio investigador
      // (conflicto de interés), firma la Secretaría por delegación y es a ella
      // a quien hay que avisar.
      let destino: { email: string; saludo?: string; rol: string } | null =
        presidente?.email
          ? { email: presidente.email, rol: "presidente" }
          : null;
      if (presidente && presidente.id === check.usuarioId) {
        const { data: sec } = await admin
          .from("usuario_roles")
          .select("usuarios:usuario_id(email)")
          .eq("rol", "comite_secretario")
          .limit(1)
          .maybeSingle();
        const emailSec = (sec?.usuarios as unknown as { email: string } | null)?.email;
        if (emailSec) {
          destino = {
            email: emailSec,
            saludo: "Estimado/a Secretario(a) del CEICS",
            rol: "secretaria_delegacion",
          };
        }
      }

      if (destino) {
        const emailDestino = destino.email;
        const saludo = destino.saludo;
        const r = await enviarConReintento(() =>
          notificarPresidente({
            protocoloId,
            claveProtocolo: actualizado.clave ?? "(sin clave)",
            tituloProtocolo: actualizado.titulo,
            ipNombre: ip.nombre,
            resumenVoto:
              "El investigador atendió las observaciones menores y envió sus correcciones.",
            ganador: "Ratificar correcciones menores (sin nueva votación del comité)",
            emailPresidente: emailDestino,
            ronda: nuevaRonda,
            variante: "correcciones_menores",
            saludo,
          }),
        );
        if (!r.ok) {
          console.error("[enviarCorreccionesMenoresAction] aviso de ratificación:", r.error);
          await registrarNotificacionFallida(
            admin,
            protocoloId,
            "No se pudo enviar por correo el aviso de que hay correcciones listas para ratificar.",
            { destino: destino.rol, error: r.error, ronda: nuevaRonda },
          );
        }
      } else {
        await registrarNotificacionFallida(
          admin,
          protocoloId,
          "No hay un destinatario configurado para avisar de las correcciones listas para ratificar.",
          { destino: "presidente", ronda: nuevaRonda },
        );
      }
    }

    // Acuse al investigador.
    if (ip.email) {
      const emailIp = ip.email;
      await pausa(PAUSA_ENTRE_CORREOS_MS);
      const { notificarSometimiento } = await import("@/lib/email/notificar-sometimiento");
      const r = await enviarConReintento(() =>
        notificarSometimiento({
          protocoloId,
          claveProtocolo: actualizado.clave,
          tituloProtocolo: actualizado.titulo,
          ipNombre: ip.nombre,
          ipEmail: emailIp,
          variante: conVerificacion ? "verificacion_menores" : "ratificacion_presidencia",
          ronda: nuevaRonda,
        }),
      );
      if (!r.ok) {
        console.error("[enviarCorreccionesMenoresAction] acuse:", r.error);
        await registrarNotificacionFallida(
          admin,
          protocoloId,
          "No se pudo enviar el acuse de recibo de las correcciones por correo al investigador.",
          { destino: "investigador_acuse", error: r.error, ronda: nuevaRonda },
        );
      }
    }
  } catch (e) {
    console.error("[enviarCorreccionesMenoresAction] excepción notificando:", e);
  }

  revalidatePath(`/protocolo/${protocoloId}`);
  revalidatePath(`/comite/protocolo/${protocoloId}`);
  revalidatePath(`/presidencia/dictamen/${protocoloId}`);
  revalidatePath("/presidencia");
  revalidatePath("/comite/bandeja");
  revalidatePath("/dashboard");
  return {
    ok: true,
    data: {
      modalidad: conVerificacion ? "verificacion_comite" : "ratificacion_presidencia",
    },
  };
}

// ============================================================
// Enviar protocolo
// ============================================================

export async function enviarProtocoloAction(
  protocoloId: string,
): Promise<ActionResult> {
  const check = await verificarPropiedadEditable(protocoloId);
  if (!check.ok) return check;

  const admin = createAdminClient();
  const { data: prot } = await admin
    .from("protocolos")
    .select(
      "titulo, resumen, area_conocimiento_id, tipo_investigacion_id, clasificacion_riesgo, involucra_humanos, involucra_menores, solicita_dispensa_consentimiento, estado, ronda_actual",
    )
    .eq("id", protocoloId)
    .single();

  if (!prot) return { ok: false, error: "Protocolo no encontrado." };

  // Las observaciones MENORES tienen su propio carril (ratificación de
  // Presidencia, sin nueva votación del comité). Este flujo es solo para el
  // sometimiento inicial y la re-evaluación de observaciones mayores.
  if (prot.estado === "aprobado_con_observaciones") {
    return {
      ok: false,
      error:
        "Tu protocolo fue aprobado con observaciones menores. Usa el botón «Enviar correcciones» en el expediente para enviarlas a ratificación.",
    };
  }

  // Validar completitud de datos básicos
  const validacion = datosBasicosSchema.safeParse({
    titulo: prot.titulo,
    resumen: prot.resumen,
    area_conocimiento_id: prot.area_conocimiento_id,
    tipo_investigacion_id: prot.tipo_investigacion_id,
    clasificacion_riesgo: prot.clasificacion_riesgo,
    involucra_humanos: prot.involucra_humanos,
    involucra_menores: prot.involucra_menores,
    involucra_datos_geneticos: false,
    involucra_medicamento: false,
  });
  if (!validacion.success) {
    return {
      ok: false,
      error:
        "Datos básicos incompletos: " +
        (validacion.error.errors[0]?.message ?? "revisa los campos"),
    };
  }

  // Validar documentos obligatorios (misma fuente de verdad que el wizard, para
  // que cliente y servidor nunca difieran — incluye la dispensa de
  // consentimiento si se solicitó).
  const obligatorios = documentosObligatorios({
    tipo_investigacion_id: prot.tipo_investigacion_id ?? "clinica",
    involucra_humanos: prot.involucra_humanos,
    involucra_menores: prot.involucra_menores,
    solicita_dispensa_consentimiento: prot.solicita_dispensa_consentimiento,
  });

  const { data: docs } = await admin
    .from("protocolo_documentos")
    .select("tipo_documento_id")
    .eq("protocolo_id", protocoloId);

  const subidos = new Set((docs ?? []).map((d) => d.tipo_documento_id));
  const faltantes = obligatorios.filter((t) => !subidos.has(t));
  if (faltantes.length > 0) {
    return {
      ok: false,
      error: `Faltan documentos obligatorios: ${faltantes.join(", ")}`,
    };
  }

  // Re-evaluación: si el protocolo regresa desde "observaciones", esta es una
  // nueva ronda. Incrementamos ronda_actual para que los votos, el pre-informe
  // y el acta de esta ronda no se mezclen con los de la anterior (que se
  // conservan como historial). Primer envío (desde borrador) → ronda 1.
  const esReenvio = prot.estado === "observaciones";
  const rondaPrevia = (prot.ronda_actual as number | null) ?? 1;
  const ahoraIso = new Date().toISOString();
  // Al abrir una ronda nueva se reinician el aviso a Presidencia y la
  // recomendación del comité, que pertenecen a la ronda anterior (sin esto,
  // Presidencia no recibía el aviso de cierre de la ronda 2).
  const base = esReenvio
    ? construirActualizacionNuevaRonda({
        rondaPrevia,
        ahoraIso,
        estadoDestino: "en_evaluacion_ia",
      })
    : { estado: "en_evaluacion_ia", submitted_at: ahoraIso, ronda_actual: rondaPrevia };
  const nuevaRonda = base.ronda_actual;

  // Contexto de la ronda que se abre (para que los correos digan la verdad:
  // protocolo nuevo vs. versión corregida, y qué observaciones se atendieron).
  const actaPrevia = esReenvio ? await obtenerActaVigente(admin, protocoloId) : null;
  const tipoRonda = derivarTipoRonda(nuevaRonda, actaPrevia?.resolucion);
  const observacionesActa = parsearObservacionesActa(actaPrevia?.observaciones);

  // Al reenviar, cada observación del acta debe llevar la respuesta del
  // investigador (qué cambió y dónde). Requiere la migración 028; sin ella el
  // reenvío funciona como antes.
  let conEsquema028 = false;
  if (esReenvio) {
    const esquema = await estadoEsquemaVerificacion(admin);
    if (esquema === "error") return { ok: false, error: ERROR_COMPROBACION_ENVIO };
    conEsquema028 = esquema === "disponible";
    if (conEsquema028) {
      const falta = await respuestasFaltantes(admin, protocoloId, nuevaRonda, observacionesActa);
      if (falta) return { ok: false, error: falta };
    }
  }
  const cambios = conEsquema028 ? { ...base, tipo_ronda: tipoRonda } : base;

  // Candado: el cambio solo aplica si el protocolo sigue en el estado que
  // acabamos de leer. Un doble clic (o dos pestañas) ya no abre dos rondas ni
  // manda los correos dos veces: el segundo intento no encuentra fila.
  const { data: enviado, error } = await admin
    .from("protocolos")
    .update(cambios)
    .eq("id", protocoloId)
    .eq("estado", prot.estado)
    .select("id")
    .maybeSingle();

  if (error) return { ok: false, error: error.message };
  if (!enviado) {
    return {
      ok: false,
      error:
        "Este protocolo ya había sido enviado. Recarga el expediente para ver su estado actual.",
    };
  }

  const observacionesPrevias = observacionesActa.map((o) => o.texto);

  await admin.from("protocolo_eventos").insert({
    protocolo_id: protocoloId,
    tipo: esReenvio ? "protocolo_reenviado" : "protocolo_enviado",
    descripcion: esReenvio
      ? `Protocolo corregido reenviado al CEICS para re-evaluación (ronda ${nuevaRonda}).`
      : "Protocolo enviado al CEICS para evaluación",
    actor_id: check.usuarioId,
    datos: esReenvio ? { ronda: nuevaRonda } : null,
  });

  // Acuse de recibo institucional al investigador (fail-soft: si Resend
  // falla no revertimos el sometimiento).
  try {
    const { data: ipFull } = await admin
      .from("protocolos")
      .select(
        "clave, titulo, investigador_principal_id, usuarios:investigador_principal_id (nombre, apellido_paterno, apellido_materno, email)",
      )
      .eq("id", protocoloId)
      .single();
    type IpJoin = {
      clave: string | null;
      titulo: string;
      usuarios:
        | {
            nombre: string;
            apellido_paterno: string;
            apellido_materno: string | null;
            email: string;
          }
        | null;
    };
    const j = ipFull as IpJoin | null;
    if (j?.usuarios?.email) {
      const u = j.usuarios;
      const nombre = `${u.nombre} ${u.apellido_paterno}${u.apellido_materno ? " " + u.apellido_materno : ""}`.trim();
      const { notificarSometimiento } = await import("@/lib/email/notificar-sometimiento");
      const r = await notificarSometimiento({
        protocoloId,
        claveProtocolo: j.clave,
        tituloProtocolo: j.titulo,
        ipNombre: nombre,
        ipEmail: u.email,
        variante: esReenvio ? "reevaluacion" : "inicial",
        ronda: nuevaRonda,
      });
      if (!r.ok) {
        console.error("[enviarProtocoloAction] notificarSometimiento error:", r.error);
        const { error: errEvt } = await admin.from("protocolo_eventos").insert({
          protocolo_id: protocoloId,
          tipo: "notificacion_fallida",
          descripcion: "No se pudo enviar el acuse de recibo por correo al investigador.",
          datos: { destino: "investigador_acuse", error: r.error },
        });
        if (errEvt) console.error("[bitácora] notificacion_fallida acuse:", errEvt.message);
      }
    }
  } catch (e) {
    console.error("[enviarProtocoloAction] excepción notificando sometimiento:", e);
  }

  // Aviso a TODO el comité (fail-soft). Se dispara en cada envío, también en
  // re-evaluación.
  await avisarComiteDeEnvio(admin, protocoloId, {
    ronda: nuevaRonda,
    tipoRonda,
    observacionesPrevias,
    oficioPrevio: actaPrevia?.numero_oficio ?? null,
    origen: "enviarProtocoloAction",
  });

  revalidatePath(`/protocolo/${protocoloId}`);
  revalidatePath(`/comite/protocolo/${protocoloId}`);
  revalidatePath("/comite/bandeja");
  revalidatePath("/presidencia");
  revalidatePath("/dashboard");
  return { ok: true };
}

// ============================================================
// Extracción IA — punto de entrada
// ============================================================

/**
 * Server Action que crea un borrador desde un .docx/.pdf subido por el investigador.
 *
 * Flujo:
 *   1. Crea borrador con título placeholder
 *   2. Sube el archivo como formato_protocolo en Storage
 *   3. Extrae texto plano del archivo
 *   4. Crea fila en extracciones_ia con estado='pendiente' + texto_fuente
 *   5. Marca protocolos.esperando_extraccion = true
 *   6. Redirige a /protocolo/[id]/procesando que auto-refresca
 *
 * Desde la pantalla `procesando`, el cliente dispara POST /api/ia/procesar-extraccion
 * que llama a Claude Sonnet 4.6 y al terminar marca estado='completado'. El
 * trigger SQL `aplicar_extraccion_ia` aplica los campos al protocolo y desactiva
 * esperando_extraccion. Ver `docs/08_MOTOR_IA.md`.
 */
export async function crearProtocoloConIAAction(
  formData: FormData,
): Promise<ActionResult> {
  const usuarioId = await obtenerUsuarioId();
  if (!usuarioId)
    return { ok: false, error: "Completa tu perfil antes de someter un protocolo." };

  const file = formData.get("archivo") as File | null;
  if (!file || file.size === 0)
    return { ok: false, error: "Selecciona el archivo del protocolo (.docx o .pdf)." };
  if (file.size > MAX_BYTES)
    return { ok: false, error: "El archivo excede el límite de 25 MB." };
  if (!MIME_PERMITIDOS.includes(file.type))
    return { ok: false, error: "Formato no permitido. Sube PDF o Word (.doc/.docx)." };

  const admin = createAdminClient();

  // 1. Crear borrador
  const { data: prot, error: errProt } = await admin
    .from("protocolos")
    .insert({
      titulo: "Protocolo sin título (analizando con IA…)",
      investigador_principal_id: usuarioId,
      estado: "borrador",
      esperando_extraccion: true,
      involucra_humanos: true,
      involucra_menores: false,
      involucra_datos_geneticos: false,
      involucra_medicamento: false,
    })
    .select("id")
    .single();
  if (errProt || !prot)
    return { ok: false, error: errProt?.message ?? "No se pudo crear el borrador." };

  // 2. Subir archivo a Storage
  const ext = file.name.split(".").pop() ?? "bin";
  const storagePath = `${prot.id}/r1/formato_protocolo-${Date.now()}.${ext}`;
  const buffer = Buffer.from(await file.arrayBuffer());

  const { error: errUpload } = await admin.storage
    .from(BUCKET)
    .upload(storagePath, buffer, { contentType: file.type, upsert: false });
  if (errUpload) {
    // Rollback
    await admin.from("protocolos").delete().eq("id", prot.id);
    return { ok: false, error: "Error al subir archivo: " + errUpload.message };
  }

  // 3. Registrar documento
  const { data: doc, error: errDoc } = await admin
    .from("protocolo_documentos")
    .insert({
      protocolo_id: prot.id,
      tipo_documento_id: "formato_protocolo",
      nombre_original: file.name,
      storage_path: storagePath,
      mime_type: file.type,
      tamano_bytes: file.size,
      ronda: 1,
      uploaded_by: usuarioId,
    })
    .select("id")
    .single();
  if (errDoc || !doc) {
    await admin.storage.from(BUCKET).remove([storagePath]);
    await admin.from("protocolos").delete().eq("id", prot.id);
    return { ok: false, error: errDoc?.message ?? "Error al registrar documento." };
  }

  // 4. Extraer texto del archivo
  let texto: string;
  let warnings: string[] = [];
  try {
    const result = await extraerTextoDeBuffer(buffer, file.type);
    texto = result.texto;
    warnings = result.warnings;
  } catch (e) {
    // Mantener el archivo y el protocolo, pero marcar la extracción como error
    await admin.from("extracciones_ia").insert({
      protocolo_id: prot.id,
      documento_id: doc.id,
      estado: "error",
      error_mensaje: e instanceof Error ? e.message : "Error desconocido al extraer texto",
    });
    await admin
      .from("protocolos")
      .update({ esperando_extraccion: false })
      .eq("id", prot.id);
    revalidatePath("/dashboard");
    redirect(`/protocolo/${prot.id}/editar?aviso=extraccion_fallida`);
  }

  // 5. Crear extracción pendiente con el texto
  const { error: errExt } = await admin.from("extracciones_ia").insert({
    protocolo_id: prot.id,
    documento_id: doc.id,
    texto_fuente: texto,
    estado: "pendiente",
    resultado_json: warnings.length > 0 ? { warnings_extraccion: warnings } : null,
  });
  if (errExt) {
    return { ok: false, error: "Error al guardar extracción: " + errExt.message };
  }

  // 6. Registrar evento
  await admin.from("protocolo_eventos").insert({
    protocolo_id: prot.id,
    tipo: "extraccion_solicitada",
    descripcion: `IA analizará el protocolo (texto: ${texto.length.toLocaleString()} caracteres)`,
    actor_id: usuarioId,
    datos: { caracteres: texto.length, archivo: file.name },
  });

  revalidatePath("/dashboard");
  redirect(`/protocolo/${prot.id}/procesando`);
}

/** Re-disparar extracción si falló o el investigador quiere intentar de nuevo. */
export async function reintentarExtraccionAction(
  protocoloId: string,
): Promise<ActionResult> {
  const check = await verificarPropiedadEditable(protocoloId);
  if (!check.ok) return check;

  const admin = createAdminClient();

  // Buscar el documento formato_protocolo VIGENTE (la última versión por ronda).
  // Con versionado por ronda puede haber varias versiones; tomamos la más
  // reciente para no romper con maybeSingle ni re-extraer una versión vieja.
  const { data: doc } = await admin
    .from("protocolo_documentos")
    .select("id, storage_path, mime_type")
    .eq("protocolo_id", protocoloId)
    .eq("tipo_documento_id", "formato_protocolo")
    .order("ronda", { ascending: false })
    .order("uploaded_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (!doc) return { ok: false, error: "No hay formato_protocolo subido en este protocolo." };

  // Descargar el archivo, re-extraer texto
  const { data: fileData, error: errDl } = await admin.storage
    .from(BUCKET)
    .download(doc.storage_path);
  if (errDl || !fileData) {
    return { ok: false, error: "No se pudo leer el archivo desde Storage." };
  }
  const buffer = Buffer.from(await fileData.arrayBuffer());
  let texto: string;
  try {
    const result = await extraerTextoDeBuffer(buffer, doc.mime_type);
    texto = result.texto;
  } catch (e) {
    return {
      ok: false,
      error: e instanceof Error ? e.message : "Error al extraer texto",
    };
  }

  // Nueva extracción pendiente (no borramos las anteriores; quedan como historial)
  await admin.from("extracciones_ia").insert({
    protocolo_id: protocoloId,
    documento_id: doc.id,
    texto_fuente: texto,
    estado: "pendiente",
  });

  await admin
    .from("protocolos")
    .update({ esperando_extraccion: true })
    .eq("id", protocoloId);

  await admin.from("protocolo_eventos").insert({
    protocolo_id: protocoloId,
    tipo: "extraccion_reintentada",
    descripcion: "El investigador solicitó re-analizar el protocolo con IA",
    actor_id: check.usuarioId,
  });

  revalidatePath(`/protocolo/${protocoloId}/procesando`);
  revalidatePath(`/protocolo/${protocoloId}/editar`);
  return { ok: true };
}

/** Saltar la extracción y abrir el wizard manual directo. */
export async function saltarExtraccionAction(
  protocoloId: string,
): Promise<ActionResult> {
  const check = await verificarPropiedadEditable(protocoloId);
  if (!check.ok) return check;

  const admin = createAdminClient();
  await admin
    .from("protocolos")
    .update({ esperando_extraccion: false })
    .eq("id", protocoloId);

  revalidatePath(`/protocolo/${protocoloId}/editar`);
  redirect(`/protocolo/${protocoloId}/editar`);
}

// ============================================================
// Eliminar borrador
// ============================================================

export async function eliminarBorradorAction(
  protocoloId: string,
): Promise<ActionResult> {
  const check = await verificarPropiedadEditable(protocoloId);
  if (!check.ok) return check;

  // Solo se elimina un BORRADOR. La comprobación va antes de tocar Storage:
  // antes los archivos se borraban primero y el filtro de estado llegaba
  // después, así que un protocolo ya dictaminado (con observaciones) perdía
  // sus documentos aunque el registro no se eliminara.
  if (check.estado !== "borrador") {
    return {
      ok: false,
      error:
        "Solo se pueden eliminar borradores. Este protocolo ya fue sometido al CEICS y su expediente se conserva.",
    };
  }

  const admin = createAdminClient();

  // Eliminar archivos de Storage primero
  const { data: docs } = await admin
    .from("protocolo_documentos")
    .select("storage_path")
    .eq("protocolo_id", protocoloId);

  if (docs && docs.length > 0) {
    await admin.storage.from(BUCKET).remove(docs.map((d) => d.storage_path));
  }

  const { error } = await admin
    .from("protocolos")
    .delete()
    .eq("id", protocoloId)
    .eq("estado", "borrador");

  if (error) return { ok: false, error: error.message };

  revalidatePath("/dashboard");
  return { ok: true };
}
