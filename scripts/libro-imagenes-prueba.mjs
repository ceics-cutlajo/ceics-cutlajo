/**
 * Imágenes FICTICIAS para probar el módulo del libro sin archivos reales:
 * un codificador PNG mínimo y una «foto» sintética de una firma sobre papel
 * (con sombra y ruido, como la que tomaría un celular). No es la firma de
 * nadie: es un garabato generado por fórmula.
 */
import zlib from "node:zlib";

/** RGBA (8 bits por canal) → archivo PNG. */
export function codificarPng(rgba, ancho, alto) {
  const bloque = (tipo, datos) => {
    const cabeza = Buffer.alloc(8);
    cabeza.writeUInt32BE(datos.length, 0);
    cabeza.write(tipo, 4, "latin1");
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(zlib.crc32(Buffer.concat([cabeza.subarray(4), datos])), 0);
    return Buffer.concat([cabeza, datos, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(ancho, 0);
  ihdr.writeUInt32BE(alto, 4);
  ihdr[8] = 8; // bits por canal
  ihdr[9] = 6; // RGBA
  const crudo = Buffer.alloc((ancho * 4 + 1) * alto);
  for (let y = 0; y < alto; y++) {
    const inicio = y * (ancho * 4 + 1);
    crudo[inicio] = 0; // sin filtro
    Buffer.from(rgba.buffer, rgba.byteOffset + y * ancho * 4, ancho * 4).copy(
      crudo,
      inicio + 1,
    );
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    bloque("IHDR", ihdr),
    bloque("IDAT", zlib.deflateSync(crudo, { level: 9 })),
    bloque("IEND", Buffer.alloc(0)),
  ]);
}

/** Generador de números repetible (las pruebas no dependen del azar). */
function azar(semilla) {
  let s = semilla >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/**
 * «Foto» de una hoja con un garabato en tinta azul: papel no del todo blanco,
 * más oscuro hacia un lado (sombra) y con ruido. `opciones.sinTrazo` devuelve
 * solo la hoja.
 */
export function fotoDeFirmaFicticia(ancho = 900, alto = 420, opciones = {}) {
  const rnd = azar(opciones.semilla ?? 7);
  const datos = new Uint8ClampedArray(ancho * alto * 4);
  for (let y = 0; y < alto; y++) {
    for (let x = 0; x < ancho; x++) {
      const sombra = 1 - 0.3 * (x / ancho) - 0.08 * (y / alto);
      const ruido = (rnd() - 0.5) * 10;
      const i = (y * ancho + x) * 4;
      datos[i] = 236 * sombra + ruido;
      datos[i + 1] = 233 * sombra + ruido;
      datos[i + 2] = 224 * sombra + ruido;
      datos[i + 3] = 255;
    }
  }
  if (opciones.sinTrazo) return { datos, ancho, alto };

  const radio = Math.max(1.6, ancho / 380);
  const sello = (cx, cy) => {
    const r = Math.ceil(radio + 1);
    for (let y = Math.floor(cy - r); y <= cy + r; y++) {
      for (let x = Math.floor(cx - r); x <= cx + r; x++) {
        if (x < 0 || y < 0 || x >= ancho || y >= alto) continue;
        const d = Math.hypot(x - cx, y - cy);
        const cobertura = Math.max(0, Math.min(1, radio + 0.5 - d));
        if (cobertura === 0) continue;
        const i = (y * ancho + x) * 4;
        datos[i] = datos[i] * (1 - cobertura) + 24 * cobertura;
        datos[i + 1] = datos[i + 1] * (1 - cobertura) + 36 * cobertura;
        datos[i + 2] = datos[i + 2] * (1 - cobertura) + 112 * cobertura;
      }
    }
  };
  // Trazo: avanza de izquierda a derecha con lazos, y una rúbrica debajo.
  const pasos = 2600;
  for (let k = 0; k <= pasos; k++) {
    const t = k / pasos;
    const x =
      ancho * (0.16 + 0.62 * t) + ancho * 0.045 * Math.sin(t * 34 + 0.6);
    const y =
      alto * 0.47 +
      alto * 0.17 * Math.sin(t * 21) * (1 - 0.5 * t) +
      alto * 0.06 * Math.cos(t * 55);
    sello(x, y);
  }
  for (let k = 0; k <= 900; k++) {
    const t = k / 900;
    sello(
      ancho * (0.2 + 0.6 * t),
      alto * (0.72 + 0.05 * Math.sin(t * 6.3) - 0.07 * t),
    );
  }
  return { datos, ancho, alto };
}
