/**
 * Direcciones de la sección del libro. Módulo puro (lo usa el control de
 * acceso de cada petición): sin dependencias.
 */

/** Forma canónica de la dirección; se acepta en cualquier combinación de mayúsculas. */
export const RUTA_LIBRO = "/libro_IC_DRCBE";

const PREFIJO_MINUSCULAS = RUTA_LIBRO.toLowerCase();

/** Subrutas que se pueden abrir sin sesión. */
const PUBLICAS = ["/ingresar", "/confirmar", "/v"];

export type RutaLibro = {
  /** La misma dirección con el prefijo en su forma canónica. */
  canonica: string;
  /** ¿Se puede abrir sin haber iniciado sesión? */
  publica: boolean;
};

/**
 * Si `pathname` pertenece a la sección del libro, dice cuál es su forma
 * canónica y si es pública. Para cualquier otra dirección devuelve `null`
 * (las rutas del comité no pasan por aquí).
 */
export function resolverRutaLibro(pathname: string): RutaLibro | null {
  const enMinusculas = pathname.toLowerCase();
  if (
    enMinusculas !== PREFIJO_MINUSCULAS &&
    !enMinusculas.startsWith(PREFIJO_MINUSCULAS + "/")
  ) {
    return null;
  }
  const resto = pathname.slice(RUTA_LIBRO.length);
  const publica = PUBLICAS.some(
    (p) => resto === p || resto.startsWith(p + "/"),
  );
  return { canonica: RUTA_LIBRO + resto, publica };
}

/**
 * Destino al que se puede enviar a alguien después de entrar: solo direcciones
 * internas de la sección del libro. Cualquier otra cosa (otro sitio, la zona
 * del comité, un valor manipulado) se sustituye por la portada de la sección.
 */
export function destinoSeguroLibro(valor: unknown): string {
  if (typeof valor !== "string") return RUTA_LIBRO;
  if (!valor.startsWith(RUTA_LIBRO)) return RUTA_LIBRO;
  const resto = valor.slice(RUTA_LIBRO.length);
  if (resto !== "" && !resto.startsWith("/") && !resto.startsWith("?")) {
    return RUTA_LIBRO;
  }
  // Sin barras invertidas, dobles barras ni caracteres de control; tampoco
  // «..» (ni escrito con %), que sacaría de la sección al resolverse.
  if (/[\\\s]|\/\/|\.\.|%2e|%2f|%5c/i.test(resto)) return RUTA_LIBRO;
  const r = resolverRutaLibro(valor.split("?")[0]);
  if (!r || r.publica) return RUTA_LIBRO;
  return valor;
}
