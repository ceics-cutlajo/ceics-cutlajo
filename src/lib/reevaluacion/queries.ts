/**
 * Consultas del ciclo de observaciones: respuestas del investigador y
 * verificación del comité por observación (tablas de la migración 028).
 *
 * Tolerancia: mientras la migración 028 no esté aplicada, las lecturas
 * devuelven listas vacías y `disponible: false`; la plataforma sigue
 * funcionando con el flujo anterior. Las acciones que ESCRIBEN usan
 * `estadoEsquemaVerificacion()` para distinguir "aún no existe" de "no se
 * pudo consultar".
 */
import { createAdminClient } from "@/lib/supabase/admin";
import {
  derivarTipoRonda,
  parsearObservacionesActa,
  type MarcaVerificacion,
  type ObservacionActa,
  type TipoRonda,
} from "./reglas";

type AdminClient = ReturnType<typeof createAdminClient>;

/**
 * Códigos con que responde la API cuando la tabla o la columna aún no existen
 * (PostgREST: caché de esquema; Postgres: relación/columna indefinida).
 */
const CODIGOS_SIN_ESQUEMA = new Set(["PGRST205", "PGRST204", "42P01", "42703"]);

function esErrorSinEsquema(error: { code?: string | null } | null): boolean {
  return !!error?.code && CODIGOS_SIN_ESQUEMA.has(error.code);
}

/** Una vez confirmada, la migración no desaparece: se recuerda en memoria. */
let esquemaConfirmado = false;

export type EstadoEsquema = "disponible" | "pendiente" | "error";

/**
 * ¿Está aplicada la migración 028?
 *  - "disponible": sí; se pueden guardar respuestas y verificaciones.
 *  - "pendiente": todavía no (la tabla no existe).
 *  - "error": no se pudo consultar (falla transitoria); quien escribe debe
 *    pedir que se reintente en lugar de asumir cualquiera de las dos.
 * Se consulta la ÚLTIMA tabla que crea la migración: si existe, lo anterior
 * (columna `tipo_ronda` y tabla de respuestas) también.
 */
export async function estadoEsquemaVerificacion(
  admin: AdminClient = createAdminClient(),
): Promise<EstadoEsquema> {
  if (esquemaConfirmado) return "disponible";
  const { error } = await admin.from("evaluaciones_observaciones").select("id").limit(1);
  if (!error) {
    esquemaConfirmado = true;
    return "disponible";
  }
  if (esErrorSinEsquema(error)) return "pendiente";
  console.error("[reevaluacion] no se pudo comprobar la migración 028:", error.message);
  return "error";
}

export type RespuestaGuardada = {
  numero: number;
  /** Texto de la observación tal como estaba en el acta al responder. */
  observacion: string;
  respuesta: string;
  updated_at: string | null;
};

/** Respuestas del investigador para la ronda indicada (la que abren). */
export async function listarRespuestasObservaciones(
  protocoloId: string,
  ronda: number,
  admin: AdminClient = createAdminClient(),
): Promise<RespuestaGuardada[]> {
  const { data, error } = await admin
    .from("protocolo_respuestas_observaciones")
    .select("numero, observacion, respuesta, updated_at")
    .eq("protocolo_id", protocoloId)
    .eq("ronda", ronda)
    .order("numero", { ascending: true });
  if (error) {
    if (!esErrorSinEsquema(error)) {
      console.error("[reevaluacion] respuestas a observaciones:", error.message);
    }
    return [];
  }
  return (data ?? []).map((r) => ({
    numero: r.numero as number,
    observacion: r.observacion as string,
    respuesta: (r.respuesta as string | null) ?? "",
    updated_at: (r.updated_at as string | null) ?? null,
  }));
}

export type ActaDeReferencia = {
  numero_oficio: string;
  resolucion: string;
  ronda: number;
  fecha_emision: string | null;
  vigencia_meses: number | null;
};

export type ContextoRonda = {
  /** Migración 028 aplicada: hay dónde guardar respuestas y verificaciones. */
  disponible: boolean;
  /** Ronda a la que se refiere este contexto. */
  ronda: number;
  tipoRonda: TipoRonda;
  /** Acta de la ronda anterior: la que planteó las observaciones. */
  actaPrevia: ActaDeReferencia | null;
  observaciones: ObservacionActa[];
  respuestas: RespuestaGuardada[];
};

/**
 * Todo lo que define una ronda posterior a la primera: el acta que la
 * originó, sus observaciones y lo que respondió el investigador.
 *
 * `ronda` es la ronda de destino: la que está en curso, o la que el
 * investigador está preparando mientras corrige (ver `rondaEnPreparacion`).
 */
export async function obtenerContextoRonda(
  protocoloId: string,
  ronda: number,
  admin: AdminClient = createAdminClient(),
): Promise<ContextoRonda> {
  if (!ronda || ronda <= 1) {
    return {
      disponible: false,
      ronda: 1,
      tipoRonda: "inicial",
      actaPrevia: null,
      observaciones: [],
      respuestas: [],
    };
  }
  const [{ data: acta }, esquema] = await Promise.all([
    admin
      .from("actas")
      .select("numero_oficio, resolucion, observaciones, ronda, fecha_emision, vigencia_meses")
      .eq("protocolo_id", protocoloId)
      .eq("ronda", ronda - 1)
      .maybeSingle(),
    estadoEsquemaVerificacion(admin),
  ]);
  const disponible = esquema === "disponible";
  const respuestas = disponible
    ? await listarRespuestasObservaciones(protocoloId, ronda, admin)
    : [];
  return {
    disponible,
    ronda,
    tipoRonda: derivarTipoRonda(ronda, (acta?.resolucion as string | null) ?? null),
    actaPrevia: acta
      ? {
          numero_oficio: acta.numero_oficio as string,
          resolucion: acta.resolucion as string,
          ronda: (acta.ronda as number | null) ?? ronda - 1,
          fecha_emision: (acta.fecha_emision as string | null) ?? null,
          vigencia_meses: (acta.vigencia_meses as number | null) ?? null,
        }
      : null,
    observaciones: parsearObservacionesActa(acta?.observaciones as string | null),
    respuestas,
  };
}

export type MarcaDeMiembro = MarcaVerificacion & { miembro_id: string };

/**
 * Verificación por observación de todos los votos de una ronda (para la
 * matriz de Presidencia y el borrador de observaciones del acta).
 */
export async function listarVerificacionRonda(
  protocoloId: string,
  ronda: number,
  admin: AdminClient = createAdminClient(),
): Promise<MarcaDeMiembro[]> {
  const { data: evals } = await admin
    .from("evaluaciones")
    .select("id, miembro_id")
    .eq("protocolo_id", protocoloId)
    .eq("ronda", ronda);
  const porEvaluacion = new Map<string, string>();
  for (const e of evals ?? []) porEvaluacion.set(e.id as string, e.miembro_id as string);
  if (porEvaluacion.size === 0) return [];

  const { data, error } = await admin
    .from("evaluaciones_observaciones")
    .select("evaluacion_id, numero, atendida, comentario")
    .in("evaluacion_id", [...porEvaluacion.keys()])
    .order("numero", { ascending: true });
  if (error) {
    if (!esErrorSinEsquema(error)) {
      console.error("[reevaluacion] verificación de la ronda:", error.message);
    }
    return [];
  }
  return (data ?? []).map((f) => ({
    miembro_id: porEvaluacion.get(f.evaluacion_id as string) ?? "",
    numero: f.numero as number,
    atendida: f.atendida as boolean,
    comentario: (f.comentario as string | null) ?? null,
  }));
}

/** Lo que marcó un miembro, observación por observación, en su voto. */
export async function obtenerMarcasEvaluacion(
  evaluacionId: string,
  admin: AdminClient = createAdminClient(),
): Promise<MarcaVerificacion[]> {
  const { data, error } = await admin
    .from("evaluaciones_observaciones")
    .select("numero, atendida, comentario")
    .eq("evaluacion_id", evaluacionId)
    .order("numero", { ascending: true });
  if (error) {
    if (!esErrorSinEsquema(error)) {
      console.error("[reevaluacion] marcas de la evaluación:", error.message);
    }
    return [];
  }
  return (data ?? []).map((f) => ({
    numero: f.numero as number,
    atendida: f.atendida as boolean,
    comentario: (f.comentario as string | null) ?? null,
  }));
}
