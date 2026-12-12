/**
 * ¿Esta sesión basta para entrar a la sección? Módulo puro.
 *
 * En la plataforma cualquiera puede iniciar un registro con un correo ajeno y
 * ponerle contraseña, y la contraseña de una cuenta puede cambiarse desde
 * cualquier sesión suya. Por eso esta sección no se fía de las sesiones de la
 * plataforma ni tiene entrada con contraseña. Solo acepta la sesión que ELLA
 * MISMA abrió al canjear un enlace que ella misma envió al buzón de la
 * persona; al abrirla, la anota en la cuenta por su identificador.
 *
 * Todo queda atado al correo: lo anotado vale mientras la cuenta conserve el
 * correo con el que se anotó. Si el correo de la cuenta cambia, se empieza de
 * cero (un enlace al buzón nuevo).
 *
 * Lo anotado vive en los datos de la cuenta que solo el servidor puede
 * escribir (`app_metadata`, clave `META_ACCESO`). Aquí solo se interpreta; la
 * validez de la credencial la comprueba antes el servicio de cuentas.
 */

/** Cuántas sesiones abiertas por enlace se recuerdan por cuenta. */
export const SESIONES_DE_ENLACE_MAX = 8;

/** Lo que interesa de la credencial de una sesión. */
export type Credencial = {
  /** Cuenta a la que pertenece. */
  cuentaId: string;
  /** Identificador de la sesión (`null` si la credencial no lo trae). */
  sesionId: string | null;
};

/** Lo anotado en la cuenta por esta sección. */
export type MarcaAcceso = {
  /** Correo de la cuenta cuando se anotó. */
  correo: string;
  /** Sesiones abiertas con un enlace de la sección (las más recientes). */
  sesiones: string[];
};

const normal = (correo: string) => correo.trim().toLowerCase();
const esTexto = (v: unknown): v is string => typeof v === "string" && v.length > 0;

/** Lee la credencial (sin validarla: eso lo hace el servicio de cuentas). */
export function leerCredencial(
  credencial: string | null | undefined,
): Credencial | null {
  if (typeof credencial !== "string") return null;
  const partes = credencial.split(".");
  if (partes.length !== 3) return null;
  let carga: unknown;
  try {
    carga = JSON.parse(Buffer.from(partes[1], "base64url").toString("utf8"));
  } catch {
    return null;
  }
  if (!carga || typeof carga !== "object") return null;
  const { sub, session_id } = carga as { sub?: unknown; session_id?: unknown };
  if (!esTexto(sub)) return null;
  return { cuentaId: sub, sesionId: esTexto(session_id) ? session_id : null };
}

/** Interpreta lo anotado en la cuenta; `null` si no hay nada utilizable. */
export function leerMarca(valor: unknown): MarcaAcceso | null {
  if (!valor || typeof valor !== "object" || Array.isArray(valor)) return null;
  const { correo, sesiones } = valor as { correo?: unknown; sesiones?: unknown };
  if (!esTexto(correo)) return null;
  return {
    correo: normal(correo),
    sesiones: Array.isArray(sesiones) ? (sesiones as unknown[]).filter(esTexto) : [],
  };
}

/** Lo anotado, solo si corresponde al correo que la cuenta tiene hoy. */
function marcaVigente(marca: MarcaAcceso | null, correo: string): MarcaAcceso | null {
  return marca && marca.correo === normal(correo) ? marca : null;
}

/**
 * ¿Esta sesión vale para entrar a la sección? Solo si es una de las que la
 * sección abrió con un enlace suyo, para el correo que la cuenta tiene hoy.
 * Con qué método diga la credencial que se abrió (contraseña, enlace de otro
 * trámite) no cuenta.
 */
export function sesionDeConfianza(
  credencial: Credencial | null,
  marca: MarcaAcceso | null,
  correo: string,
): boolean {
  const vigente = marcaVigente(marca, correo);
  if (!credencial?.sesionId || !vigente) return false;
  return vigente.sesiones.includes(credencial.sesionId);
}

/**
 * Lo que debe quedar anotado después de canjear un enlace de la sección. Si
 * la cuenta cambió de correo, lo anterior se descarta.
 */
export function marcaConSesion(
  marca: MarcaAcceso | null,
  correo: string,
  sesionId: string,
): MarcaAcceso {
  const previa = marcaVigente(marca, correo);
  const sesiones = [
    ...(previa?.sesiones ?? []).filter((s) => s !== sesionId),
    sesionId,
  ].slice(-SESIONES_DE_ENLACE_MAX);
  return { correo: normal(correo), sesiones };
}
