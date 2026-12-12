/**
 * Folio, huella de verificación y rutas de almacenamiento de las actas del
 * libro. Módulo puro salvo por `node:crypto`.
 */
import { createHash } from "node:crypto";

/** «RP-IC/2026/007» */
export function folioActaLibro(
  prefijo: string,
  anio: number,
  consecutivo: number,
): string {
  return `${prefijo}/${anio}/${String(consecutivo).padStart(3, "0")}`;
}

/** SHA-256 en hexadecimal. */
export function sha256Hex(datos: string | Uint8Array): string {
  return createHash("sha256").update(datos).digest("hex");
}

/**
 * Huella corta (16 hex) que identifica el acta en la página pública de
 * verificación. Depende del folio, del capítulo, de quién firma, de la fecha
 * y de TODO el contenido dictaminado: si algo de eso cambiara, sería otra.
 */
export function hashFolioLibro(o: {
  folio: string;
  capitulo_numero: number;
  codigo_udg: string;
  fecha_emision_iso: string;
  dictamen: string;
  observaciones: Array<{ ubicacion: string; texto: string }>;
  comentario_general: string;
  sha256_editorial?: string;
}): string {
  const contenido = sha256Hex(
    JSON.stringify([
      o.dictamen,
      o.observaciones.map((x) => [x.ubicacion, x.texto]),
      o.comentario_general,
      ...(o.sha256_editorial ? [o.sha256_editorial] : []),
    ]),
  );
  return sha256Hex(
    [
      o.folio,
      o.capitulo_numero,
      o.codigo_udg,
      o.fecha_emision_iso,
      contenido,
    ].join("|"),
  ).slice(0, 16);
}

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";

/** PDF de una versión de capítulo. `sufijo` evita choques entre intentos. */
export function pathCapitulo(
  capituloId: string,
  version: number,
  sufijo: string,
): string {
  return `capitulos/${capituloId}/v${version}-${sufijo}.pdf`;
}

/** ¿La ruta es un PDF de capítulo de ESE capítulo y ESA versión? */
export function esPathDeCapitulo(
  ruta: string,
  capituloId: string,
  version: number,
): boolean {
  return (
    new RegExp(`^capitulos/${UUID}/v\\d{1,4}-[a-z0-9]{6,20}\\.pdf$`).test(ruta) &&
    ruta.startsWith(`capitulos/${capituloId}/v${version}-`)
  );
}

export function pathFirma(usuarioId: string): string {
  return `firmas/${usuarioId}.png`;
}

/**
 * Dónde se guarda el PDF de un acta. Lleva parte de la huella (SHA-256) del
 * propio archivo: dos intentos de emisión nunca escriben uno sobre otro y la
 * huella que el acta guarda corresponde siempre al PDF de esa ruta.
 */
export function pathActaLibro(capituloId: string, folio: string, huella: string): string {
  const slug = folio.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  return `actas/${capituloId}/${slug}-${huella.slice(0, 12)}.pdf`;
}
