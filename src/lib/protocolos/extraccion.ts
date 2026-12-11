/**
 * Extracción de texto plano desde .docx / .pdf.
 *
 * Estos helpers corren SOLO en server (server actions).
 * El texto extraído se usa después como input para la IA del Scheduled Task.
 *
 * Las dependencias `mammoth` y `pdf-parse` se importan dinámicamente para
 * evitar que TypeScript falle si no están instaladas en node_modules local
 * (Vercel las instala en el build a partir de package.json).
 */

/**
 * Resultado de extraer texto plano de un buffer (.docx/.pdf).
 * (Distinto de `ResultadoExtraccion` en `queries.ts`, que modela el JSON que
 * devuelve la IA — aquí es el INPUT crudo, allá el OUTPUT estructurado.)
 */
export type ExtraccionTextoResultado = {
  texto: string;
  warnings: string[];
  /**
   * `true` solo para PDFs cuya capa de texto vino esencialmente vacía
   * (PDF escaneado / solo imágenes). En ese caso `texto` queda vacío y el
   * documento debe leerse por VISIÓN: enviarlo a Claude como bloque `document`
   * (base64) en vez de pasar el texto. Ver `procesar-extraccion/route.ts`.
   * Para DOCX y para PDFs con texto seleccionable es `undefined`.
   */
  requiereOcr?: boolean;
};

/**
 * Lee un PDF con `pdf-parse` (texto y número de páginas).
 *
 * Se le entrega una copia en un `Uint8Array` propio y NO el `Buffer` tal cual.
 * La versión de pdf.js que trae `pdf-parse` duplica internamente lo que recibe
 * y, cuando es un `Buffer` pequeño, Node coloca ese duplicado dentro de su
 * reserva compartida de memoria; pdf.js termina leyendo bytes ajenos y
 * devuelve texto vacío (el archivo parecería escaneado) o un error de
 * estructura. Les pasa a los archivos de menos de la mitad de
 * `Buffer.poolSize`: 32 KB con el valor de Node 26 (65 536) y 4 KB con el
 * valor histórico (8 192); es decir, a PDF reales de una o dos páginas. Con
 * un `Uint8Array` el duplicado interno siempre tiene memoria propia.
 *
 * Prueba que lo vigila: «lectura de PDF…» en `scripts/test-reevaluacion.mjs`.
 */
export async function leerPdf(
  buffer: Buffer,
): Promise<{ text: string; numpages: number | null }> {
  // @ts-ignore — pdf-parse importa por subpath sin types modernos
  const pdfParseModule = await import("pdf-parse/lib/pdf-parse.js");
  const pdfParse = pdfParseModule.default ?? pdfParseModule;
  const resultado = await pdfParse(new Uint8Array(buffer));
  return {
    text: typeof resultado?.text === "string" ? resultado.text : "",
    numpages: typeof resultado?.numpages === "number" ? resultado.numpages : null,
  };
}

// Por debajo de este umbral consideramos que el PDF NO tiene capa de texto
// utilizable (típico de escaneos): pdf-parse devuelve "" o unos pocos caracteres
// de ruido. Lo bastante alto para descartar basura, lo bastante bajo para no
// confundir un PDF real (que tiene cientos/miles de caracteres) con un escaneo.
const MIN_CARACTERES_PDF = 20;

export async function extraerTextoDeBuffer(
  buffer: Buffer,
  mimeType: string,
): Promise<ExtraccionTextoResultado> {
  if (
    mimeType ===
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document" ||
    mimeType === "application/msword"
  ) {
    // @ts-ignore — mammoth puede o no tener types resueltos según el entorno
    const mammoth = await import("mammoth");
    // @ts-ignore
    const result = await mammoth.extractRawText({ buffer });
    return {
      texto: limpiarTexto(result.value),
      warnings: (result.messages ?? []).map((m: { message: string }) => m.message),
    };
  }

  if (mimeType === "application/pdf") {
    const result = await leerPdf(buffer);
    const texto = limpiarTexto(result.text);
    // PDF escaneado / sin capa de texto: no hay nada que mandar como texto.
    // Señalamos requiereOcr para que el route lo lea por visión (bloque document).
    if (texto.length < MIN_CARACTERES_PDF) {
      return { texto: "", warnings: [], requiereOcr: true };
    }
    return { texto, warnings: [] };
  }

  throw new Error(`Tipo MIME no soportado para extracción: ${mimeType}`);
}

function limpiarTexto(texto: string): string {
  return texto
    .replace(/\r\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/[ \t]+/g, " ")
    .trim();
}
