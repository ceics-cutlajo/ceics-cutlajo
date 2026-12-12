/**
 * Base para documentos en PDF con el membrete institucional (banner UDG, pie
 * con domicilio y paginado), dibujados con pdf-lib y las tipografías
 * incorporadas de PDF.
 *
 * Es una copia parametrizada de los ayudantes de dibujo del acta del CEICS
 * (`src/lib/actas/generar-pdf.ts`), que NO se modificó: aquel generador sigue
 * siendo el único que produce actas del comité. Lo que cambia aquí es que las
 * líneas del membrete llegan como parámetro, para poder emitir documentos de
 * otra dependencia (p. ej. «DEPARTAMENTO DE CLÍNICAS»).
 *
 * El tratamiento del texto (normalización, símbolos con Symbol/ZapfDingbats,
 * detección de caracteres no imprimibles; ADR-018) NO se copia: se reutiliza
 * tal cual desde `../actas/texto-pdf`.
 *
 * Los imports son relativos a propósito: los guiones de prueba cargan estos
 * módulos sin el alias `@/`.
 */
import {
  PDFDocument,
  PDFPage,
  PDFFont,
  PDFImage,
  StandardFonts,
  rgb,
  type RGB,
} from "pdf-lib";
import { promises as fs } from "node:fs";
import path from "node:path";
import {
  caracteresNoImprimibles,
  mensajeNoImprimibles,
  normalizarTextoActa,
  recolectarTextos,
  segmentarPorFuente,
  type Cabe,
  type CaracterNoImprimible,
} from "../actas/texto-pdf";

// ----- Colores -----
export const COLOR_HEADER = rgb(0x3d / 255, 0x40 / 255, 0x41 / 255);
export const COLOR_VERDE = rgb(0, 0x68 / 255, 0x38 / 255);
export const COLOR_NEGRO = rgb(0, 0, 0);
export const COLOR_GRIS_CLARO = rgb(0xf2 / 255, 0xf2 / 255, 0xf2 / 255);

// ----- Geometría (carta) -----
const MM_TO_PT = 72 / 25.4;
export const mm = (n: number) => n * MM_TO_PT;
export const PAGE_W = 612;
export const PAGE_H = 792;
export const MARGIN_L = mm(25.4);
export const MARGIN_R = mm(25.4);
const MARGIN_TOP = mm(50); // espacio para el membrete
const MARGIN_BOTTOM = mm(28); // espacio para el pie
export const CONTENT_W = PAGE_W - MARGIN_L - MARGIN_R;
export const CONTENT_TOP = PAGE_H - MARGIN_TOP;
export const CONTENT_BOTTOM = MARGIN_BOTTOM + 4;

const safe = normalizarTextoActa;

// ----- Tipografías y caracteres imprimibles -----
type Juegos = {
  principal: Set<number>;
  simbolo: Set<number>;
  dingbats: Set<number>;
};
let juegosEnCache: Promise<Juegos> | null = null;

function juegosDeCaracteres(): Promise<Juegos> {
  juegosEnCache ??= (async () => {
    const tmp = await PDFDocument.create();
    const juego = (f: StandardFonts) =>
      new Set(tmp.embedStandardFont(f).getCharacterSet());
    return {
      principal: juego(StandardFonts.TimesRoman),
      simbolo: juego(StandardFonts.Symbol),
      dingbats: juego(StandardFonts.ZapfDingbats),
    };
  })();
  return juegosEnCache;
}

/** Qué puede dibujar cada tipografía, en orden de preferencia. */
async function fuentesDisponibles(): Promise<Cabe[]> {
  const juegos = await juegosDeCaracteres();
  return [
    (c) => juegos.principal.has(c),
    (c) => juegos.simbolo.has(c),
    (c) => juegos.dingbats.has(c),
  ];
}

/**
 * Caracteres de `valor` (cadenas sueltas, listas u objetos anidados) que el
 * documento no podría imprimir. Sirve para avisar al guardar, antes de emitir.
 */
export async function noImprimiblesEn(
  valor: unknown,
): Promise<CaracterNoImprimible[]> {
  return caracteresNoImprimibles(
    recolectarTextos(valor),
    await fuentesDisponibles(),
  );
}

/** Mensaje listo para mostrar, o `null` si todo el texto es imprimible. */
export async function errorDeTextoNoImprimible(
  valor: unknown,
): Promise<string | null> {
  const lista = await noImprimiblesEn(valor);
  if (lista.length === 0) return null;
  // El mismo detalle que da el acta del comité, aquí como frase completa (allá
  // va después de un prefijo) y sin hablar de «emitir»: también se usa al
  // guardar un título o un nombre.
  const frase = mensajeNoImprimibles(lista).replace(
    / y vuelve a emitir\.$/,
    " y vuelve a intentarlo.",
  );
  return frase.charAt(0).toUpperCase() + frase.slice(1);
}

type Respaldo = { cabe: Cabe[]; simbolo?: PDFFont; dingbats?: PDFFont };
const RESPALDOS = new WeakMap<PDFDocument, Respaldo>();

/** También habilita los símbolos cuando el PDF parte de una plantilla existente. */
export async function habilitarSimbolos(doc: PDFDocument): Promise<void> {
  RESPALDOS.set(doc, { cabe: await fuentesDisponibles() });
}

function tramos(
  font: PDFFont,
  texto: string,
): Array<{ texto: string; font: PDFFont }> {
  const linea = texto.replace(/\n/g, " ");
  const r = RESPALDOS.get(font.doc);
  if (!r) return [{ texto: linea, font }];
  return segmentarPorFuente(linea, r.cabe).map((t) => {
    if (t.fuente === 0) return { texto: t.texto, font };
    if (t.fuente === 1) {
      r.simbolo ??= font.doc.embedStandardFont(StandardFonts.Symbol);
      return { texto: t.texto, font: r.simbolo };
    }
    r.dingbats ??= font.doc.embedStandardFont(StandardFonts.ZapfDingbats);
    return { texto: t.texto, font: r.dingbats };
  });
}

/** Ancho de una línea, sumando los tramos de cada tipografía. */
export function ancho(font: PDFFont, texto: string, size: number): number {
  let total = 0;
  for (const t of tramos(font, texto)) {
    total += t.font.widthOfTextAtSize(t.texto, size);
  }
  return total;
}

/** Dibuja una línea; cada tramo con su tipografía, uno a continuación de otro. */
export function pintar(
  page: PDFPage,
  texto: string,
  o: { x: number; y: number; size: number; font: PDFFont; color: RGB },
): void {
  let x = o.x;
  for (const t of tramos(o.font, texto)) {
    page.drawText(t.texto, {
      x,
      y: o.y,
      size: o.size,
      font: t.font,
      color: o.color,
    });
    x += t.font.widthOfTextAtSize(t.texto, o.size);
  }
}

export type Fonts = { regular: PDFFont; bold: PDFFont };

/** Parte un texto en líneas que caben en `maxW`; respeta los saltos manuales. */
export function wrap(
  text: string,
  font: PDFFont,
  size: number,
  maxW: number,
): string[] {
  const limpio = safe(text);
  const lineas: string[] = [];
  for (const parrafo of limpio.split("\n")) {
    const palabras = parrafo.split(/\s+/).filter(Boolean);
    if (palabras.length === 0) {
      lineas.push("");
      continue;
    }
    let actual = "";
    for (const p of palabras) {
      const candidato = actual ? `${actual} ${p}` : p;
      if (ancho(font, candidato, size) > maxW && actual) {
        lineas.push(actual);
        actual = p;
      } else {
        actual = candidato;
      }
    }
    if (actual) lineas.push(actual);
  }
  return lineas;
}

export type State = {
  doc: PDFDocument;
  pages: PDFPage[];
  page: PDFPage;
  cursorY: number;
};

function nuevaPagina(s: State): void {
  const p = s.doc.addPage([PAGE_W, PAGE_H]);
  s.pages.push(p);
  s.page = p;
  s.cursorY = CONTENT_TOP;
}

/** Si no caben `needed` puntos en la página actual, continúa en una nueva. */
export function ensureSpace(s: State, needed: number): void {
  if (s.cursorY - needed < CONTENT_BOTTOM) nuevaPagina(s);
}

export function moveDown(s: State, pt: number): void {
  s.cursorY -= pt;
}

type OpcionesTexto = {
  x?: number;
  width?: number;
  align?: "left" | "center" | "right";
  color?: RGB;
  lineHeight?: number;
};

export function drawLineas(
  s: State,
  lineas: string[],
  font: PDFFont,
  size: number,
  opts: OpcionesTexto = {},
): void {
  const lineH = opts.lineHeight ?? size * 1.3;
  const color = opts.color ?? COLOR_NEGRO;
  const baseX = opts.x ?? MARGIN_L;
  const w = opts.width ?? MARGIN_L + CONTENT_W - baseX;
  for (const raw of lineas) {
    const linea = safe(raw);
    ensureSpace(s, lineH);
    const tw = ancho(font, linea, size);
    let x: number;
    if (opts.align === "center") {
      x = baseX + (w - tw) / 2;
    } else if (opts.align === "right") {
      x = baseX + w - tw;
    } else {
      x = baseX;
    }
    s.cursorY -= size;
    pintar(s.page, linea, { x, y: s.cursorY, size, font, color });
    s.cursorY -= lineH - size;
  }
}

export function drawParrafo(
  s: State,
  text: string,
  font: PDFFont,
  size: number,
  opts: OpcionesTexto = {},
): void {
  const x = opts.x ?? MARGIN_L;
  const w = opts.width ?? MARGIN_L + CONTENT_W - x;
  drawLineas(s, wrap(text, font, size, w), font, size, {
    ...opts,
    x,
    width: w,
  });
}

/** Alto que ocupará un párrafo (para reservar espacio antes de dibujarlo). */
export function altoParrafo(
  text: string,
  font: PDFFont,
  size: number,
  width: number = CONTENT_W,
  lineHeight: number = size * 1.3,
): number {
  return wrap(text, font, size, width).length * lineHeight;
}

// ----- Membrete y pie -----
export type LineaMembrete = { texto: string; negrita?: boolean };

/**
 * Banner UDG con las líneas de la dependencia superpuestas (mismo trazo que el
 * acta del CEICS; cambia solo el texto de las líneas).
 */
function dibujarHeader(
  page: PDFPage,
  escudo: PDFImage,
  fonts: Fonts,
  lineas: LineaMembrete[],
): void {
  const escudoW = mm(170);
  const escudoH = mm(28);
  const escudoX = (PAGE_W - escudoW) / 2;
  const escudoYtop = PAGE_H - mm(8);
  page.drawImage(escudo, {
    x: escudoX,
    y: escudoYtop - escudoH,
    width: escudoW,
    height: escudoH,
  });
  const textX = escudoX + escudoW * 0.16;
  let y = escudoYtop - escudoH * 0.62;
  for (const { texto, negrita } of lineas) {
    pintar(page, safe(texto), {
      x: textX,
      y,
      font: negrita ? fonts.bold : fonts.regular,
      size: 7,
      color: COLOR_HEADER,
    });
    y -= 8;
  }
}

const LINEAS_PIE = [
  "Carretera Tlajomulco Santa Fe, KM 3.5 #595. Colonia Lomas de Tejeda",
  "CP 45670, Tlajomulco de Zúñiga, Jalisco. Tel. (33) 30 40 99 37 ext. 937",
  "www.cutlajomulco.udg.mx",
];

function dibujarFooter(
  page: PDFPage,
  num: number,
  total: number,
  font: PDFFont,
): void {
  let y = mm(8);
  for (let i = LINEAS_PIE.length - 1; i >= 0; i--) {
    const limpio = safe(LINEAS_PIE[i]);
    const w = ancho(font, limpio, 8);
    pintar(page, limpio, {
      x: (PAGE_W - w) / 2,
      y,
      font,
      size: 8,
      color: COLOR_HEADER,
    });
    y += 10;
  }
  const pag = `Página ${num} de ${total}`;
  const wp = ancho(font, pag, 8);
  pintar(page, pag, {
    x: PAGE_W - MARGIN_R - wp,
    y: mm(8),
    font,
    size: 8,
    color: COLOR_HEADER,
  });
}

// ----- Recuadros -----
export type FilaIdent = { etq: string; val: string };

/** Recuadro gris de identificación: etiqueta en negrita y valor con ajuste. */
export function dibujarCajaIdent(
  s: State,
  filas: FilaIdent[],
  fonts: Fonts,
  size: number,
): void {
  const padH = 8;
  const lineH = size * 1.35;
  const wrapPorFila: string[][] = filas.map(({ etq, val }) => {
    const etqW = ancho(fonts.bold, safe(etq), size);
    const primeraMaxW = CONTENT_W - 12 - etqW;
    const palabras = safe(val).split(/\s+/);
    const lineas: string[] = [];
    let actual = "";
    let maxActual = primeraMaxW;
    for (const p of palabras) {
      const cand = actual ? `${actual} ${p}` : p;
      if (ancho(fonts.regular, cand, size) > maxActual && actual) {
        lineas.push(actual);
        actual = p;
        maxActual = CONTENT_W - 12;
      } else {
        actual = cand;
      }
    }
    if (actual) lineas.push(actual);
    if (lineas.length === 0) lineas.push("");
    return lineas;
  });
  const altoCaja =
    wrapPorFila.reduce((acc, ls) => acc + ls.length * lineH, 0) + padH * 2;
  ensureSpace(s, altoCaja + 6);
  s.page.drawRectangle({
    x: MARGIN_L,
    y: s.cursorY - altoCaja,
    width: CONTENT_W,
    height: altoCaja,
    color: COLOR_GRIS_CLARO,
  });
  let y = s.cursorY - padH - size;
  for (let i = 0; i < filas.length; i++) {
    const etq = safe(filas[i].etq);
    const etqW = ancho(fonts.bold, etq, size);
    const lineas = wrapPorFila[i];
    pintar(s.page, etq, {
      x: MARGIN_L + 6,
      y,
      font: fonts.bold,
      size,
      color: COLOR_NEGRO,
    });
    if (lineas[0]) {
      pintar(s.page, lineas[0], {
        x: MARGIN_L + 6 + etqW,
        y,
        font: fonts.regular,
        size,
        color: COLOR_NEGRO,
      });
    }
    y -= lineH;
    for (let k = 1; k < lineas.length; k++) {
      pintar(s.page, lineas[k], {
        x: MARGIN_L + 6,
        y,
        font: fonts.regular,
        size,
        color: COLOR_NEGRO,
      });
      y -= lineH;
    }
  }
  s.cursorY -= altoCaja;
}

/** Recuadro verde a todo el ancho con un texto centrado (el dictamen). */
export function dibujarCuadroDestacado(
  s: State,
  texto: string,
  fonts: Fonts,
): void {
  const cuadroH = mm(14);
  const padding = mm(4);
  ensureSpace(s, cuadroH + 12);
  s.page.drawRectangle({
    x: MARGIN_L,
    y: s.cursorY - cuadroH,
    width: CONTENT_W,
    height: cuadroH,
    borderColor: COLOR_VERDE,
    borderWidth: 1.5,
  });
  const t = safe(texto);
  let size = 16;
  while (size > 9 && ancho(fonts.bold, t, size) > CONTENT_W - 2 * padding) {
    size -= 0.5;
  }
  const tw = ancho(fonts.bold, t, size);
  pintar(s.page, t, {
    x: MARGIN_L + (CONTENT_W - tw) / 2,
    y: s.cursorY - cuadroH + (cuadroH - size) / 2 + 2,
    font: fonts.bold,
    size,
    color: COLOR_VERDE,
  });
  s.cursorY -= cuadroH + 8;
}

// ----- Ciclo de vida del documento -----
export type DocumentoOficio = {
  doc: PDFDocument;
  fonts: Fonts;
  s: State;
  /** Dibuja membrete y pie en todas las páginas y devuelve el PDF. */
  terminar: () => Promise<Buffer>;
};

/**
 * Abre un documento con membrete. Antes de dibujar nada revisa que todo el
 * texto de `textos` sea imprimible; si no, lanza diciendo qué carácter sobra.
 */
export async function abrirDocumentoOficio(o: {
  membrete: LineaMembrete[];
  textos: unknown;
  titulo: string;
  autor: string;
  asunto: string;
  creador: string;
}): Promise<DocumentoOficio> {
  const cabe = await fuentesDisponibles();
  const noImprimibles = caracteresNoImprimibles(
    recolectarTextos([o.textos, o.membrete]),
    cabe,
  );
  if (noImprimibles.length > 0) {
    throw new Error(mensajeNoImprimibles(noImprimibles));
  }

  // Ruta literal: el empaquetado de Vercel detecta así que debe incluir el
  // archivo (igual que el generador del acta del comité).
  const escudoBuffer = await fs.readFile(
    path.join(process.cwd(), "public", "escudo-udg.jpg"),
  );

  const doc = await PDFDocument.create();
  RESPALDOS.set(doc, { cabe });
  doc.setTitle(o.titulo);
  doc.setAuthor(o.autor);
  doc.setSubject(o.asunto);
  doc.setCreator(o.creador);

  const fonts: Fonts = {
    regular: await doc.embedFont(StandardFonts.TimesRoman),
    bold: await doc.embedFont(StandardFonts.TimesRomanBold),
  };
  const escudo = await doc.embedJpg(escudoBuffer);

  const firstPage = doc.addPage([PAGE_W, PAGE_H]);
  const s: State = {
    doc,
    pages: [firstPage],
    page: firstPage,
    cursorY: CONTENT_TOP,
  };

  return {
    doc,
    fonts,
    s,
    terminar: async () => {
      const total = s.pages.length;
      for (let i = 0; i < total; i++) {
        dibujarHeader(s.pages[i], escudo, fonts, o.membrete);
        dibujarFooter(s.pages[i], i + 1, total, fonts.regular);
      }
      return Buffer.from(await doc.save());
    },
  };
}
