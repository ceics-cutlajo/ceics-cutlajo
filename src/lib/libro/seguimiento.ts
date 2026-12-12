import { idEvento } from "./id-evento";
import type { createAdminClient } from "@/lib/supabase/admin";
import { NUMERO_CAPITULO_PRUEBA, type Dictamen } from "./constantes";
import { EVENTO_ACEPTACION } from "./invitacion";
import type { FilaTablero } from "./queries";

export const EVENTO_MENORES = "correcciones_menores_validadas";

type Evento = {
  id: string;
  tipo: string;
  actor_email: string;
  capitulo_id: string | null;
  created_at: string;
};

/** Lectura exclusiva de coordinación. No se consultan enlaces ni datos de acceso. */
export async function leerSeguimiento(admin: ReturnType<typeof createAdminClient>) {
  const { data, error } = await admin
    .from("libro_eventos")
    .select("id, tipo, actor_email, capitulo_id, created_at")
    .in("tipo", [EVENTO_ACEPTACION, EVENTO_MENORES]);
  if (error) throw new Error("No se pudo consultar el seguimiento de la revisión.");
  const aceptaciones = new Map<string, string>();
  const cierres = new Map<string, Evento>();
  for (const evento of (data ?? []) as Evento[]) {
    if (evento.tipo === EVENTO_ACEPTACION) {
      const anterior = aceptaciones.get(evento.actor_email);
      if (!anterior || anterior < evento.created_at) {
        aceptaciones.set(evento.actor_email, evento.created_at);
      }
    } else {
      cierres.set(evento.id, evento);
    }
  }
  return { aceptaciones, cierres };
}

type Voto = {
  email: string;
  estado: string;
  versionId: string | null;
  dictamen: Dictamen | null;
  acta: { id: string } | null;
};

export type CierreMenores = ReturnType<typeof evaluarMenores>;

/** Nunca se cambia la decisión firmada. El visto bueno solo vale para los
 * mismos dictámenes vigentes y el mismo archivo corregido que vio coordinación. */
export function evaluarMenores(
  capituloId: string,
  versiones: { id: string; version: number; capitulo_id: string }[],
  revisores: Voto[],
  cierres: Map<string, Evento>,
) {
  if (new Set(revisores.map((r) => r.email)).size < 2) return null;
  const revisada = revisores[0].versionId;
  if (!revisada || !revisores.some((r) => r.dictamen === "aprobado_obs_menores")) return null;
  if (
    !revisores.every(
      (r) =>
        r.estado === "emitida" &&
        r.versionId === revisada &&
        r.acta &&
        (r.dictamen === "aprobado" || r.dictamen === "aprobado_obs_menores"),
    )
  )
    return null;
  const propias = versiones
    .filter((v) => v.capitulo_id === capituloId)
    .sort((a, b) => b.version - a.version);
  const original = propias.find((v) => v.id === revisada);
  if (!original) return null;
  const ultima = propias[0];
  const actas = revisores.map((r) => r.acta!.id).sort();
  if (new Set(actas).size !== revisores.length) return null;
  const detalle = { version_revisada: revisada, version_corregida: ultima.id, actas };
  const id = idEvento(EVENTO_MENORES, capituloId, detalle);
  const evento = cierres.get(id);
  return {
    id,
    detalle,
    revisada: original.version,
    corregida: ultima.version > original.version ? ultima.version : null,
    aprobado:
      evento?.capitulo_id === capituloId
        ? { fecha: evento.created_at, correo: evento.actor_email }
        : null,
  };
}

/** Relación interna para la constancia individual. No otorga acceso a otros expedientes. */
export function revisionesParaConstancias(filas: FilaTablero[]) {
  const personas = new Map<
    string,
    {
      nombre: string;
      total: number;
      emitidas: { numero: number; titulo: string; folio: string; fecha: string }[];
    }
  >();
  for (const { capitulo, revisores } of filas) {
    if (capitulo.numero === NUMERO_CAPITULO_PRUEBA) continue;
    for (const r of revisores) {
      const persona = personas.get(r.email) ?? {
        nombre: r.nombre ?? r.email,
        total: 0,
        emitidas: [],
      };
      persona.total++;
      if (r.estado === "emitida" && r.acta && r.emitidaAt) {
        persona.emitidas.push({
          numero: capitulo.numero,
          titulo: capitulo.titulo,
          folio: r.acta.folio,
          fecha: r.emitidaAt,
        });
      }
      personas.set(r.email, persona);
    }
  }
  return Array.from(personas, ([email, p]) => ({ email, ...p }))
    .filter((p) => p.emitidas.length > 0)
    .sort((a, b) => a.nombre.localeCompare(b.nombre, "es"));
}
