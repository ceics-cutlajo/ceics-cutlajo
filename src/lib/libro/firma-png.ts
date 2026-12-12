/**
 * Validación de la imagen de la firma (PNG) antes de guardarla y antes de
 * incrustarla en un acta.
 *
 * Lo que llega del navegador ya debería ser un PNG pequeño (ver
 * `firma-imagen.ts`), pero aquí no se confía en eso. Además, la librería que
 * incrusta imágenes en el PDF NO tolera un PNG dañado: se queda procesándolo
 * sin terminar. Por eso la estructura se revisa primero aquí, bloque por
 * bloque y descomprimiendo con zlib (que sí falla limpio), y solo un PNG
 * íntegro llega al generador.
 */
import zlib from "node:zlib";
import {
  FIRMA_ALTO_MAX,
  FIRMA_ANCHO_MAX,
  LIMITE_FIRMA_BYTES,
} from "./constantes";

const CABECERA_PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

export type ResultadoFirma =
  | { ok: true; ancho: number; alto: number }
  | { ok: false; error: string };

const NO_ES_PNG = "La imagen de la firma no es un PNG válido. Vuelve a subir la foto.";

/**
 * Revisa que `bytes` sea un PNG íntegro de 8 bits (RGB o RGBA, sin
 * entrelazado), con dimensiones utilizables para una firma.
 */
export function revisarFirmaPng(bytes: Uint8Array): ResultadoFirma {
  if (bytes.length === 0) {
    return { ok: false, error: "No llegó ninguna imagen." };
  }
  if (bytes.length > LIMITE_FIRMA_BYTES) {
    return {
      ok: false,
      error:
        "La imagen de la firma pesa demasiado. Vuelve a tomar la foto más de cerca.",
    };
  }
  if (bytes.length < 57 || !CABECERA_PNG.every((b, i) => bytes[i] === b)) {
    return { ok: false, error: NO_ES_PNG };
  }

  const buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let pos = 8;
  let ancho = 0;
  let alto = 0;
  let canales = 0;
  let vioIhdr = false;
  let vioIend = false;
  const idat: Buffer[] = [];
  for (let bloques = 0; pos < buf.length; bloques++) {
    if (bloques > 64 || pos + 12 > buf.length) {
      return { ok: false, error: NO_ES_PNG };
    }
    const largo = buf.readUInt32BE(pos);
    const fin = pos + 12 + largo;
    if (largo > buf.length || fin > buf.length) {
      return { ok: false, error: NO_ES_PNG };
    }
    const tipo = buf.toString("latin1", pos + 4, pos + 8);
    const datos = buf.subarray(pos + 8, pos + 8 + largo);
    if (zlib.crc32(buf.subarray(pos + 4, pos + 8 + largo)) !== buf.readUInt32BE(fin - 4)) {
      return { ok: false, error: NO_ES_PNG };
    }
    if (bloques === 0) {
      if (tipo !== "IHDR" || largo !== 13) {
        return { ok: false, error: NO_ES_PNG };
      }
      ancho = datos.readUInt32BE(0);
      alto = datos.readUInt32BE(4);
      const bits = datos[8];
      const color = datos[9];
      const entrelazado = datos[12];
      canales = color === 6 ? 4 : color === 2 ? 3 : 0;
      if (bits !== 8 || canales === 0 || entrelazado !== 0) {
        return { ok: false, error: NO_ES_PNG };
      }
      vioIhdr = true;
    } else if (tipo === "IDAT") {
      idat.push(datos);
    } else if (tipo === "IEND") {
      vioIend = true;
      pos = fin;
      break;
    }
    pos = fin;
  }
  if (!vioIhdr || !vioIend || idat.length === 0 || pos !== buf.length) {
    return { ok: false, error: NO_ES_PNG };
  }
  if (
    ancho < 40 ||
    alto < 20 ||
    ancho > FIRMA_ANCHO_MAX ||
    alto > FIRMA_ALTO_MAX
  ) {
    return {
      ok: false,
      error:
        "La imagen de la firma no tiene un tamaño utilizable. Vuelve a subir la foto.",
    };
  }

  // Los píxeles deben descomprimirse completos y medir exactamente lo que
  // anuncia la cabecera: cada renglón, un byte de filtro más sus píxeles.
  const renglon = ancho * canales + 1;
  const esperado = renglon * alto;
  let crudo: Buffer;
  try {
    crudo = zlib.inflateSync(Buffer.concat(idat), {
      maxOutputLength: esperado + 1,
    });
  } catch {
    return { ok: false, error: NO_ES_PNG };
  }
  if (crudo.length !== esperado) {
    return { ok: false, error: NO_ES_PNG };
  }
  for (let y = 0; y < alto; y++) {
    if (crudo[y * renglon] > 4) return { ok: false, error: NO_ES_PNG };
  }
  return { ok: true, ancho, alto };
}

/** Igual que `revisarFirmaPng`, pero lanza con el motivo. */
export function exigirFirmaPng(bytes: Uint8Array): void {
  const r = revisarFirmaPng(bytes);
  if (!r.ok) throw new Error(r.error);
}
