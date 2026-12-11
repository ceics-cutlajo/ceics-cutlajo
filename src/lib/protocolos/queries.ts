/**
 * Queries de lectura para protocolos. Todas corren server-side.
 *
 * NOTA: Usan admin client (service_role) para evitar el desalineamiento entre
 * `auth.uid()` (de auth.users) y `usuarios.id` (UUID propio generado en la app).
 * El filtrado de seguridad se hace explícitamente comparando el `id` del usuario
 * recuperado por email. Cuando se arregle ese mapeo (sesión futura, ADR-010 pendiente)
 * se puede volver a depender de RLS.
 */
import { createAdminClient } from "@/lib/supabase/admin";
import { obtenerUsuarioActual, esMiembroComite } from "@/lib/auth/usuario-actual";
import type { EstadoProtocolo } from "@/types/domain";
import {
  clasificarDocumentosPorRonda,
  derivarTipoRonda,
  type TipoRonda,
} from "@/lib/reevaluacion/reglas";
import { ESTADOS_EN_EVALUACION } from "./clasificar-bandeja";

export type ProtocoloResumen = {
  id: string;
  clave: string | null;
  titulo: string;
  estado: EstadoProtocolo;
  created_at: string;
  submitted_at: string | null;
  numero_oficio: string | null;
};

export type ProtocoloCompleto = {
  id: string;
  clave: string | null;
  numero_consecutivo: number;
  titulo: string;
  resumen: string | null;
  estado: EstadoProtocolo;
  investigador_principal_id: string;
  area_conocimiento_id: number | null;
  tipo_investigacion_id: string | null;
  clasificacion_riesgo: "sin_riesgo" | "riesgo_minimo" | "riesgo_mayor_minimo" | null;
  involucra_humanos: boolean;
  involucra_menores: boolean;
  involucra_datos_geneticos: boolean;
  involucra_medicamento: boolean;
  solicita_dispensa_consentimiento: boolean;
  // Campos clínicos (pueden venir de IA o capturarse a mano)
  objetivo_general: string | null;
  objetivos_especificos: string[];
  criterios_inclusion: string[];
  criterios_exclusion: string[];
  metodologia: string | null;
  cronograma: { etapa: string; inicio?: string; fin?: string }[];
  // Estado de extracción IA
  esperando_extraccion: boolean;
  extraccion_id: string | null;
  ronda_actual: number;
  numero_oficio: string | null;
  created_at: string;
  submitted_at: string | null;
  dictaminado_at: string | null;
  fecha_aprobacion: string | null;
  fecha_vencimiento: string | null;
  recomendacion_comite:
    | "aprobar"
    | "aprobar_con_observaciones"
    | "no_aprobar"
    | "sin_decisivos"
    | null;
};

/** Metadata de campos extraídos por IA (confianza por campo, fragmento-fuente). */
export type CampoExtraido = {
  valor: unknown;
  confianza: "alta" | "media" | "baja";
  fuente?: string;
};

export type ResultadoExtraccion = {
  campos: Record<string, CampoExtraido>;
  alertas?: string[];
  tokens_input?: number;
  tokens_output?: number;
};

export type CoInvestigadorRow = {
  id: string;
  nombre: string;
  apellido_paterno: string;
  apellido_materno: string | null;
  adscripcion: string | null;
  email: string | null;
  orden: number;
};

export type DocumentoRow = {
  id: string;
  tipo_documento_id: string;
  nombre_original: string;
  storage_path: string;
  mime_type: string;
  tamano_bytes: number;
  uploaded_at: string;
  /** Etiqueta libre (solo anexos); null para los tipos fijos. */
  etiqueta: string | null;
  /** Ronda de evaluación para la que se subió (1 = sometimiento inicial). */
  ronda: number;
};

export type EventoRow = {
  id: string;
  tipo: string;
  descripcion: string | null;
  created_at: string;
  datos: Record<string, unknown> | null;
};

/**
 * Lista los protocolos del investigador actual. Si es miembro del comité,
 * lista todos los que han sido enviados (no borradores ajenos).
 */
export async function listarProtocolos(): Promise<ProtocoloResumen[]> {
  const usuario = await obtenerUsuarioActual();
  const admin = createAdminClient();

  const esComite = usuario.roles.some((r) =>
    ["presidente", "comite_vocal", "comite_secretario", "admin_sistema"].includes(r),
  );

  let query = admin
    .from("protocolos")
    .select("id, clave, titulo, estado, created_at, submitted_at, numero_oficio")
    .order("created_at", { ascending: false });

  if (esComite) {
    // Comité ve todo lo enviado + sus propios borradores
    query = query.or(
      `investigador_principal_id.eq.${usuario.usuarioId},estado.neq.borrador`,
    );
  } else {
    query = query.eq("investigador_principal_id", usuario.usuarioId);
  }

  const { data, error } = await query;
  if (error) {
    console.error("listarProtocolos error:", error);
    return [];
  }
  return (data ?? []) as ProtocoloResumen[];
}

export async function obtenerProtocolo(
  protocoloId: string,
  opciones: { incluirEventos?: boolean; incluirExtraccion?: boolean } = {},
): Promise<{
  protocolo: ProtocoloCompleto;
  coInvestigadores: CoInvestigadorRow[];
  documentos: DocumentoRow[];
  /** Versiones de rondas anteriores que fueron sustituidas (se conservan). */
  documentosHistorial: DocumentoRow[];
  eventos: EventoRow[];
  esPropietario: boolean;
  extraccion: ResultadoExtraccion | null;
} | null> {
  const usuario = await obtenerUsuarioActual();
  const admin = createAdminClient();

  const { data: protocolo, error } = await admin
    .from("protocolos")
    .select("*")
    .eq("id", protocoloId)
    .single();
  if (error || !protocolo) return null;

  const esPropietario = protocolo.investigador_principal_id === usuario.usuarioId;
  const esComite = usuario.roles.some((r) =>
    ["presidente", "comite_vocal", "comite_secretario", "admin_sistema"].includes(r),
  );

  // Seguridad: el dueño puede ver siempre; comité solo si no es borrador ajeno
  if (!esPropietario && !esComite) return null;
  if (!esPropietario && protocolo.estado === "borrador") return null;

  const [{ data: coInvs }, { data: docs }, { data: eventos }, extPromise] = await Promise.all([
    admin
      .from("protocolo_co_investigadores")
      .select("id, nombre, apellido_paterno, apellido_materno, adscripcion, email, orden")
      .eq("protocolo_id", protocoloId)
      .order("orden"),
    admin
      .from("protocolo_documentos")
      .select("id, tipo_documento_id, nombre_original, storage_path, mime_type, tamano_bytes, uploaded_at, etiqueta, ronda")
      .eq("protocolo_id", protocoloId)
      .order("ronda", { ascending: false })
      .order("uploaded_at", { ascending: false }),
    opciones.incluirEventos === false ? Promise.resolve({ data: [] }) : admin
      .from("protocolo_eventos")
      .select("id, tipo, descripcion, created_at, datos")
      .eq("protocolo_id", protocoloId)
      .order("created_at", { ascending: false })
      .limit(50),
    opciones.incluirExtraccion !== false && protocolo.extraccion_id
      ? admin
          .from("extracciones_ia")
          .select("resultado_json")
          .eq("id", protocolo.extraccion_id)
          .maybeSingle()
      : Promise.resolve({ data: null }),
  ]);

  const extraccionRaw = (extPromise as { data: { resultado_json: ResultadoExtraccion | null } | null }).data;
  const extraccion = extraccionRaw?.resultado_json ?? null;

  // Normalizar campos JSON que pueden venir como null
  const protocoloNorm: ProtocoloCompleto = {
    ...protocolo,
    objetivos_especificos: protocolo.objetivos_especificos ?? [],
    criterios_inclusion: protocolo.criterios_inclusion ?? [],
    criterios_exclusion: protocolo.criterios_exclusion ?? [],
    cronograma: protocolo.cronograma ?? [],
  } as ProtocoloCompleto;

  // Versionado por ronda: la versión VIGENTE de cada tipo de documento es la
  // más reciente; `docs` viene ordenado por (ronda desc, uploaded_at desc), así
  // que la primera ocurrencia de cada tipo es la vigente. Las versiones
  // sustituidas no se pierden: van a `documentosHistorial` para que el comité
  // pueda comparar contra lo que evaluó en la ronda anterior.
  // (La clasificación depende de ese orden de la query — no reordenar antes.)
  const conRonda = ((docs ?? []) as DocumentoRow[]).map((d) => ({
    ...d,
    ronda: d.ronda ?? 1,
  }));
  const { vigentes: docsVigentes, historial: docsHistorial } =
    clasificarDocumentosPorRonda(conRonda);
  // Orden de presentación estable por tipo (independiente de la ronda/fecha,
  // para no mezclar visualmente versiones de distintas rondas por timestamp).
  docsVigentes.sort((a, b) => a.tipo_documento_id.localeCompare(b.tipo_documento_id));

  return {
    protocolo: protocoloNorm,
    coInvestigadores: (coInvs ?? []) as CoInvestigadorRow[],
    documentos: docsVigentes,
    documentosHistorial: docsHistorial,
    eventos: (eventos ?? []) as EventoRow[],
    esPropietario,
    extraccion,
  };
}

/** Métricas agregadas para el Tablero del Presidente. */
export type KpisPresidencia = {
  totalAno: number;
  recibidosMes: number;
  enEvaluacion: number;
  dictaminadosAno: number;
  pendientesMiFirma: number;
};

export async function obtenerKpisPresidencia(): Promise<KpisPresidencia> {
  const admin = createAdminClient();
  const ahora = new Date();
  const inicioMes = new Date(ahora.getFullYear(), ahora.getMonth(), 1).toISOString();
  const inicioAno = new Date(ahora.getFullYear(), 0, 1).toISOString();

  const [totalAno, recibidos, enEval, dictaminados, pendientes] = await Promise.all([
    admin
      .from("protocolos")
      .select("id", { count: "exact", head: true })
      .gte("submitted_at", inicioAno),
    admin
      .from("protocolos")
      .select("id", { count: "exact", head: true })
      .gte("submitted_at", inicioMes),
    admin
      .from("protocolos")
      .select("id", { count: "exact", head: true })
      .in("estado", ["en_evaluacion_ia", "en_revision_comite", "observaciones"]),
    admin
      .from("protocolos")
      .select("id", { count: "exact", head: true })
      .in("estado", ["aprobado", "aprobado_con_observaciones", "rechazado"])
      .gte("dictaminado_at", inicioAno),
    admin
      .from("protocolos")
      .select("id", { count: "exact", head: true })
      .in("estado", ["listo_dictamen", "correcciones_menores"]),
  ]);

  return {
    totalAno: totalAno.count ?? 0,
    recibidosMes: recibidos.count ?? 0,
    enEvaluacion: enEval.count ?? 0,
    dictaminadosAno: dictaminados.count ?? 0,
    pendientesMiFirma: pendientes.count ?? 0,
  };
}

/** Bandeja del comité: protocolos en estados intermedios, con badge de conflicto de interés. */
export type ProtocoloBandeja = ProtocoloResumen & {
  resumen: string | null;
  ip_nombre: string;
  conflictoInteres: boolean;
  solicita_dispensa_consentimiento: boolean;
  ronda_actual: number;
  emailsConflicto: string[];
  /** Modalidad de la ronda en curso (derivada del acta de la ronda previa). */
  tipo_ronda: TipoRonda;
};

/**
 * Protocolos EN EVALUACIÓN: desde que se someten hasta que existe el acta
 * final. Incluye los que esperan correcciones del investigador (acta con
 * observaciones) y las correcciones menores por ratificar: siguen activos.
 */
export async function listarBandejaComite(): Promise<ProtocoloBandeja[]> {
  const usuario = await obtenerUsuarioActual();
  if (!esMiembroComite(usuario.roles)) return [];
  const admin = createAdminClient();
  const emailUsuario = usuario.email.toLowerCase();

  const { data: prots } = await admin
    .from("protocolos")
    .select(
      "id, clave, titulo, resumen, estado, created_at, submitted_at, numero_oficio, investigador_principal_id, solicita_dispensa_consentimiento, ronda_actual",
    )
    .in("estado", [...ESTADOS_EN_EVALUACION])
    .order("submitted_at", { ascending: false, nullsFirst: false });

  if (!prots || prots.length === 0) return [];

  // Resolución del acta previa, solo para protocolos en ronda 2+: dice si la
  // ronda es una re-evaluación completa o una verificación de observaciones.
  const idsRondaPosterior = prots
    .filter((p) => (p.ronda_actual ?? 1) > 1)
    .map((p) => p.id);
  const resolucionPrevia = new Map<string, string>();
  if (idsRondaPosterior.length > 0) {
    const { data: actas } = await admin
      .from("actas")
      .select("protocolo_id, ronda, resolucion")
      .in("protocolo_id", idsRondaPosterior)
      .order("ronda", { ascending: false });
    const rondaDe = new Map(prots.map((p) => [p.id, p.ronda_actual ?? 1]));
    for (const a of actas ?? []) {
      // La más reciente ANTERIOR a la ronda en curso (viene ordenado desc).
      if (resolucionPrevia.has(a.protocolo_id)) continue;
      if ((a.ronda ?? 1) < (rondaDe.get(a.protocolo_id) ?? 1)) {
        resolucionPrevia.set(a.protocolo_id, a.resolucion);
      }
    }
  }

  const ipIds = Array.from(new Set(prots.map((p) => p.investigador_principal_id)));
  const protocoloIds = prots.map((p) => p.id);

  // Este contexto se reutiliza para la votación: no truncar conflictos al
  // alcanzar el límite de filas de PostgREST ni tratarlos como ausentes si falla.
  const leerCoInvestigadores = async () => {
    const todos: { protocolo_id: string; email: string | null }[] = [];
    for (let inicio = 0; inicio < protocoloIds.length; inicio += 100) {
      const lote = protocoloIds.slice(inicio, inicio + 100);
      for (let offset = 0; ; offset += 1000) {
        const { data, error } = await admin
          .from("protocolo_co_investigadores")
          .select("id, protocolo_id, email")
          .in("protocolo_id", lote)
          .order("id")
          .range(offset, offset + 999);
        if (error) throw new Error("No se pudieron verificar los co-investigadores.");
        todos.push(...(data ?? []));
        if (!data || data.length < 1000) break;
      }
    }
    return todos;
  };
  const [ipsResult, coInvs] = await Promise.all([
    admin
      .from("usuarios")
      .select("id, nombre, apellido_paterno, apellido_materno, email")
      .in("id", ipIds),
    leerCoInvestigadores(),
  ]);
  if (ipsResult.error) throw new Error("No se pudieron verificar los investigadores.");

  const ipPorId = new Map<
    string,
    { nombre: string; apellido_paterno: string; apellido_materno: string | null; email: string }
  >();
  (ipsResult.data ?? []).forEach((u) => ipPorId.set(u.id, u));

  const emailsPorProtocolo = new Map<string, Set<string>>();
  coInvs.forEach((c) => {
    if (!c.email) return;
    const set = emailsPorProtocolo.get(c.protocolo_id) ?? new Set<string>();
    set.add(c.email.toLowerCase());
    emailsPorProtocolo.set(c.protocolo_id, set);
  });

  return prots.map((p) => {
    const ipData = ipPorId.get(p.investigador_principal_id);
    const ipEmail = ipData?.email.toLowerCase();
    const emailsCoInv = emailsPorProtocolo.get(p.id) ?? new Set<string>();
    const conflictoInteres = ipEmail === emailUsuario || emailsCoInv.has(emailUsuario);
    return {
      id: p.id,
      clave: p.clave,
      titulo: p.titulo,
      resumen: p.resumen,
      estado: p.estado,
      created_at: p.created_at,
      submitted_at: p.submitted_at,
      numero_oficio: p.numero_oficio,
      ip_nombre: ipData
        ? `${ipData.nombre} ${ipData.apellido_paterno}${
            ipData.apellido_materno ? " " + ipData.apellido_materno : ""
          }`
        : "—",
      conflictoInteres,
      solicita_dispensa_consentimiento: p.solicita_dispensa_consentimiento ?? false,
      ronda_actual: p.ronda_actual ?? 1,
      emailsConflicto: [...(ipEmail ? [ipEmail] : []), ...emailsCoInv],
      tipo_ronda: derivarTipoRonda(p.ronda_actual ?? 1, resolucionPrevia.get(p.id)),
    };
  });
}

/** Vista anual completa para el Tablero del Presidente (estados activos + dictaminados). */
export type ProtocoloDelAno = ProtocoloResumen & {
  ip_nombre: string;
  conflictoInteres: boolean;
  fecha_aprobacion: string | null;
  fecha_vencimiento: string | null;
  dictaminado_at: string | null;
};

export async function listarProtocolosAno(): Promise<ProtocoloDelAno[]> {
  const usuario = await obtenerUsuarioActual();
  const admin = createAdminClient();
  const emailUsuario = usuario.email.toLowerCase();

  const inicioAno = new Date(new Date().getFullYear(), 0, 1).toISOString();

  const { data: prots } = await admin
    .from("protocolos")
    .select(
      "id, clave, titulo, estado, created_at, submitted_at, numero_oficio, investigador_principal_id, fecha_aprobacion, fecha_vencimiento, dictaminado_at",
    )
    .gte("submitted_at", inicioAno)
    .not("submitted_at", "is", null)
    .order("submitted_at", { ascending: false, nullsFirst: false });

  if (!prots || prots.length === 0) return [];

  const ipIds = Array.from(new Set(prots.map((p) => p.investigador_principal_id)));
  const protocoloIds = prots.map((p) => p.id);

  const [ipsResult, coInvsResult] = await Promise.all([
    admin
      .from("usuarios")
      .select("id, nombre, apellido_paterno, apellido_materno, email")
      .in("id", ipIds),
    admin
      .from("protocolo_co_investigadores")
      .select("protocolo_id, email")
      .in("protocolo_id", protocoloIds),
  ]);

  const ipPorId = new Map<
    string,
    { nombre: string; apellido_paterno: string; apellido_materno: string | null; email: string }
  >();
  (ipsResult.data ?? []).forEach((u) => ipPorId.set(u.id, u));

  const emailsPorProtocolo = new Map<string, Set<string>>();
  (coInvsResult.data ?? []).forEach((c) => {
    if (!c.email) return;
    const set = emailsPorProtocolo.get(c.protocolo_id) ?? new Set<string>();
    set.add(c.email.toLowerCase());
    emailsPorProtocolo.set(c.protocolo_id, set);
  });

  return prots.map((p) => {
    const ipData = ipPorId.get(p.investigador_principal_id);
    const ipEmail = ipData?.email.toLowerCase();
    const emailsCoInv = emailsPorProtocolo.get(p.id) ?? new Set<string>();
    const conflictoInteres = ipEmail === emailUsuario || emailsCoInv.has(emailUsuario);
    return {
      id: p.id,
      clave: p.clave,
      titulo: p.titulo,
      estado: p.estado,
      created_at: p.created_at,
      submitted_at: p.submitted_at,
      numero_oficio: p.numero_oficio,
      fecha_aprobacion: p.fecha_aprobacion,
      fecha_vencimiento: p.fecha_vencimiento,
      dictaminado_at: p.dictaminado_at,
      ip_nombre: ipData
        ? `${ipData.nombre} ${ipData.apellido_paterno}${
            ipData.apellido_materno ? " " + ipData.apellido_materno : ""
          }`
        : "—",
      conflictoInteres,
    };
  });
}

export type ExtraccionStatus = {
  protocolo_id: string;
  esperando_extraccion: boolean;
  extraccion: {
    id: string;
    estado: "pendiente" | "procesando" | "completado" | "error";
    created_at: string;
    procesando_desde: string | null;
    completed_at: string | null;
    error_mensaje: string | null;
    texto_caracteres: number | null;
    modelo: string | null;
  } | null;
};

/** Estado actual de la extracción IA del protocolo (la más reciente). */
export async function obtenerEstadoExtraccion(
  protocoloId: string,
): Promise<ExtraccionStatus | null> {
  const admin = createAdminClient();
  const { data: prot } = await admin
    .from("protocolos")
    .select("id, esperando_extraccion")
    .eq("id", protocoloId)
    .single();
  if (!prot) return null;

  const { data: ext } = await admin
    .from("extracciones_ia")
    .select(
      "id, estado, created_at, procesando_desde, completed_at, error_mensaje, texto_caracteres, modelo",
    )
    .eq("protocolo_id", protocoloId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  let extraccion = ext;
  let esperando = prot.esperando_extraccion;

  // Auto-recuperación de extracciones colgadas. Si la función de IA murió (p.ej.
  // Vercel mató el proceso al alcanzar su límite de 120s), la fila puede quedar
  // atrapada en 'procesando' indefinidamente y el investigador vería un spinner
  // sin fin. La llamada a la IA se aborta a los ~110s y el handler marca 'error';
  // por tanto, una fila que SIGA en 'procesando' pasados 150s implica que la
  // función entera murió. El umbral DEBE superar maxDuration (120s) para no
  // marcar error a una extracción que sigue legítimamente en curso. La marcamos
  // como 'error' (visible, con botón Reintentar) y apagamos la espera para que la
  // pantalla redirija al wizard. Esta query se ejecuta en cada refresco (cada
  // 15s) de la pantalla `procesando`, así que la recuperación es casi inmediata
  // sin depender de crons.
  const STALE_MS = 150_000;
  if (
    ext &&
    ext.estado === "procesando" &&
    ext.procesando_desde &&
    Date.now() - new Date(ext.procesando_desde).getTime() > STALE_MS
  ) {
    const mensaje =
      "El análisis se interrumpió por exceder el tiempo límite. Reintenta el análisis o salta y llena el formulario manualmente.";
    await admin
      .from("extracciones_ia")
      .update({
        estado: "error",
        completed_at: new Date().toISOString(),
        error_mensaje: mensaje,
      })
      .eq("id", ext.id)
      .eq("estado", "procesando"); // idempotente: solo si sigue colgada
    await admin
      .from("protocolos")
      .update({ esperando_extraccion: false })
      .eq("id", protocoloId);
    extraccion = { ...ext, estado: "error" as const, error_mensaje: mensaje };
    esperando = false;
  }

  return {
    protocolo_id: prot.id,
    esperando_extraccion: esperando,
    extraccion,
  };
}

/** URL firmada para descargar un documento desde Storage (válida 60 s). */
export async function urlFirmadaDocumento(storagePath: string): Promise<string | null> {
  const admin = createAdminClient();
  const { data, error } = await admin.storage
    .from("protocolos")
    .createSignedUrl(storagePath, 60);
  if (error || !data) return null;
  return data.signedUrl;
}
