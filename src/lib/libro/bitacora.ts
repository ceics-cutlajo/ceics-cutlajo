/**
 * Bitácora del libro (`libro_eventos`) y ayudas comunes de las acciones.
 * No es un archivo de acciones de servidor.
 */
import { createAdminClient } from "@/lib/supabase/admin";

/** Anota un hecho. Nunca interrumpe la acción que lo llama. */
export async function registrarEvento(o: {
  tipo: string;
  actorEmail: string | null;
  capituloId?: string | null;
  detalle?: Record<string, unknown>;
}): Promise<void> {
  try {
    const admin = createAdminClient();
    const { error } = await admin.from("libro_eventos").insert({
      tipo: o.tipo,
      actor_email: o.actorEmail,
      capitulo_id: o.capituloId ?? null,
      detalle: o.detalle ?? null,
    });
    if (error) console.error("[libro/bitacora]", o.tipo, error.message);
  } catch (e) {
    console.error("[libro/bitacora]", o.tipo, e);
  }
}

/** Dirección pública del sitio, sin diagonal final. */
export function urlBase(): string {
  return (process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000").replace(
    /\/+$/,
    "",
  );
}

export const SESION_TERMINADA =
  "Tu sesión terminó. Vuelve a entrar para continuar.";
export const SOLO_COORDINACION =
  "Esta acción es solo para la coordinación del libro.";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function esUuid(v: unknown): v is string {
  return typeof v === "string" && UUID_RE.test(v);
}
