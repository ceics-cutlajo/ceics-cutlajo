import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFNumber,
  PDFHexString,
  StandardFonts,
  beginText,
  endText,
  setFillingColor,
  setFontAndSize,
  setTextMatrix,
  showText,
  rgb,
  type PDFFont,
  type RGB,
} from "pdf-lib";
import { normalizarTextoActa } from "../../actas/texto-pdf";
import { ancho, pintar, habilitarSimbolos } from "../../pdf/oficio-base";
import {
  ABIERTAS_CC,
  GRUPOS_CC,
  VALORES_CC,
  faltaCC,
  type EvaluacionCC,
} from "../editorial";
import type { Dictamen } from "../constantes";

type Entrada = {
  titulo: string;
  dictamen: Dictamen;
  respuestas: EvaluacionCC;
  plantilla: Uint8Array;
};
const tinta = rgb(0, 0, 0);
const tenue = rgb(0.52, 0.65, 0.96);
const turquesa = rgb(0, 1, 1);
const linea = rgb(0.32, 0.48, 1);
const izq = 62.35;
const der = 532.5;
const piso = 130;
const alto = 19.65;
type Estilo =
  | "Texto"
  | "Seccion"
  | "Titulo"
  | "Etiqueta"
  | "Pregunta"
  | "Marca";
type Letra = { nombre: PDFName; anchos: Map<number, number> };

/**
 * La hoja privada solo contiene los dos gráficos y las fuentes parciales
 * WinAnsi del modelo. No se superpone texto a un dictamen anterior.
 * Se conservan las métricas de cada glifo. Para caracteres ausentes se
 * recurre a las fuentes PDF estándar, incluidos los símbolos científicos.
 */
export async function generarDictamenEditorialPdf({
  titulo,
  dictamen,
  respuestas: cc,
  plantilla,
}: Entrada): Promise<Buffer> {
  if (faltaCC(cc)) throw Error("Dictamen incompleto");
  const doc = await PDFDocument.load(plantilla, { updateMetadata: false });
  await habilitarSimbolos(doc);
  const fondo = doc.getPage(0);
  const recursos = fondo.node.Resources()!;
  const contenido = fondo.node.get(PDFName.of("Contents"))!;
  const fuentes = recursos.lookup(PDFName.of("Font"), PDFDict);
  function fuente(nombre: string): Letra {
    const id = PDFName.of(nombre);
    const f = fuentes.lookup(id, PDFDict);
    const anchos = new Map<number, number>();
    const inicio = f.lookup(PDFName.of("FirstChar"), PDFNumber).asNumber();
    const lista = f.lookup(PDFName.of("Widths"), PDFArray);
    for (let i = 0; i < lista.size(); i++) {
      const w = lista.lookup(i, PDFNumber).asNumber();
      if (w > 0) anchos.set(i + inicio, w / 1000);
    }
    return { nombre: id, anchos };
  }
  const juegos: Record<Estilo, Letra[]> = {
    Etiqueta: [fuente("Etiqueta")],
    Titulo: [fuente("Titulo"), fuente("TituloB")],
    Texto: [fuente("Texto"), fuente("TextoB")],
    Seccion: [fuente("Seccion")],
    Pregunta: [],
    Marca: [],
  };
  const normal = doc.embedStandardFont(StandardFonts.Helvetica);
  const negrita = doc.embedStandardFont(StandardFonts.HelveticaBold);
  const alternativa: Record<Estilo, PDFFont> = {
    Texto: normal,
    Seccion: negrita,
    Titulo: doc.embedStandardFont(StandardFonts.HelveticaBoldOblique),
    Etiqueta: normal,
    Pregunta: doc.embedStandardFont(StandardFonts.TimesRoman),
    Marca: doc.embedStandardFont(StandardFonts.TimesRomanBold),
  };
  doc.removePage(0);
  doc.setTitle("Dictamen · " + titulo);
  doc.setCreator("Revisión por pares");
  function nueva() {
    const hoja = doc.addPage([595, 842]);
    hoja.node.set(PDFName.of("Resources"), recursos.clone());
    hoja.node.set(PDFName.of("Contents"), doc.context.obj([contenido]));
    return hoja;
  }
  let page = nueva();
  let y = 409;
  const memo = new Map<string, { fuente: Letra | undefined; ancho: number }>();
  function glifo(c: string, estilo: Estilo) {
    const clave = estilo + c;
    const previo = memo.get(clave);
    if (previo) return previo;
    const n = c.codePointAt(0)!;
    const f = juegos[estilo].find((v) => v.anchos.has(n));
    const g = {
      fuente: f,
      ancho: f?.anchos.get(n) ?? ancho(alternativa[estilo], c, 1),
    };
    memo.set(clave, g);
    return g;
  }
  const largo = (s: string, estilo: Estilo, tam: number) =>
    Array.from(s).reduce((w, c) => w + glifo(c, estilo).ancho * tam, 0);
  function texto(
    s: string,
    x: number,
    base: number,
    estilo: Estilo,
    tam: number,
    color: RGB = tinta,
  ) {
    let inicio = x;
    const chars = Array.from(s);
    for (let i = 0; i < chars.length; ) {
      const f = glifo(chars[i], estilo).fuente;
      let tramo = "";
      do {
        tramo += chars[i++];
      } while (i < chars.length && glifo(chars[i], estilo).fuente === f);
      if (f) {
        page.pushOperators(
          beginText(),
          setFillingColor(color),
          setFontAndSize(f.nombre, tam),
          setTextMatrix(1, 0, 0, 1, inicio, base),
          showText(
            PDFHexString.of(Buffer.from(tramo, "latin1").toString("hex")),
          ),
          endText(),
        );
      } else
        pintar(page, tramo, {
          x: inicio,
          y: base,
          size: tam,
          font: alternativa[estilo],
          color,
        });
      inicio += largo(tramo, estilo, tam);
    }
  }
  function centrar(
    s: string,
    x: number,
    w: number,
    base: number,
    e: Estilo,
    tam: number,
    color?: RGB,
  ) {
    texto(s, x + (w - largo(s, e, tam)) / 2, base, e, tam, color);
  }
  function lineas(s: string, estilo: Estilo, tam: number, w: number) {
    const res: string[] = [];
    for (const parrafo of normalizarTextoActa(s.trim()).split("\n")) {
      let actual = "";
      for (const palabra of parrafo.split(/\s+/).filter(Boolean)) {
        if (actual && largo(actual + " " + palabra, estilo, tam) > w) {
          res.push(actual);
          actual = "";
        }
        if (actual) actual += " ";
        let num = largo(actual, estilo, tam);
        for (const c of palabra) {
          const dx = glifo(c, estilo).ancho * tam;
          if (num + dx > w) {
            res.push(actual);
            actual = "";
            num = 0;
          }
          actual += c;
          num += dx;
        }
      }
      res.push(actual);
    }
    return res;
  }
  function caja(x: number, b: number, w: number, h: number, azul = false) {
    page.drawRectangle({
      x,
      y: b,
      width: w,
      height: h,
      borderWidth: 0.65,
      borderColor: azul ? linea : tinta,
    });
  }
  function resaltar(
    s: string,
    cx: number,
    base: number,
    e: Estilo,
    tam: number,
  ) {
    const w = largo(s, e, tam);
    page.drawRectangle({
      x: cx - w / 2 - 0.4,
      y: base - 2,
      width: w + 0.8,
      height: tam + 1,
      color: turquesa,
    });
    centrar(s, cx - w / 2, w, base, e, tam);
  }
  function encajar(
    s: string,
    x: number,
    b: number,
    w: number,
    h: number,
    e: Estilo,
    base: number,
    color: RGB,
  ) {
    let tam = base;
    let ls = lineas(s, e, tam, w - 10);
    while (ls.length * tam * 1.15 > h - 2 && tam > 5) {
      tam -= 0.5;
      ls = lineas(s, e, tam, w - 10);
    }
    if (ls.length * tam * 1.15 > h - 2)
      throw Error("El título o tema no cabe en el formato editorial.");
    ls.forEach((l, i) =>
      centrar(
        l,
        x,
        w,
        b + h - tam - (e === "Titulo" ? 3 : 4) - i * tam * 1.15,
        e,
        tam,
        color,
      ),
    );
  }
  texto("TÍTULO:", 28.35, 626.9, "Etiqueta", 12);
  caja(94.1, 606.1, 439.4, 49, true);
  encajar(titulo, 94.1, 606.1, 439.4, 49, "Titulo", 14, tinta);
  texto("ÁREA / TEMA:", 28.35, 576.4, "Etiqueta", 12);
  caja(120.5, 568.8, 117.5, 23.8, true);
  encajar(cc.area, 120.5, 568.8, 117.5, 23.8, "Etiqueta", 10, tenue);
  texto("PUBLICABLE", 28.35, 542.6, "Etiqueta", 12);
  texto("NO PUBLICABLE", 142.8, 542.6, "Etiqueta", 12);
  texto("PUBLICABLE", 28.35, 508.9, "Etiqueta", 12);
  texto("CON MODIFICACIONES", 99, 508.9, "Etiqueta", 12);
  texto("VALOR ACADÉMICO:", 339.2, 542.6, "Etiqueta", 12);
  for (const [x, b, marcada] of [
    [102.5, 537, dictamen === "aprobado"],
    [237.8, 537, dictamen === "no_publicable"],
    [
      237.9,
      503.4,
      dictamen === "aprobado_obs_menores" ||
        dictamen === "aprobado_obs_mayores",
    ],
  ] as const) {
    caja(x, b, 18.8, 19);
    if (marcada) resaltar("X", x + 9.4, b + 6, "Seccion", 10);
  }
  caja(348.9, 502.9, 106.4, 20.3, true);
  let xx = 402.1 - largo(VALORES_CC.join(" / "), "Etiqueta", 10) / 2;
  VALORES_CC.forEach((n, i) => {
    const s = String(n),
      w = largo(s, "Etiqueta", 10);
    if (n === cc.valor) resaltar(s, xx + w / 2, 509.8, "Seccion", 10);
    else texto(s, xx, 509.8, "Etiqueta", 10, tenue);
    xx += w;
    if (i < 5) {
      texto(" / ", xx, 509.8, "Etiqueta", 10, tenue);
      xx += largo(" / ", "Etiqueta", 10);
    }
  });
  function espacio(requerido = 0) {
    if (y - requerido < piso) {
      page = nueva();
      y = 691;
    }
  }
  function renglon(l: string, e: Estilo, justificar: boolean) {
    const palabras = l.split(" ");
    const libre = der - izq - largo(l, e, 12);
    const espacioExtra = libre / (palabras.length - 1);
    if (!justificar || palabras.length < 3 || espacioExtra > 10) {
      if (l) texto(l, izq, y, e, 12);
      return;
    }
    let x = izq;
    for (const palabra of palabras) {
      texto(palabra, x, y, e, 12);
      x += largo(palabra + " ", e, 12) + espacioExtra;
    }
  }
  function encabezado(t: string, reserva: number) {
    const titulo = t.toUpperCase();
    const ls = lineas(
      titulo.endsWith("?") ? titulo : titulo + ":",
      "Seccion",
      12,
      der - izq,
    );
    espacio(reserva + alto * ls.length);
    for (const [i, l] of ls.entries()) {
      renglon(l, "Seccion", i < ls.length - 1);
      y -= alto;
    }
  }
  function abierta([id, nombre]: (typeof ABIERTAS_CC)[number]) {
    const parrafos = normalizarTextoActa(cc.textos[id]!.trim()).split(
      /\n(?:[ \t]*\n)*/,
    );
    const ls = parrafos.map((p) => lineas(p, "Texto", 12, der - izq));
    encabezado(nombre, ls[0].length > 1 ? alto : 0);
    for (const parrafo of ls) {
      for (const [i, l] of parrafo.entries()) {
        espacio();
        renglon(l, "Texto", i < parrafo.length - 1);
        y -= alto;
      }
    }
    y -= 23;
  }
  ABIERTAS_CC.slice(0, 3).forEach(abierta);
  for (const [i, g] of GRUPOS_CC.entries()) {
    // Conserva juntos el encabezado y todas las filas de cada tabla.
    const paso = i === 2 ? 32.5 : 35;
    encabezado(g.titulo, 20 + paso * (g.preguntas.length - 1));
    y -= 10;
    for (const [j, [id, pregunta]] of g.preguntas.entries()) {
      espacio(7);
      const w = i === 2 ? 379 : j === 1 ? (i === 0 ? 280 : 306) : 379;
      const x = (i === 2 ? 445.8 : 454.5) - w;
      caja(x, y - 6, w, 19);
      centrar(pregunta, x, w, y + 1, "Pregunta", 9);
      const bx = i === 0 ? (j === 0 ? 460 : 462) : 471.5;
      for (const [k, opcion] of ["SÍ", "NO"].entries()) {
        const mitad = i === 0 && j === 0 ? 38.5 : 36.5;
        const px = bx + mitad * k;
        caja(px, y - 6, mitad, 19);
        if (cc.criterios[id] === (k === 0))
          resaltar(opcion, px + mitad / 2, y, "Marca", 10);
        else centrar(opcion, px, mitad, y, "Marca", 10, tenue);
      }
      y -= paso;
    }
    y -= i === 2 ? 19 : 23;
  }
  ABIERTAS_CC.slice(3).forEach(abierta);
  return Buffer.from(await doc.save());
}
