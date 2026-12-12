import { idEvento } from "./id-evento";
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

export const EVENTO_ACEPTACION = "invitacion_aceptada";
export const DECLARACION_INVITACION =
  "Acepto participar en la revisión externa por pares de esta obra. Evaluaré los capítulos que me asignen de forma independiente y respetaré la confidencialidad de su contenido.";

// Una sola aceptación por cuenta y correo para esta obra. La clave primaria
// impide duplicar el registro incluso con dos sesiones simultáneas.
function idAceptacion(email: string, cuenta: string) {
  return idEvento(EVENTO_ACEPTACION, 1, cuenta, email);
}

export async function estadoInvitacion(admin: Admin, email: string, cuenta: string) {
  const [asignada, aceptada] = await Promise.all([
    admin
      .from("libro_asignaciones")
      .select("id")
      .eq("revisor_email", email)
      .eq("activa", true)
      .limit(1),
    admin
      .from("libro_eventos")
      .select("id")
      .eq("tipo", EVENTO_ACEPTACION)
      .eq("actor_email", email)
      .eq("id", idAceptacion(email, cuenta))
      .maybeSingle(),
  ]);
  if (asignada.error || aceptada.error) return "error";
  if (!asignada.data?.length) return "sin_asignacion";
  return aceptada.data ? "aceptada" : "pendiente";
}

/** Solo después de validar la identidad y recibir la confirmación expresa. */
export async function aceptarInvitacion(admin: Admin, email: string, cuenta: string) {
  const estado = await estadoInvitacion(admin, email, cuenta);
  if (estado !== "pendiente") return estado === "aceptada";
  const { error } = await admin.from("libro_eventos").insert({
    id: idAceptacion(email, cuenta),
    tipo: EVENTO_ACEPTACION,
    actor_email: email,
    detalle: { version: 1, declaracion: DECLARACION_INVITACION },
  });
  return (
    !error ||
    (error.code === "23505" && (await estadoInvitacion(admin, email, cuenta)) === "aceptada")
  );
}
