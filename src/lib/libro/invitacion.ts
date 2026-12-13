import { idEvento } from "./id-evento";
import type { createAdminClient } from "@/lib/supabase/admin";
import { correoAccesoLibroSchema, esCorreoLibro } from "./correos";

type Admin = ReturnType<typeof createAdminClient>;

export async function tieneAsignacion(admin: Admin, email: string): Promise<boolean> {
  const { data, error } = await admin
    .from("libro_asignaciones")
    .select("id")
    .eq("revisor_email", email)
    .eq("activa", true)
    .limit(1);
  return !error && !!data?.length;
}

/** Misma regla al pedir y canjear enlaces y al consultar una sesión abierta. */
export function rolLibro(email: string, equipo: boolean, asignado: boolean) {
  if (!correoAccesoLibroSchema.safeParse(email).success) return null;
  if (equipo) return "coordinacion";
  return asignado && esCorreoLibro(email) ? "revisor" : null;
}

export async function consultarAccesoLibro(
  admin: Admin,
  email: string,
) {
  const [equipo, asignado] = await Promise.all([
    admin.from("libro_equipo").select("email").eq("email", email).maybeSingle(),
    tieneAsignacion(admin, email),
  ]);
  return rolLibro(email, !equipo.error && !!equipo.data, asignado);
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
