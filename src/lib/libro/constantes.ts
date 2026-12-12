/**
 * Constantes del módulo de revisión por pares del libro (sección privada
 * `/libro_IC_DRCBE`). Módulo puro: sin dependencias.
 *
 * Ni el título de la obra ni correos o nombres de personas viven aquí (el
 * repositorio es público): eso está en la tabla `libro_config` y demás tablas
 * `libro_*`.
 */

/** Almacén privado del módulo (capítulos, firmas y actas). */
export const BUCKET_LIBRO = "libro";

/**
 * Número reservado para un capítulo de prueba: sirve para ensayar el flujo
 * completo y es el único que la coordinación puede eliminar con todo y sus
 * revisiones y actas (los demás conservan siempre sus actas).
 */
export const NUMERO_CAPITULO_PRUEBA = 999;

export const LIMITE_PDF_CAPITULO_BYTES = 50 * 1024 * 1024;
export const LIMITE_FIRMA_BYTES = 400 * 1024;
export const FIRMA_ANCHO_MAX = 1200;
export const FIRMA_ALTO_MAX = 500;

/** Vigencia de los enlaces firmados de lectura (segundos). */
export const VIGENCIA_LECTURA_CAPITULO_S = 600;
export const VIGENCIA_DESCARGA_ACTA_S = 120;

export const DICTAMENES = [
  "aprobado",
  "aprobado_obs_menores",
  "aprobado_obs_mayores",
  "no_publicable",
] as const;
export type Dictamen = (typeof DICTAMENES)[number];

/** Como lo lee el revisor al elegir. */
export const DICTAMEN_OPCION: Record<Dictamen, string> = {
  no_publicable: "No publicable",
  aprobado: "Aprobado tal como está",
  aprobado_obs_menores: "Aprobado con observaciones menores",
  aprobado_obs_mayores: "Aprobado con observaciones mayores",
};

/** Como se imprime en el recuadro del acta. */
export const DICTAMEN_ACTA: Record<Dictamen, string> = {
  no_publicable: "CAPÍTULO NO PUBLICABLE",
  aprobado: "CAPÍTULO APROBADO SIN OBSERVACIONES",
  aprobado_obs_menores: "CAPÍTULO APROBADO CON OBSERVACIONES MENORES",
  aprobado_obs_mayores: "CAPÍTULO APROBADO CON OBSERVACIONES MAYORES",
};

/** Etiqueta corta para tableros. */
export const DICTAMEN_CORTO: Record<Dictamen, string> = {
  no_publicable: "No publicable",
  aprobado: "Aprobado",
  aprobado_obs_menores: "Obs. menores",
  aprobado_obs_mayores: "Obs. mayores",
};

export function esDictamen(v: unknown): v is Dictamen {
  return typeof v === "string" && (DICTAMENES as readonly string[]).includes(v);
}

export const OBSERVACION_MIN = 10;
export const OBSERVACION_MAX = 4000;
export const UBICACION_MAX = 120;
export const COMENTARIO_GENERAL_MAX = 4000;
export const OBSERVACIONES_MAX = 60;

export const GRADOS = ["Dr.", "Dra.", "Mtro.", "Mtra.", "Esp.", "Lic."] as const;

/** Topes del correo de acceso (protegen el envío de correos del comité). */
export const CORREO_ACCESO_PAUSA_S = 60;
export const CORREO_ACCESO_MAX_POR_PERSONA_DIA = 5;

/**
 * Clave, dentro de los datos de la cuenta que solo el servidor puede
 * escribir, donde esta sección anota con qué correo y en qué sesiones
 * abiertas por un enlace suyo se puede entrar (ver `confianza.ts`).
 */
export const META_ACCESO = "libro_acceso";

export const ESTADOS_CAPITULO = [
  "en_revision",
  "en_correccion",
  "en_verificacion",
  "aprobado",
] as const;
export type EstadoCapitulo = (typeof ESTADOS_CAPITULO)[number];

export const ESTADO_CAPITULO_ETIQUETA: Record<EstadoCapitulo, string> = {
  en_revision: "En revisión",
  en_correccion: "En corrección",
  en_verificacion: "En verificación",
  aprobado: "Aprobado",
};
