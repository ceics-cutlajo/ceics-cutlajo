import { createAdminClient } from "@/lib/supabase/admin";
import { esUuid } from "./bitacora";
import { idEvento } from "./id-evento";

export const EMISION_CONSTANCIA = "constancia_emitida";

// La clave primaria de libro_eventos admite una sola emisión por acta.
// El identificador público no revela el folio digital de la evaluación.
export const codigoConstancia = (actaId: string) => idEvento(EMISION_CONSTANCIA, actaId);

export function emisionHabilitada() {
  return /^[a-f0-9]{64}$/.test(process.env.LIBRO_CONSTANCIA_SHA256 ?? "");
}

export type RegistroConstancia = {
  acta_id: string;
  numero: number;
  folio: string;
  fecha: string;
  sha256: string;
  storage_path: string;
};

/** Solo para actas vigentes de expedientes que la sesión ya puede consultar. */
export async function constanciasEmitidas(ids: string[]) {
  const emitidas = new Set<string>();
  if (!ids.length) return emitidas;
  const { data, error } = await createAdminClient()
    .from("libro_eventos")
    .select("id")
    .eq("tipo", EMISION_CONSTANCIA)
    .in("id", ids.map(codigoConstancia));
  if (error) {
    // Una incidencia en la lista no debe impedir el acceso al dictamen.
    console.error("[libro/constancias] No se pudo consultar la lista.", error.code);
    return emitidas;
  }
  const codigos = new Set((data ?? []).map((e: { id: string }) => e.id));
  for (const id of ids) if (codigos.has(codigoConstancia(id))) emitidas.add(id);
  return emitidas;
}

/** Exclusivo del servidor. El PDF y su ruta permanecen en el expediente privado. */
export async function registroConstancia(codigo: string) {
  if (!esUuid(codigo)) return null;
  const { data, error } = await createAdminClient()
    .from("libro_eventos")
    .select("detalle, capitulo_id")
    .eq("tipo", EMISION_CONSTANCIA)
    .eq("id", codigo)
    .maybeSingle();
  if (error) throw new Error("No se pudo consultar el registro de constancias.");
  const d = data?.detalle as RegistroConstancia | undefined;
  if (
    !d ||
    !esUuid(d.acta_id) ||
    codigoConstancia(d.acta_id) !== codigo ||
    !esUuid(data?.capitulo_id) ||
    !Number.isInteger(d.numero) ||
    !/^CRP-\d{4}-\d{3,}$/.test(d.folio) ||
    !/^\d{4}-\d{2}-\d{2}$/.test(d.fecha) ||
    !/^[a-f0-9]{64}$/.test(d.sha256) ||
    typeof d.storage_path !== "string" ||
    !d.storage_path.startsWith("actas/" + data.capitulo_id + "/crp-") ||
    !d.storage_path.endsWith("-" + d.sha256.slice(0, 12) + ".pdf")
  )
    return null;
  return { ...d, capituloId: data.capitulo_id as string };
}

/** Consulta pública mínima. La vigencia se vuelve a leer en cada escaneo. */
export async function verificarConstancia(codigo: string) {
  const d = await registroConstancia(codigo);
  if (!d) return null;
  const { data, error } = await createAdminClient()
    .from("libro_actas")
    .select("estado")
    .eq("tipo", "revision")
    .eq("id", d.acta_id)
    .eq("capitulo_id", d.capituloId)
    .maybeSingle();
  if (error) throw new Error("No se pudo consultar la vigencia.");
  if (!data || !["vigente", "anulada"].includes(data.estado)) return null;
  return {
    estado: data.estado as "vigente" | "anulada",
    folio: d.folio,
    numero: d.numero,
    fecha: d.fecha,
    sha256: d.sha256,
  };
}
