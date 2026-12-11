/**
 * Envío del acta al Investigador Principal cuando el Presidente emite el
 * dictamen final. Adjunta SOLO el PDF (ADR-012: el acta no circula en
 * formatos editables).
 *
 * Mismo patrón fail-soft que `notificar-presidente`: si falla el envío se
 * loggea, pero la emisión del acta NO debe revertirse.
 */
import { EMAIL_COLORES } from "./colores";

const RESEND_API_URL = "https://api.resend.com/emails";
const RESEND_FROM_DEFAULT = "CEICS CUTLAJO <dictamenes@ceics-cutlajo.com>";
const BASE_URL_PUBLICO = "https://ceics-cutlajo.com";

export type NotificacionInvestigadorInput = {
  protocoloId: string;
  claveProtocolo: string;
  tituloProtocolo: string;
  ipNombre: string;
  ipEmail: string;
  resolucion: string;
  numeroOficio: string;
  vigenciaMeses: number;
  fechaVencimientoLarga: string;
  observaciones: string[];
  pdfBase64: string;
  pdfNombreArchivo: string;
};

export async function notificarInvestigador(
  input: NotificacionInvestigadorInput,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) {
    console.log(
      "[notificarInvestigador] RESEND_API_KEY no configurada — omitiendo envío real",
      { protocoloId: input.protocoloId, ipEmail: input.ipEmail },
    );
    return { ok: true };
  }

  const from = process.env.RESEND_FROM ?? RESEND_FROM_DEFAULT;
  const overrideTo = process.env.RESEND_OVERRIDE_TO?.trim();
  const destinatario = overrideTo && overrideTo.length > 0 ? overrideTo : input.ipEmail;
  const subject = `Dictamen de tu protocolo ${input.claveProtocolo} — ${input.numeroOficio}`;

  try {
    const r = await fetch(RESEND_API_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        from,
        to: [destinatario],
        subject,
        html: construirHtml(input),
        text: construirTexto(input),
        attachments: [
          {
            filename: input.pdfNombreArchivo,
            content: input.pdfBase64,
          },
        ],
      }),
    });

    if (!r.ok) {
      const body = await r.text().catch(() => "");
      console.error("[notificarInvestigador] Resend respondió error", r.status, body);
      return {
        ok: false,
        error: `Resend HTTP ${r.status}: ${body.slice(0, 200) || r.statusText}`,
      };
    }
    return { ok: true };
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Error desconocido al enviar email";
    console.error("[notificarInvestigador] excepción:", msg);
    return { ok: false, error: msg };
  }
}

function colorResolucion(res: string): string {
  if (res === "APROBADO") return EMAIL_COLORES.exito;
  if (res === "APROBADO CON OBSERVACIONES MENORES") return EMAIL_COLORES.advertencia;
  if (res === "CONDICIONADO A MODIFICACIONES MAYORES") return EMAIL_COLORES.advertencia;
  return EMAIL_COLORES.error;
}

/**
 * "Qué sigue" según la resolución: el correo del dictamen debe decirle al
 * investigador qué hacer, no solo qué se resolvió. (Antes un acta con
 * observaciones llegaba sin indicar cómo ni dónde responderlas.)
 */
function queSigue(resolucion: string): {
  encabezado: string;
  titulo: string;
  texto: string;
  boton: string;
} {
  switch (resolucion) {
    case "APROBADO CON OBSERVACIONES MENORES":
      return {
        encabezado: "Dictamen de tu protocolo",
        titulo: "Qué sigue",
        texto:
          "Tu protocolo fue aprobado con observaciones menores. Entra a tu expediente en la plataforma, atiende cada observación (actualiza los documentos que correspondan) y envía tus correcciones. El CEICS verificará que quedaron atendidas y emitirá el acta final.",
        boton: "Atender observaciones",
      };
    case "CONDICIONADO A MODIFICACIONES MAYORES":
      return {
        encabezado: "Dictamen de tu protocolo",
        titulo: "Qué sigue",
        texto:
          "La aprobación quedó condicionada a modificaciones. Entra a tu expediente en la plataforma, corrige el protocolo conforme a cada observación, sube la versión corregida de los documentos y reenvíalo. El comité lo evaluará de nuevo.",
        boton: "Corregir y reenviar",
      };
    case "NO APROBADO":
      return {
        encabezado: "Dictamen final de tu protocolo",
        titulo: "Qué sigue",
        texto:
          "El protocolo no fue aprobado. En el acta adjunta encontrarás los motivos. Si lo consideras pertinente, puedes someter un nuevo protocolo que atienda lo señalado.",
        boton: "Ver protocolo",
      };
    default:
      return {
        encabezado: "Dictamen final de tu protocolo",
        titulo: "Qué sigue",
        texto:
          "Tu protocolo quedó aprobado. Conserva el acta adjunta: es el documento oficial del dictamen. Toma nota de la vigencia; si la investigación continuará después de esa fecha, solicita la renovación con anticipación.",
        boton: "Ver protocolo",
      };
  }
}

function construirTexto(i: NotificacionInvestigadorInput): string {
  const link = `${BASE_URL_PUBLICO}/protocolo/${i.protocoloId}`;
  const obsTexto =
    i.observaciones.length > 0
      ? "\nObservaciones que deberás atender:\n" +
        i.observaciones.map((o, idx) => `  ${idx + 1}. ${o}`).join("\n") +
        "\n"
      : "\n";
  return [
    `Estimado/a ${i.ipNombre},`,
    ``,
    `El Comité de Ética en Investigación en Ciencias de la Salud (CEICS) del Centro Universitario de Tlajomulco ha emitido el dictamen de tu protocolo:`,
    ``,
    `   Clave: ${i.claveProtocolo}`,
    `   Título: ${i.tituloProtocolo}`,
    `   Número de oficio: ${i.numeroOficio}`,
    ``,
    `Resolución: ${i.resolucion}`,
    `Vigencia del dictamen: ${i.vigenciaMeses} meses (hasta ${i.fechaVencimientoLarga}).`,
    obsTexto,
    `${queSigue(i.resolucion).titulo}: ${queSigue(i.resolucion).texto}`,
    ``,
    `Encuentras el acta oficial adjunta en formato PDF. Tu expediente en la plataforma:`,
    link,
    ``,
    `— Sistema CEICS CUTLAJO`,
    `Comité de Ética en Investigación en Ciencias de la Salud`,
    `División de Salud · CUTLAJOMULCO · Universidad de Guadalajara`,
  ].join("\n");
}

function construirHtml(i: NotificacionInvestigadorInput): string {
  const link = `${BASE_URL_PUBLICO}/protocolo/${i.protocoloId}`;
  const color = colorResolucion(i.resolucion);
  const sigue = queSigue(i.resolucion);
  const obsHtml =
    i.observaciones.length > 0
      ? `<div style="margin:16px 0;padding:14px 16px;background:${EMAIL_COLORES.advertenciaSoft};border-left:4px solid ${EMAIL_COLORES.advertencia};border-radius:6px;">
          <div style="font-size:12px;color:${EMAIL_COLORES.textoSuave};text-transform:uppercase;letter-spacing:0.08em;margin-bottom:6px;">Observaciones a atender</div>
          <ol style="margin:6px 0 0 18px;padding:0;font-size:13px;line-height:1.55;">
            ${i.observaciones.map((o) => `<li style="margin:4px 0;">${escapeHtml(o)}</li>`).join("")}
          </ol>
        </div>`
      : "";

  return `<!doctype html>
<html lang="es">
<body style="margin:0;padding:0;background:${EMAIL_COLORES.fondo};font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;color:${EMAIL_COLORES.texto};">
  <div style="max-width:560px;margin:32px auto;background:#ffffff;border-radius:12px;overflow:hidden;box-shadow:0 2px 8px rgba(0,0,0,0.06);">
    <div style="background:${EMAIL_COLORES.encabezado};padding:24px 32px;color:#ffffff;">
      <div style="font-size:11px;letter-spacing:0.12em;text-transform:uppercase;opacity:0.85;">CEICS CUTLAJO</div>
      <div style="font-size:20px;font-weight:600;margin-top:4px;">${escapeHtml(sigue.encabezado)}</div>
    </div>
    <div style="padding:28px 32px;">
      <p style="margin:0 0 16px 0;font-size:15px;line-height:1.6;">
        Estimado/a <strong>${escapeHtml(i.ipNombre)}</strong>, el Comité de Ética en Investigación en Ciencias de la Salud (CEICS) ha emitido el dictamen de tu protocolo.
      </p>
      <table style="width:100%;border-collapse:collapse;margin:16px 0;">
        <tr>
          <td style="padding:6px 0;font-size:12px;color:${EMAIL_COLORES.textoSuave};text-transform:uppercase;letter-spacing:0.08em;width:40%;">Clave</td>
          <td style="padding:6px 0;font-size:14px;font-weight:500;">${escapeHtml(i.claveProtocolo)}</td>
        </tr>
        <tr>
          <td style="padding:6px 0;font-size:12px;color:${EMAIL_COLORES.textoSuave};text-transform:uppercase;letter-spacing:0.08em;">Título</td>
          <td style="padding:6px 0;font-size:14px;">${escapeHtml(i.tituloProtocolo)}</td>
        </tr>
        <tr>
          <td style="padding:6px 0;font-size:12px;color:${EMAIL_COLORES.textoSuave};text-transform:uppercase;letter-spacing:0.08em;">Número de oficio</td>
          <td style="padding:6px 0;font-size:14px;font-family:'SF Mono',Menlo,monospace;">${escapeHtml(i.numeroOficio)}</td>
        </tr>
      </table>
      <div style="margin:20px 0;padding:14px 16px;background:${EMAIL_COLORES.fondo};border-left:4px solid ${color};border-radius:6px;">
        <div style="font-size:11px;color:${EMAIL_COLORES.textoSuave};text-transform:uppercase;letter-spacing:0.08em;margin-bottom:4px;">Resolución</div>
        <div style="font-size:18px;font-weight:600;color:${color};">${escapeHtml(i.resolucion)}</div>
        <div style="font-size:13px;color:${EMAIL_COLORES.textoSuave};margin-top:6px;">Vigencia: ${i.vigenciaMeses} meses (hasta ${escapeHtml(i.fechaVencimientoLarga)}).</div>
      </div>
      ${obsHtml}
      <div style="margin:16px 0;padding:14px 16px;background:${EMAIL_COLORES.panelFondo};border-left:4px solid ${EMAIL_COLORES.panelBorde};border-radius:6px;">
        <div style="font-size:12px;color:${EMAIL_COLORES.textoSuave};text-transform:uppercase;letter-spacing:0.08em;margin-bottom:6px;">${escapeHtml(sigue.titulo)}</div>
        <div style="font-size:14px;line-height:1.6;">${escapeHtml(sigue.texto)}</div>
      </div>
      <p style="margin:24px 0 16px 0;font-size:14px;line-height:1.6;">
        El acta oficial está adjunta a este correo en formato <strong>PDF</strong>. Tu expediente en la plataforma:
      </p>
      <div style="text-align:center;margin:24px 0 8px 0;">
        <a href="${link}" style="display:inline-block;background:${EMAIL_COLORES.cta};color:#ffffff;text-decoration:none;padding:12px 28px;border-radius:8px;font-size:15px;font-weight:500;">
          ${escapeHtml(sigue.boton)}
        </a>
      </div>
    </div>
    <div style="padding:18px 32px;background:${EMAIL_COLORES.footerFondo};border-top:1px solid ${EMAIL_COLORES.bordeSuave};font-size:11px;color:${EMAIL_COLORES.textoSuave};line-height:1.5;">
      Sistema CEICS CUTLAJO — Comité de Ética en Investigación en Ciencias de la Salud<br>
      División de Salud · CUTLAJOMULCO · Universidad de Guadalajara
    </div>
  </div>
</body>
</html>`;
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
