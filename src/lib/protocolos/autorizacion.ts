/**
 * Comprobaciones de propiedad del protocolo, compartidas por las acciones de
 * servidor del investigador (`lib/protocolos/actions.ts` y
 * `lib/reevaluacion/actions.ts`).
 *
 * No es un archivo de acciones ("use server"): solo lo importan módulos de
 * servidor, así que nada de aquí queda expuesto como punto de entrada.
 *
 * Convención de seguridad (ADR-011): el usuario se toma de la sesión y la
 * propiedad se verifica comparando `protocolo.investigador_principal_id` con
 * `usuarios.id` (NO con auth.uid()); las consultas usan el cliente de servicio.
 */
import { createAdminClient } from "@/lib/supabase/admin";
import { obtenerUsuarioActual } from "@/lib/auth/usuario-actual";

export const ESTADOS_EDITABLES = [
  "borrador",
  "observaciones",
  // El IP también puede actualizar documentos mientras atiende observaciones
  // menores, antes de enviar sus correcciones.
  "aprobado_con_observaciones",
] as const;

/** `usuarios.id` de quien tiene la sesión abierta (null si no tiene perfil). */
export async function obtenerUsuarioId(): Promise<string | null> {
  const usuario = await obtenerUsuarioActual();
  const admin = createAdminClient();
  const { data } = await admin
    .from("usuarios")
    .select("id")
    .eq("email", usuario.email)
    .single();
  return data?.id ?? null;
}

export type PropiedadEditable =
  | { ok: true; usuarioId: string; estado: string; rondaActual: number }
  | { ok: false; error: string };

/**
 * El protocolo es de quien tiene la sesión y está en un estado que admite
 * cambios del investigador (borrador o atendiendo observaciones).
 */
export async function verificarPropiedadEditable(
  protocoloId: string,
): Promise<PropiedadEditable> {
  const usuarioId = await obtenerUsuarioId();
  if (!usuarioId) return { ok: false, error: "No se encontró tu perfil de usuario." };

  const admin = createAdminClient();
  const { data: prot } = await admin
    .from("protocolos")
    .select("investigador_principal_id, estado, ronda_actual")
    .eq("id", protocoloId)
    .single();
  if (!prot) return { ok: false, error: "Protocolo no encontrado." };
  if (prot.investigador_principal_id !== usuarioId)
    return { ok: false, error: "No tienes permiso para modificar este protocolo." };
  if (!(ESTADOS_EDITABLES as readonly string[]).includes(prot.estado))
    return {
      ok: false,
      error: "Solo puedes editar protocolos en estado borrador o con observaciones.",
    };
  return {
    ok: true,
    usuarioId,
    estado: prot.estado,
    rondaActual: (prot.ronda_actual as number | null) ?? 1,
  };
}
