/**
 * Acta de revisión por pares de un capítulo del libro, en PDF.
 *
 * Una por revisor y por capítulo. Usa el membrete institucional con la línea
 * de la dependencia que indique la configuración del libro (por omisión
 * «DEPARTAMENTO DE CLÍNICAS») y termina con el nombre, el código UDG y la
 * imagen de la firma del revisor.
 *
 * No comparte código de dibujo con el acta del comité: ver `../../pdf/oficio-base`.
 * Imports relativos a propósito (los guiones de prueba no resuelven `@/`).
 */
import * as QRCode from "qrcode";
import {
  abrirDocumentoOficio,
  altoParrafo,
  ancho,
  dibujarCajaIdent,
  dibujarCuadroDestacado,
  drawLineas,
  drawParrafo,
  ensureSpace,
  mm,
  moveDown,
  pintar,
  wrap,
  COLOR_NEGRO,
  CONTENT_W,
  MARGIN_L,
  PAGE_W,
  type Fonts,
  type State,
} from "../../pdf/oficio-base";
import { exigirFirmaPng } from "../firma-png";
import { ajustarEnCaja } from "../reglas";

export type DatosActaRevision = {
  folio: string;
  fecha_emision_larga: string;
  /** Tercera línea del membrete, p. ej. «DEPARTAMENTO DE CLÍNICAS». */
  membrete_linea3: string;
  obra_titulo: string;
  capitulo: { numero: number; titulo: string; version: string };
  revisor: {
    /** «Dr. Nombre Apellido» */
    nombre: string;
    codigo_udg: string;
    /** «Departamento de Clínicas, División de Salud, …» */
    adscripcion: string;
    /** Renglones bajo el nombre en el bloque de firma. */
    cargo_lineas: string[];
  };
  /** Texto del recuadro, p. ej. «CAPÍTULO APROBADO CON OBSERVACIONES MENORES». */
  dictamen: string;
  observaciones: Array<{ ubicacion: string; texto: string }>;
  comentario_general: string;
  /** Declaración que el revisor aceptó al emitir (vacía = no se imprime). */
  declaracion: string;
  /** Lema institucional del año (vacío = no se imprime). */
  lema_anual: string;
  /** Imagen PNG de la firma. */
  firma_png: Uint8Array;
  verificacion: { hash: string; url: string };
};

const TAM = 11;
const INTERLINEA = TAM * 1.3;

/** Título de sección; se asegura de no quedar solo al pie de la página. */
function titulo(s: State, texto: string, fonts: Fonts): void {
  ensureSpace(s, INTERLINEA * 3 + 10);
  moveDown(s, 10);
  drawLineas(s, [texto], fonts.bold, TAM);
  moveDown(s, 3);
}

/** Lista numerada con sangría francesa; cada observación puede partirse de página. */
function listaObservaciones(
  s: State,
  observaciones: DatosActaRevision["observaciones"],
  fonts: Fonts,
): void {
  const sangria = 20;
  const x = MARGIN_L + sangria;
  const w = CONTENT_W - sangria;
  observaciones.forEach((o, i) => {
    // Número y primer renglón siempre juntos.
    ensureSpace(s, INTERLINEA * 2);
    const yNumero = s.cursorY - TAM;
    pintar(s.page, `${i + 1}.`, {
      x: MARGIN_L,
      y: yNumero,
      size: TAM,
      font: fonts.bold,
      color: COLOR_NEGRO,
    });
    if (o.ubicacion.trim()) {
      drawLineas(
        s,
        wrap(`Ubicación: ${o.ubicacion.trim()}`, fonts.bold, TAM, w),
        fonts.bold,
        TAM,
        { x, width: w },
      );
    }
    drawParrafo(s, o.texto.trim(), fonts.regular, TAM, { x, width: w });
    moveDown(s, 5);
  });
}

export async function generarActaRevisionPdf(
  datos: DatosActaRevision,
): Promise<Buffer> {
  const { firma_png, ...textos } = datos;
  // Un PNG dañado dejaría a la librería procesándolo sin terminar: se revisa
  // antes y, si no es íntegro, la emisión se detiene con el motivo.
  exigirFirmaPng(firma_png);

  const { doc, fonts, s, terminar } = await abrirDocumentoOficio({
    membrete: [
      { texto: "CENTRO UNIVERSITARIO DE TLAJOMULCO" },
      { texto: "DIVISIÓN DE SALUD" },
      { texto: datos.membrete_linea3, negrita: true },
    ],
    textos,
    titulo: `Acta ${datos.folio}`,
    autor: "Revisión por pares",
    asunto: `Acta de revisión por pares del capítulo ${datos.capitulo.numero}`,
    creador: "Plataforma CEICS-CUTLAJO — módulo de revisión por pares",
  });
  const { regular, bold } = fonts;

  const firma = await doc.embedPng(firma_png);
  const qrDataUrl = await QRCode.toDataURL(datos.verificacion.url, {
    margin: 1,
    width: 240,
    errorCorrectionLevel: "M",
  });
  const qr = await doc.embedPng(
    Buffer.from(qrDataUrl.replace(/^data:image\/png;base64,/, ""), "base64"),
  );

  // ----- 1. Folio y fecha -----
  drawLineas(s, [`Acta No. ${datos.folio}`], bold, TAM, { align: "right" });
  drawLineas(
    s,
    [`Tlajomulco de Zúñiga, Jalisco, a ${datos.fecha_emision_larga}.`],
    regular,
    TAM,
    { align: "right" },
  );
  moveDown(s, 16);

  // ----- 2. Título -----
  drawLineas(s, ["ACTA DE REVISIÓN POR PARES"], bold, 13, { align: "center" });
  moveDown(s, 12);

  // ----- 3. Antecedente -----
  drawParrafo(
    s,
    `En el marco de la revisión por pares de la obra «${datos.obra_titulo}», quien suscribe hace constar que revisó el capítulo que se identifica a continuación y emite el dictamen correspondiente.`,
    regular,
    TAM,
  );
  moveDown(s, 10);

  // ----- 4. Identificación -----
  dibujarCajaIdent(
    s,
    [
      { etq: "Obra: ", val: datos.obra_titulo },
      {
        etq: "Capítulo: ",
        val: `${datos.capitulo.numero}. ${datos.capitulo.titulo}`,
      },
      { etq: "Versión revisada: ", val: datos.capitulo.version },
      { etq: "Revisor(a) par: ", val: datos.revisor.nombre },
      { etq: "Código UDG: ", val: datos.revisor.codigo_udg },
      { etq: "Adscripción: ", val: datos.revisor.adscripcion },
      { etq: "Fecha de la revisión: ", val: datos.fecha_emision_larga },
    ],
    fonts,
    10.5,
  );

  // ----- 5. Dictamen -----
  titulo(s, "DICTAMEN", fonts);
  moveDown(s, 3);
  dibujarCuadroDestacado(s, datos.dictamen, fonts);

  // ----- 6. Observaciones -----
  titulo(s, "OBSERVACIONES", fonts);
  if (datos.observaciones.length === 0) {
    drawParrafo(
      s,
      "El revisor no formuló observaciones al capítulo.",
      regular,
      TAM,
    );
  } else {
    listaObservaciones(s, datos.observaciones, fonts);
  }

  // ----- 7. Comentario general -----
  if (datos.comentario_general.trim()) {
    titulo(s, "COMENTARIO GENERAL", fonts);
    drawParrafo(s, datos.comentario_general.trim(), regular, TAM);
  }

  // ----- 8 a 10. Cierre: declaración, firma y folio de verificación -----
  // Todo el cierre va en una misma página: lo que se declara, quién lo firma
  // y cómo se verifica no se separan (y no queda una hoja con solo el código).
  const caja = ajustarEnCaja(firma.width, firma.height, mm(62), mm(24));
  const qrSize = mm(30);
  const declaracion = datos.declaracion.trim();
  const altoDeclaracion = declaracion
    ? 12 + altoParrafo(declaracion, regular, TAM)
    : 0;
  const lineasCierre = [
    "A T E N T A M E N T E",
    '"Piensa y Trabaja"',
    ...(datos.lema_anual.trim()
      ? wrap(`"${datos.lema_anual.trim()}"`, regular, TAM, CONTENT_W)
      : []),
    `Tlajomulco de Zúñiga, Jalisco, a ${datos.fecha_emision_larga}.`,
  ];
  const lineasPie = [
    ...datos.revisor.cargo_lineas,
    `Código UDG: ${datos.revisor.codigo_udg}`,
  ];
  const altoBloque =
    18 + // separación previa
    lineasCierre.length * INTERLINEA +
    10 + // aire sobre la firma
    caja.alto +
    INTERLINEA + // raya
    INTERLINEA + // nombre
    lineasPie.length * INTERLINEA;
  const altoVerificacion = 18 + qrSize + 6 + 9 * 1.3 * 2;
  ensureSpace(s, altoDeclaracion + altoBloque + altoVerificacion);

  if (declaracion) {
    moveDown(s, 12);
    drawParrafo(s, declaracion, regular, TAM);
  }

  moveDown(s, 18);
  drawLineas(s, [lineasCierre[0]], bold, TAM, { align: "center" });
  drawLineas(s, lineasCierre.slice(1), regular, TAM, { align: "center" });
  moveDown(s, 10);
  s.page.drawImage(firma, {
    x: (PAGE_W - caja.ancho) / 2,
    y: s.cursorY - caja.alto,
    width: caja.ancho,
    height: caja.alto,
  });
  // La raya queda apenas por debajo de la firma, como al firmar sobre ella.
  s.cursorY -= caja.alto - 6;
  drawLineas(s, ["_________________________________________"], regular, TAM, {
    align: "center",
  });
  drawLineas(s, [datos.revisor.nombre], bold, TAM, { align: "center" });
  drawLineas(s, lineasPie, regular, TAM, { align: "center" });

  // Folio de verificación
  moveDown(s, 18);
  s.page.drawImage(qr, {
    x: (PAGE_W - qrSize) / 2,
    y: s.cursorY - qrSize,
    width: qrSize,
    height: qrSize,
  });
  s.cursorY -= qrSize + 6;
  drawLineas(
    s,
    [`Folio digital de verificación: ${datos.verificacion.hash}`],
    regular,
    9,
    { align: "center" },
  );
  // La dirección puede ser más ancha que el renglón: se reduce para que quepa.
  let tamUrl = 9;
  while (
    tamUrl > 6 &&
    ancho(regular, datos.verificacion.url, tamUrl) > CONTENT_W
  ) {
    tamUrl -= 0.5;
  }
  drawLineas(s, [datos.verificacion.url], regular, tamUrl, { align: "center" });

  return terminar();
}
