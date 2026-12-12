import { PDFDocument, PDFString, StandardFonts, rgb } from "pdf-lib";
import * as QRCode from "qrcode";
import { fechaLarga } from "../../actas/formatos";
import { nombreConGrado } from "../reglas";
import type { DatosImpresosActa } from "../tipos";
import { sha256Hex } from "./formatos";

type CamposConstancia = Pick<DatosImpresosActa, "capitulo" | "revisor" | "obra_titulo"> & {
  folio: string;
  fecha: string;
  url: string;
};

/** La plantilla privada contiene el membrete, la obra, el lema del año y los firmantes. */
export async function generarConstancia(plantilla: Uint8Array, datos: CamposConstancia) {
  if (sha256Hex(plantilla) !== process.env.LIBRO_CONSTANCIA_SHA256)
    throw new Error("La plantilla no corresponde a la aprobada.");
  const doc = await PDFDocument.load(plantilla);
  const [p] = doc.getPages();
  if (
    doc.getPageCount() !== 1 ||
    p.getWidth() !== 792 ||
    p.getHeight() !== 612 ||
    p.getRotation().angle !== 0 ||
    p.node.Annots()?.size() ||
    doc.getSubject() !== datos.obra_titulo ||
    doc.getTitle() !== "Constancia " + datos.fecha.slice(0, 4)
  )
    throw new Error("Revisa la obra, el año y el formato de la plantilla.");

  const normal = await doc.embedFont(StandardFonts.Helvetica);
  const negrita = await doc.embedFont(StandardFonts.HelveticaBold);
  const gris = rgb(64 / 255, 72 / 255, 75 / 255);
  const oscuro = rgb(37 / 255, 44 / 255, 48 / 255);
  const petroleo = rgb(5 / 255, 79 / 255, 86 / 255);
  function centro(
    cadena: string,
    y: number,
    tam: number,
    ancho: number,
    font = normal,
    color = oscuro,
  ) {
    const text = cadena.normalize("NFC").replace(/\s+/g, " ").trim();
    const size = Math.min(tam, ancho / font.widthOfTextAtSize(text, 1));
    if (!text || size < 8) throw new Error("Texto demasiado largo para la constancia.");
    p.drawText(text, {
      font,
      color,
      size,
      x: 396 - font.widthOfTextAtSize(text, size) / 2,
      y: 612 - y,
    });
  }
  const grado = datos.revisor.grado ?? null;
  centro(
    nombreConGrado(grado, datos.revisor.nombre),
    248,
    31,
    550,
    negrita,
    rgb(104 / 255, 5 / 255, 56 / 255),
  );
  const labor =
    grado === "Dra." || grado === "Mtra."
      ? "revisora externa"
      : grado === "Dr." || grado === "Mtro."
        ? "revisor externo"
        : null;
  centro(
    labor
      ? "por su labor como " + labor + " en la evaluación por pares del"
      : "por su participación en la revisión externa por pares del",
    278,
    13.2,
    610,
  );
  centro(
    "capítulo " + datos.capitulo.numero + ", «" + datos.capitulo.titulo + "», de la obra",
    298,
    13.2,
    610,
  );
  centro(
    "Tlajomulco de Zúñiga, Jalisco, a " + fechaLarga(datos.fecha) + ".",
    442,
    10.8,
    610,
    normal,
    gris,
  );

  // Módulos vectoriales, tres píxeles por módulo a 120 ppp para el dominio
  // del sitio. Los laterales quedan blancos y no se rasteriza el código.
  const { modules } = QRCode.create(datos.url, { errorCorrectionLevel: "M" });
  const lado = modules.size;
  const paso = Math.min(1.8, 74 / lado);
  const tinta = rgb(7 / 255, 29 / 255, 33 / 255);
  for (let i = 0; i < lado; i++) {
    for (let j = 0; j < lado; ) {
      if (!modules.get(i, j)) {
        j++;
        continue;
      }
      const inicio = j;
      while (j < lado && modules.get(i, j)) j++;
      p.drawRectangle({
        x: 396 + (inicio - lado / 2) * paso,
        y: 122.5 + (lado / 2 - i - 1) * paso,
        width: (j - inicio) * paso + 0.02,
        height: paso + 0.02,
        color: tinta,
      });
    }
  }
  centro("Verificar constancia", 537.5, 9.1, 94, normal, petroleo);
  centro(datos.folio, 551.6, 8.6, 94, negrita, gris);
  const enlace = doc.context.obj({
    Type: "Annot",
    Subtype: "Link",
    Rect: [349, 57, 443, 161],
    Border: [0, 0, 0],
    A: { Type: "Action", S: "URI", URI: PDFString.of(datos.url) },
  });
  p.node.addAnnot(doc.context.register(enlace));
  doc.setTitle("Constancia de revisión por pares · " + datos.folio);
  return doc.save();
}
