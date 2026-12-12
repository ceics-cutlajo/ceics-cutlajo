/**
 * Limpieza de la foto de una firma: de «foto de una hoja firmada» a «trazo
 * sobre fondo transparente», recortado a la firma.
 *
 * Módulo puro: trabaja sobre los píxeles (RGBA) que le entregue quien lo use
 * —el navegador desde un lienzo, o una prueba—. No depende del DOM.
 *
 * Cómo decide qué es tinta: compara cada píxel con el papel QUE TIENE CERCA
 * (no con un blanco fijo), así una sombra o una foto con poca luz no se
 * confunden con trazo.
 */

export type ImagenRGBA = {
  datos: Uint8ClampedArray;
  ancho: number;
  alto: number;
};

/** Lado de la cuadrícula con que se estima el tono local del papel. */
const CELDA = 24;
/** Qué tanto más oscuro que el papel debe ser un píxel para contar como tinta. */
const OSCURIDAD_MIN = 0.16;
const OSCURIDAD_PLENA = 0.42;
/** Margen (px) que se deja alrededor del trazo al recortar. */
const MARGEN = 10;
/** Proporción mínima de píxeles con tinta para aceptar que hay una firma. */
const TINTA_MINIMA = 0.0008;

const luminancia = (r: number, g: number, b: number) =>
  0.299 * r + 0.587 * g + 0.114 * b;

/**
 * Tono del papel en cada celda: un valor alto (percentil 85) de la
 * luminancia de sus píxeles, que ignora el trazo pero sigue a las sombras.
 */
function papelPorCelda(img: ImagenRGBA): {
  valores: Float32Array;
  columnas: number;
  filas: number;
} {
  const columnas = Math.max(1, Math.ceil(img.ancho / CELDA));
  const filas = Math.max(1, Math.ceil(img.alto / CELDA));
  const valores = new Float32Array(columnas * filas);
  const histograma = new Uint32Array(256);
  for (let cy = 0; cy < filas; cy++) {
    for (let cx = 0; cx < columnas; cx++) {
      histograma.fill(0);
      let total = 0;
      const x1 = Math.min(img.ancho, (cx + 1) * CELDA);
      const y1 = Math.min(img.alto, (cy + 1) * CELDA);
      for (let y = cy * CELDA; y < y1; y++) {
        for (let x = cx * CELDA; x < x1; x++) {
          const i = (y * img.ancho + x) * 4;
          histograma[
            Math.round(
              luminancia(img.datos[i], img.datos[i + 1], img.datos[i + 2]),
            )
          ]++;
          total++;
        }
      }
      // Percentil 85: se recorre de claro a oscuro hasta juntar el 15 %.
      let acumulado = 0;
      let nivel = 255;
      for (; nivel > 0; nivel--) {
        acumulado += histograma[nivel];
        if (acumulado >= total * 0.15) break;
      }
      valores[cy * columnas + cx] = Math.max(nivel, 1);
    }
  }
  return { valores, columnas, filas };
}

/**
 * Devuelve la firma con fondo transparente y recortada, o `null` si en la
 * imagen no se distingue un trazo (foto en blanco, demasiado oscura…).
 */
export function limpiarFirma(img: ImagenRGBA): ImagenRGBA | null {
  const { ancho, alto, datos } = img;
  if (ancho < 8 || alto < 8) return null;
  const papel = papelPorCelda(img);
  const alfa = new Uint8ClampedArray(ancho * alto);

  let conTinta = 0;
  let minX = ancho;
  let minY = alto;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < alto; y++) {
    // Interpolación entre los centros de las celdas vecinas.
    const fy = Math.min(
      papel.filas - 1,
      Math.max(0, (y + 0.5) / CELDA - 0.5),
    );
    const y0 = Math.floor(fy);
    const y1 = Math.min(papel.filas - 1, y0 + 1);
    const ty = fy - y0;
    for (let x = 0; x < ancho; x++) {
      const fx = Math.min(
        papel.columnas - 1,
        Math.max(0, (x + 0.5) / CELDA - 0.5),
      );
      const x0 = Math.floor(fx);
      const x1 = Math.min(papel.columnas - 1, x0 + 1);
      const tx = fx - x0;
      const fondo =
        (papel.valores[y0 * papel.columnas + x0] * (1 - tx) +
          papel.valores[y0 * papel.columnas + x1] * tx) *
          (1 - ty) +
        (papel.valores[y1 * papel.columnas + x0] * (1 - tx) +
          papel.valores[y1 * papel.columnas + x1] * tx) *
          ty;

      const i = (y * ancho + x) * 4;
      const transparencia = datos[i + 3] / 255;
      const lum = luminancia(datos[i], datos[i + 1], datos[i + 2]);
      const oscuridad = ((fondo - lum) / fondo) * transparencia;
      let a = (oscuridad - OSCURIDAD_MIN) / (OSCURIDAD_PLENA - OSCURIDAD_MIN);
      a = a <= 0 ? 0 : a >= 1 ? 1 : a * a * (3 - 2 * a);
      const valor = Math.round(a * 255);
      alfa[y * ancho + x] = valor;
      if (valor > 96) {
        conTinta++;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (conTinta < ancho * alto * TINTA_MINIMA || maxX < 0) return null;
  // Una «firma» que ocupa casi toda la foto es una foto oscura, no un trazo.
  if (conTinta > ancho * alto * 0.5) return null;

  const rx0 = Math.max(0, minX - MARGEN);
  const ry0 = Math.max(0, minY - MARGEN);
  const rx1 = Math.min(ancho - 1, maxX + MARGEN);
  const ry1 = Math.min(alto - 1, maxY + MARGEN);
  const rAncho = rx1 - rx0 + 1;
  const rAlto = ry1 - ry0 + 1;
  const salida = new Uint8ClampedArray(rAncho * rAlto * 4);
  for (let y = 0; y < rAlto; y++) {
    for (let x = 0; x < rAncho; x++) {
      const origen = ((y + ry0) * ancho + (x + rx0)) * 4;
      const destino = (y * rAncho + x) * 4;
      const a = alfa[(y + ry0) * ancho + (x + rx0)];
      // Se conserva el color de la tinta (azul o negro), algo más intenso
      // para que no palidezca al quedar sobre el blanco del acta.
      salida[destino] = Math.round(datos[origen] * 0.75);
      salida[destino + 1] = Math.round(datos[origen + 1] * 0.75);
      salida[destino + 2] = Math.round(datos[origen + 2] * 0.75);
      salida[destino + 3] = a;
    }
  }
  return { datos: salida, ancho: rAncho, alto: rAlto };
}
