/**
 * Transparencia de la votación del comité: quién votó, cuándo y en qué sentido,
 * por protocolo. Por decisión del CEICS estos datos son públicos (fomento de la
 * transparencia). NO se exponen los comentarios individuales; el nombre del
 * investigador se omite en la vista pública (lo decide cada llamador).
 */
import { createAdminClient } from "@/lib/supabase/admin";
import { listarMiembrosElegiblesComite, type MiembroComite } from "./queries";
import type { TipoVoto } from "./types";
import { derivarTipoRonda, etiquetaRonda } from "@/lib/reevaluacion/reglas";

export type EstadoVotoMiembro = "voto" | "pendiente" | "conflicto";

export type VotoMiembro = {
  miembroId: string;
  nombre: string;
  apellidoPaterno: string;
  esPresidente: boolean;
  estado: EstadoVotoMiembro;
  voto: TipoVoto | null;
  votadoAt: string | null;
};

export type ContextoVotacion = {
  id: string;
  ronda_actual: number;
  estado: string;
  emailsConflicto: string[];
};

type EvaluacionResumen = {
  protocolo_id: string;
  miembro_id: string;
  ronda: number;
  voto_global: string;
  conflicto_interes: boolean;
  votado_at: string | null;
};

/**
 * Ronda cuyos votos se muestran. Normalmente la ronda en curso; la
 * ratificación menor (sin votación propia) conserva la de la ronda anterior.
 * `propias` son las evaluaciones de ESE protocolo.
 */
export function rondaMostrada(
  contexto: Pick<ContextoVotacion, "ronda_actual" | "estado">,
  propias: { ronda: number }[],
): number {
  const rondaActual = contexto.ronda_actual ?? 1;
  const heredaVotos = [
    "correcciones_menores",
    "aprobado",
    "aprobado_con_observaciones",
  ].includes(contexto.estado);
  return heredaVotos && !propias.some((e) => e.ronda === rondaActual)
    ? Math.max(
        0,
        ...propias.filter((e) => e.ronda <= rondaActual).map((e) => e.ronda),
      )
    : rondaActual;
}

/** Una sola ronda por expediente. La ratificación menor conserva la votación
 * que la sustenta; una nueva revisión del comité comienza con votos pendientes.
 */
export function construirResumenVotos(
  contexto: ContextoVotacion,
  miembros: MiembroComite[],
  evaluaciones: EvaluacionResumen[],
): VotoMiembro[] {
  const propias = evaluaciones.filter((e) => e.protocolo_id === contexto.id);
  const ronda = rondaMostrada(contexto, propias);
  const porMiembro = new Map(
    propias.filter((e) => e.ronda === ronda).map((e) => [e.miembro_id, e]),
  );
  const coi = new Set(
    contexto.emailsConflicto.map((email) => email.toLowerCase()),
  );
  return miembros
    .map((m): VotoMiembro => {
      const base = {
        miembroId: m.id,
        nombre: m.nombre,
        apellidoPaterno: m.apellidoPaterno,
        esPresidente: m.esPresidente,
      };
      const ev = porMiembro.get(m.id);
      if (ev)
        return ev.conflicto_interes
          ? { ...base, estado: "conflicto", voto: null, votadoAt: ev.votado_at }
          : {
              ...base,
              estado: "voto",
              voto: ev.voto_global as TipoVoto,
              votadoAt: ev.votado_at,
            };
      return {
        ...base,
        estado: coi.has(m.email.toLowerCase()) ? "conflicto" : "pendiente",
        voto: null,
        votadoAt: null,
      };
    })
    .sort((a, b) =>
      a.esPresidente !== b.esPresidente
        ? a.esPresidente
          ? -1
          : 1
        : a.apellidoPaterno.localeCompare(b.apellidoPaterno, "es"),
    );
}

/** Carga acotada por lotes, nunca una tanda de peticiones por expediente.
 * Los llamadores privados deben autorizar el acceso antes de proporcionar IDs.
 * contextoPre reutiliza los IP/coautores/rondas que ya cargó la bandeja o detalle.
 * Si se entrega `rondasMostradas`, se anota ahí la ronda cuyos votos se
 * devuelven para cada protocolo (ver `rondaMostrada`).
 */
export async function resumenVotacionProtocolos(
  protocoloIds: string[],
  miembrosPre?: MiembroComite[],
  contextoPre?: ContextoVotacion[],
  rondasMostradas?: Map<string, number>,
): Promise<Map<string, VotoMiembro[]>> {
  const ids = [...new Set(protocoloIds)];
  if (!ids.length) return new Map();
  const admin = createAdminClient();
  const miembros = miembrosPre ?? (await listarMiembrosElegiblesComite());
  const resultado = new Map<string, VotoMiembro[]>();
  for (let inicio = 0; inicio < ids.length; inicio += 100) {
    const lote = ids.slice(inicio, inicio + 100);
    let contextos = contextoPre?.filter((p) => lote.includes(p.id));
    const leerEvaluaciones = async () => {
      const todas: EvaluacionResumen[] = [];
      for (let offset = 0; ; offset += 1000) {
        const { data, error } = await admin
          .from("evaluaciones")
          .select(
            "id, protocolo_id, miembro_id, ronda, voto_global, conflicto_interes, votado_at",
          )
          .in("protocolo_id", lote)
          .order("id")
          .range(offset, offset + 999);
        if (error) throw new Error("No se pudo cargar la votación del comité.");
        todas.push(...((data ?? []) as EvaluacionResumen[]));
        if (!data || data.length < 1000) return todas;
      }
    };
    const leerContextos = async (): Promise<ContextoVotacion[]> => {
      if (contextos?.length === lote.length) return contextos;
      const leerCoautores = async () => {
        const todos: { protocolo_id: string; email: string | null }[] = [];
        for (let offset = 0; ; offset += 1000) {
          const { data, error } = await admin
            .from("protocolo_co_investigadores")
            .select("id, protocolo_id, email")
            .in("protocolo_id", lote)
            .order("id")
            .range(offset, offset + 999);
          if (error)
            throw new Error("No se pudieron verificar los co-investigadores.");
          todos.push(...(data ?? []));
          if (!data || data.length < 1000) return todos;
        }
      };
      const [{ data: prots, error: errorProts }, cois] = await Promise.all([
        admin
          .from("protocolos")
          .select("id, investigador_principal_id, ronda_actual, estado")
          .in("id", lote),
        leerCoautores(),
      ]);
      if (errorProts)
        throw new Error("No se pudo cargar el contexto de votación.");
      const ipIds = [
        ...new Set((prots ?? []).map((p) => p.investigador_principal_id)),
      ];
      const { data: ips, error } = ipIds.length
        ? await admin.from("usuarios").select("id, email").in("id", ipIds)
        : { data: [], error: null };
      if (error)
        throw new Error("No se pudieron verificar los investigadores.");
      const ipEmail = new Map(
        (ips ?? []).map((u) => [u.id, u.email as string]),
      );
      const coEmails = new Map<string, string[]>();
      for (const c of cois ?? [])
        if (c.email)
          coEmails.set(c.protocolo_id, [
            ...(coEmails.get(c.protocolo_id) ?? []),
            c.email,
          ]);
      return (prots ?? []).map((p) => ({
        id: p.id,
        ronda_actual: p.ronda_actual ?? 1,
        estado: p.estado,
        emailsConflicto: [
          ipEmail.get(p.investigador_principal_id),
          ...(coEmails.get(p.id) ?? []),
        ].filter((v): v is string => !!v),
      }));
    };
    const [evaluaciones, contextosLeidos] = await Promise.all([
      leerEvaluaciones(),
      leerContextos(),
    ]);
    contextos = contextosLeidos;
    const porProtocolo = new Map<string, EvaluacionResumen[]>();
    for (const e of evaluaciones) {
      const lista = porProtocolo.get(e.protocolo_id) ?? [];
      lista.push(e);
      porProtocolo.set(e.protocolo_id, lista);
    }
    for (const contexto of contextos) {
      const propias = porProtocolo.get(contexto.id) ?? [];
      rondasMostradas?.set(contexto.id, rondaMostrada(contexto, propias));
      resultado.set(contexto.id, construirResumenVotos(contexto, miembros, propias));
    }
  }
  return resultado;
}

export async function resumenVotacionProtocolo(
  protocoloId: string,
  miembrosPre?: MiembroComite[],
  contextoPre?: ContextoVotacion,
  rondasMostradas?: Map<string, number>,
): Promise<VotoMiembro[]> {
  return (
    (
      await resumenVotacionProtocolos(
        [protocoloId],
        miembrosPre,
        contextoPre ? [contextoPre] : undefined,
        rondasMostradas,
      )
    ).get(protocoloId) ?? []
  );
}

export type ProtocoloVotacionPublico = {
  id: string;
  clave: string | null;
  titulo: string;
  estado: string;
  submittedAt: string | null;
  votos: VotoMiembro[];
  /** "Re-evaluación · ronda 2" cuando los votos mostrados son de esa ronda. */
  rotuloRonda: string | null;
  /** Los votos mostrados son de una verificación de observaciones menores. */
  verificacionLigera: boolean;
};

// Estados en los que ya hay (o hubo) votación del comité que mostrar.
const ESTADOS_CON_VOTACION = [
  "en_revision_comite",
  "listo_dictamen",
  "observaciones",
  "aprobado",
  "aprobado_con_observaciones",
  "rechazado",
] as const;

/** Votación de todos los protocolos sometidos a revisión (vista pública). */
export async function listarVotacionPublica(): Promise<
  ProtocoloVotacionPublico[]
> {
  const admin = createAdminClient();
  const { data: prots } = await admin
    .from("protocolos")
    .select("id, clave, titulo, estado, submitted_at, ronda_actual")
    .in("estado", ESTADOS_CON_VOTACION as unknown as string[])
    .order("submitted_at", { ascending: false, nullsFirst: false });

  if (!prots || prots.length === 0) return [];

  const miembros = await listarMiembrosElegiblesComite();
  const rondasMostradas = new Map<string, number>();
  const votos = await resumenVotacionProtocolos(
    prots.map((p) => p.id),
    miembros,
    undefined,
    rondasMostradas,
  );
  // Votos de una ronda posterior a la primera: su modalidad sale del acta que
  // la originó. (Si se heredan los votos de la ronda 1 no hay nada que rotular.)
  const enRondaPosterior = prots.filter(
    (p) => (p.ronda_actual ?? 1) > 1 && rondasMostradas.get(p.id) === p.ronda_actual,
  );
  const resolucionPrevia = new Map<string, string>();
  if (enRondaPosterior.length > 0) {
    const { data: actas } = await admin
      .from("actas")
      .select("protocolo_id, ronda, resolucion")
      .in(
        "protocolo_id",
        enRondaPosterior.map((p) => p.id),
      );
    for (const p of enRondaPosterior) {
      const previa = (actas ?? []).find(
        (a) => a.protocolo_id === p.id && a.ronda === (p.ronda_actual ?? 1) - 1,
      );
      if (previa?.resolucion) resolucionPrevia.set(p.id, previa.resolucion as string);
    }
  }
  return prots.map((p) => {
    const ronda = p.ronda_actual ?? 1;
    const enVotacion = enRondaPosterior.some((x) => x.id === p.id);
    const tipo = enVotacion
      ? derivarTipoRonda(ronda, resolucionPrevia.get(p.id) ?? null)
      : "inicial";
    return {
      id: p.id,
      clave: p.clave,
      titulo: p.titulo,
      estado: p.estado,
      submittedAt: p.submitted_at,
      votos: votos.get(p.id) ?? [],
      rotuloRonda: etiquetaRonda(tipo, ronda),
      verificacionLigera: tipo === "verificacion_menores",
    };
  });
}
