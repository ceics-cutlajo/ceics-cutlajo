/**
 * Envío de email al Presidente del CEICS cuando el comité cierra la votación
 * de un protocolo y el caso queda listo para dictamen final presidencial.
 *
 * Integración HTTP directa con la API de Resend (sin SDK) para mantener el
 * bundle ligero. Patrón fail-soft: si la API key no está configurada o el
 * envío falla, se loggea y se devuelve ok — el cierre del voto NO debe
 * bloquearse por un fallo de email. La idempotencia (notificacion_presidente_at)
 * la garantiza el llamador.
 *
 * Remitente: dominio propio `ceics-cutlajo.com` verificado en Resend
 * (DKIM/SPF/MX/DMARC en Cloudflare DNS desde 2026-05-12).
 */
import { EMAIL_COLORES } from "./colores";

const RESEND_API_URL = "https://api.resend.com/emails";
const RESEND_FROM_DEFAULT = "CEICS CUTLAJO <dictamenes@ceics-cutlajo.com>";
const BASE_URL_PUBLICO = "https://ceics-cutlajo.com";

export type NotificacionPresidenteInput = {
  protocoloId: string;
  claveProtocolo: string;
  tituloProtocolo: string;
  ipNombre: string;
  resumenVoto: string;
  ganador: string;
  emailPresidente: string;
  /** Ronda cuya votación cerró; desde la 2 se menciona en asunto y cuerpo. */
  ronda?: number;
  /**
   * Motivo del aviso. Por omisión, "cierre_votacion" (el comité terminó de
   * votar). "correcciones_menores": el investigador envió correcciones a
   * observaciones menores y corresponde ratificarlas (carril sin votación);
   * antes ese aviso salía con el texto de "el comité cerró la votación".
   */
  variante?: "cierre_votacion" | "correcciones_menores";
  /** Saludo cuando el destinatario no es Presidencia (firma por delegación). */
  saludo?: string;
};

function textosPresidencia(i: NotificacionPresidenteInput): {
  asunto: string;
  titulo: string;
  saludo: string;
  intro: string;
  etiquetaBloque: string;
  cierre: string;
} {
  const saludo = i.saludo ?? "Estimado/a Presidente del CEICS";
  if (i.variante === "correcciones_menores") {
    return {
      asunto: `Correcciones recibidas — protocolo ${i.claveProtocolo} listo para ratificar`,
      titulo: "Correcciones listas para ratificar",
      saludo,
      intro:
        "el Investigador Principal envió sus correcciones a las observaciones menores del siguiente protocolo:",
      etiquetaBloque: "Acción pendiente",
      cierre:
        "Por favor revisa las correcciones en la plataforma y, si proceden, ratifícalas para emitir el acta final de aprobación.",
    };
  }
  return {
    asunto: `Protocolo ${i.claveProtocolo} listo para tu dictamen presidencial${sufijoRonda(i.ronda)}`,
    titulo: "Protocolo listo para tu dictamen",
    saludo,
    intro: `el comité acaba de cerrar la votación${sufijoRonda(i.ronda)} sobre el siguiente protocolo:`,
    etiquetaBloque: "Resultado del comité",
    cierre:
      "Por favor revisa el protocolo en la plataforma y emite tu dictamen final.",
  };
}

export async function notificarPresidente(
  input: NotificacionPresidenteInput,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) {
    console.log(
      "[notificarPresidente] RESEND_API_KEY no configurada — omitiendo envío real",
      { protocoloId: input.protocoloId, emailPresidente: input.emailPresidente },
    );
    return { ok: true };
  }

  const from = process.env.RESEND_FROM ?? RESEND_FROM_DEFAULT;
  const overrideTo = process.env.RESEND_OVERRIDE_TO?.trim();
  const destinatario = overrideTo && overrideTo.length > 0
    ? overrideTo
    : input.emailPresidente;
  const subject = textosPresidencia(input).asunto;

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
      }),
    });

    if (!r.ok) {
      const body = await r.text().catch(() => "");
      console.error(
        "[notificarPresidente] Resend respondió error",
        r.status,
        body,
      );
      return {
        ok: false,
        error: `Resend HTTP ${r.status}: ${body.slice(0, 200) || r.statusText}`,
      };
    }

    return { ok: true };
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Error desconocido al enviar email";
    console.error("[notificarPresidente] excepción:", msg);
    return { ok: false, error: msg };
  }
}

const ETIQUETA_GANADOR: Record<string, string> = {
  aprobar: "Aprobar",
  aprobar_con_observaciones: "Aprobar con observaciones",
  no_aprobar: "No aprobar (devolver con observaciones)",
  abstener: "Sin voto decisivo",
};

function construirTexto(i: NotificacionPresidenteInput): string {
  const linkProtocolo = `${BASE_URL_PUBLICO}/presidencia/dictamen/${i.protocoloId}`;
  const t = textosPresidencia(i);
  return [
    `${t.saludo},`,
    ``,
    `${t.intro.charAt(0).toUpperCase()}${t.intro.slice(1)}`,
    ``,
    `   Clave: ${i.claveProtocolo}`,
    `   Título: ${i.tituloProtocolo}`,
    `   Investigador Principal: ${i.ipNombre}`,
    ``,
    `${t.etiquetaBloque}: ${ETIQUETA_GANADOR[i.ganador] ?? i.ganador}`,
    ``,
    `   ${i.resumenVoto}`,
    ``,
    t.cierre,
    linkProtocolo,
    ``,
    `— Sistema CEICS CUTLAJO`,
    `Comité de Ética en Investigación en Ciencias de la Salud`,
    `División de Salud · CUTLAJOMULCO · Universidad de Guadalajara`,
  ].join("\n");
}

function construirHtml(i: NotificacionPresidenteInput): string {
  const linkProtocolo = `${BASE_URL_PUBLICO}/presidencia/dictamen/${i.protocoloId}`;
  const etiquetaGanador = ETIQUETA_GANADOR[i.ganador] ?? i.ganador;
  const t = textosPresidencia(i);
  const colorGanador =
    i.ganador === "aprobar"
      ? EMAIL_COLORES.exito
      : i.ganador === "aprobar_con_observaciones"
        ? EMAIL_COLORES.advertencia
        : i.ganador === "no_aprobar"
          ? EMAIL_COLORES.error
          : EMAIL_COLORES.textoSuave;

  return `<!doctype html>
<html lang="es">
<body style="margin:0;padding:0;background:${EMAIL_COLORES.fondo};font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;color:${EMAIL_COLORES.texto};">
  <div style="max-width:560px;margin:32px auto;background:#ffffff;border-radius:12px;overflow:hidden;box-shadow:0 2px 8px rgba(0,0,0,0.06);">
    <div style="background:${EMAIL_COLORES.encabezado};padding:24px 32px;color:#ffffff;">
      <div style="font-size:11px;letter-spacing:0.12em;text-transform:uppercase;opacity:0.85;">CEICS CUTLAJO</div>
      <div style="font-size:20px;font-weight:600;margin-top:4px;">${escapeHtml(t.titulo)}</div>
    </div>
    <div style="padding:28px 32px;">
      <p style="margin:0 0 16px 0;font-size:15px;line-height:1.6;">
        ${escapeHtml(t.saludo)}, ${escapeHtml(t.intro)}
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
          <td style="padding:6px 0;font-size:12px;color:${EMAIL_COLORES.textoSuave};text-transform:uppercase;letter-spacing:0.08em;">Investigador Principal</td>
          <td style="padding:6px 0;font-size:14px;">${escapeHtml(i.ipNombre)}</td>
        </tr>
      </table>
      <div style="margin:20px 0;padding:14px 16px;background:${EMAIL_COLORES.fondo};border-left:4px solid ${colorGanador};border-radius:6px;">
        <div style="font-size:11px;color:${EMAIL_COLORES.textoSuave};text-transform:uppercase;letter-spacing:0.08em;margin-bottom:4px;">${escapeHtml(t.etiquetaBloque)}</div>
        <div style="font-size:16px;font-weight:600;color:${colorGanador};">${escapeHtml(etiquetaGanador)}</div>
        <div style="font-size:13px;color:${EMAIL_COLORES.textoSuave};margin-top:6px;line-height:1.5;">${escapeHtml(i.resumenVoto)}</div>
      </div>
      <p style="margin:24px 0 16px 0;font-size:14px;line-height:1.6;">
        ${escapeHtml(t.cierre)}
      </p>
      <div style="text-align:center;margin:24px 0 8px 0;">
        <a href="${linkProtocolo}" style="display:inline-block;background:${EMAIL_COLORES.cta};color:#ffffff;text-decoration:none;padding:12px 28px;border-radius:8px;font-size:15px;font-weight:500;">
          Abrir protocolo
        </a>
      </div>
      <p style="margin:16px 0 0 0;font-size:12px;color:${EMAIL_COLORES.textoSuave};text-align:center;">
        O abre este enlace en tu navegador:<br>
        <a href="${linkProtocolo}" style="color:${EMAIL_COLORES.enlace};word-break:break-all;">${linkProtocolo}</a>
      </p>
    </div>
    <div style="padding:18px 32px;background:${EMAIL_COLORES.footerFondo};border-top:1px solid ${EMAIL_COLORES.bordeSuave};font-size:11px;color:${EMAIL_COLORES.textoSuave};line-height:1.5;">
      Sistema CEICS CUTLAJO — Comité de Ética en Investigación en Ciencias de la Salud<br>
      División de Salud · CUTLAJOMULCO · Universidad de Guadalajara
    </div>
  </div>
</body>
</html>`;
}

/** " (ronda 2)" desde la segunda ronda; vacío en la primera. */
function sufijoRonda(ronda: number | undefined): string {
  return ronda && ronda > 1 ? ` (ronda ${ronda})` : "";
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
