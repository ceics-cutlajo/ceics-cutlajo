import type { createAdminClient } from "@/lib/supabase/admin";
import { esCentroAdicional, esCorreoLibro } from "./correos";

type Admin = ReturnType<typeof createAdminClient>;

/** Los centros adicionales siempre requieren una asignación activa o alta en el equipo.
 * Se comprueba al pedir un enlace, al canjearlo y al volver con una sesión abierta. */
export async function tieneAsignacion(admin: Admin, email: string): Promise<boolean> {
  const { data, error } = await admin
    .from("libro_asignaciones")
    .select("id")
    .eq("revisor_email", email)
    .eq("activa", true)
    .limit(1);
  return !error && !!data?.length;
}

export async function admiteAccesoLibro(
  admin: Admin,
  email: string,
  registroAbierto: boolean,
): Promise<boolean> {
  if (!esCorreoLibro(email)) return false;
  const centro = esCentroAdicional(email);
  if (!centro && registroAbierto) return true;
  const [equipo, asignado, perfil] = await Promise.all([
    admin.from("libro_equipo").select("email").eq("email", email).maybeSingle(),
    tieneAsignacion(admin, email),
    centro ? null : admin.from("libro_perfiles").select("email").eq("email", email).maybeSingle(),
  ]);
  return !!equipo.data || asignado || !!perfil?.data;
}
