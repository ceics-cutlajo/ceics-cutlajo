/**
 * Trato directo con el servicio de cuentas, siempre a partir de una cuenta
 * que YA se identificó en el servidor.
 *
 * NO es un archivo de acciones de servidor (no lleva "use server"): solo lo
 * usan las acciones del propio módulo.
 */
import { randomBytes } from "node:crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import { META_ACCESO } from "./constantes";
import type { MarcaAcceso } from "./confianza";

/**
 * Escribe en la cuenta lo que la sección anota sobre su acceso. Se envía junto
 * con lo que la cuenta ya tenía, por si el servicio sustituye en lugar de
 * combinar.
 */
export async function anotarAcceso(
  cuentaId: string,
  appMetadata: Record<string, unknown>,
  marca: MarcaAcceso,
): Promise<boolean> {
  const { error } = await createAdminClient().auth.admin.updateUserById(cuentaId, {
    app_metadata: { ...appMetadata, [META_ACCESO]: marca },
  });
  if (error) console.error("[libro/cuenta] anotar acceso:", error.message);
  return !error;
}

/**
 * Le pone a una cuenta una contraseña al azar que nadie conoce.
 *
 * Es para cuentas que AÚN NO confirman su correo: pudo crearlas cualquiera en
 * el registro de la plataforma, con la contraseña que quiso. Canjear el
 * enlace de la sección confirma el correo, y esa contraseña empezaría a
 * servir en toda la plataforma. Anulándola antes, lo único que abre la cuenta
 * es el buzón de su dueño.
 *
 * La cuenta se vuelve a leer justo antes: si entretanto su dueño confirmó el
 * correo por otra vía, la contraseña ya es suya y no se toca.
 *
 * Ojo: el servicio invalida los enlaces pendientes de la cuenta al cambiarle
 * la contraseña; si el resultado es "anulada", el enlace de acceso debe
 * generarse DESPUÉS de llamar aquí.
 */
export async function anularContrasenaPrevia(
  cuentaId: string,
): Promise<"anulada" | "ya_confirmada" | "error"> {
  const admin = createAdminClient();
  const { data, error: errorLeer } = await admin.auth.admin.getUserById(cuentaId);
  if (errorLeer || !data?.user) {
    console.error(
      "[libro/cuenta] leer la cuenta antes de anular su contraseña:",
      errorLeer?.message ?? "sin datos",
    );
    return "error";
  }
  if (data.user.email_confirmed_at) return "ya_confirmada";

  const { error } = await admin.auth.admin.updateUserById(cuentaId, {
    // Sufijo fijo: cumple cualquier regla de composición que tenga el servicio.
    password: `${randomBytes(32).toString("base64url")}aA1!`,
  });
  if (error) {
    console.error("[libro/cuenta] anular contraseña previa:", error.message);
    return "error";
  }
  return "anulada";
}
