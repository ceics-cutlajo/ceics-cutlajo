/**
 * Aviso al comité de que hay un protocolo por evaluar.
 *
 * Se dispara cuando el investigador hace clic en "Enviar al CEICS", justo
 * después del acuse de recibo al IP. Notifica a TODOS los miembros del comité,
 * con los datos esenciales y el enlace directo a la vista de comité.
 *
 * Tres variantes según la modalidad de la ronda (`tipoRonda`):
 *   - inicial: llegó un protocolo nuevo.
 *   - reevaluacion: el investigador reenvió el protocolo corregido tras un
 *     acta CONDICIONADO A MODIFICACIONES MAYORES; se evalúa de nuevo.
 *   - verificacion_menores: el investigador envió las correcciones a las
 *     observaciones menores; el comité solo verifica que se atendieron.
 * En las dos últimas el correo lista las observaciones del acta previa, para
 * que quede claro QUÉ hay que comprobar.
 *
 * Se envía un correo por miembro (un destinatario por llamada). Mismo patrón
 * fail-soft que los otros notificadores: si Resend falla, se loggea pero NO se
 * revierte el cambio de estado del protocolo.
 */
import { EMAIL_COLORES } from "./colores";
import { asuntoAvisoComite, type TipoRonda } from "@/lib/reevaluacion/reglas";

const RESEND_API_URL = "https://api.resend.com/emails";
const RESEND_FROM_DEFAULT = "CEICS CUTLAJO <dictamenes@ceics-cutlajo.com>";
const BASE_URL_PUBLICO = "https://ceics-cutlajo.com";

export type NotificacionComiteSometimientoInput = {
  protocoloId: string;
  claveProtocolo: string | null;
  tituloProtocolo: string;
  ipNombre: string;
  coInvestigadores: string[];
  area?: string;
  tipoInvestigacion?: string;
  riesgo?: string;
  destinatarioEmail: string;
  destinatarioNombre: string;
  /** Ronda de evaluación que se abre (1 = sometimiento inicial). */
  ronda?: number;
  /** Modalidad de la ronda; por omisión, "inicial". */
  tipoRonda?: TipoRonda;
  /** Observaciones del acta previa que el investigador debía atender. */
  observacionesPrevias?: string[];
  /** Número de oficio del acta que planteó esas observaciones. */
  oficioPrevio?: string | null;
};

type Textos = {
  eyebrow: string;
  titulo: string;
  intro: string;
  instruccion: string;
  boton: string;
  nota: string;
};

function textosDe(i: NotificacionComiteSometimientoInput): Textos {
  const tipo = i.tipoRonda ?? "inicial";
  const ronda = i.ronda ?? 1;
  const oficio = i.oficioPrevio ? ` en el oficio ${i.oficioPrevio}` : "";
  if (tipo === "verificacion_menores") {
    return {
      eyebrow: `Verificación de observaciones · ronda ${ronda} · CEICS CUTLAJO`,
      titulo: "Correcciones listas para tu verificación",
      intro: `El Investigador Principal envió las correcciones a las observaciones menores que el comité señaló${oficio}. Te pedimos verificar, observación por observación, si quedaron atendidas y dar tu conformidad. No es necesario repetir la evaluación completa del protocolo.`,
      instruccion:
        "En el expediente encontrarás cada observación, la versión corregida de los documentos y el formulario de verificación:",
      boton: "Verificar observaciones →",
      nota: "Con la verificación del comité, la Presidencia emitirá el acta final de esta ronda.",
    };
  }
  if (tipo === "reevaluacion") {
    return {
      eyebrow: `Re-evaluación · ronda ${ronda} · CEICS CUTLAJO`,
      titulo: "Protocolo corregido para re-evaluación",
      intro: `El Investigador Principal reenvió el protocolo con las correcciones que el comité solicitó${oficio}. Corresponde evaluarlo de nuevo (ronda ${ronda}) y comprobar que cada observación haya sido atendida.`,
      instruccion:
        "Al abrir el expediente se genera el análisis previo de la nueva versión (tarda de 1 a 5 minutos); en cuanto termina se abre la votación:",
      boton: "Revisar versión corregida →",
      nota: "Tu voto de la ronda anterior se conserva como historial; esta ronda requiere un voto nuevo.",
    };
  }
  return {
    eyebrow: "Nuevo protocolo · CEICS CUTLAJO",
    titulo: "Protocolo sometido a evaluación",
    intro:
      "Ha llegado un nuevo protocolo al Comité de Ética en Investigación en Ciencias de la Salud (CEICS) del Centro Universitario de Tlajomulco para su evaluación.",
    instruccion:
      "Puedes revisar el protocolo en la plataforma y, cuando se abra la votación, emitir tu voto si no tienes conflicto de interés:",
    boton: "Revisar protocolo →",
    nota: "Este aviso se genera automáticamente al someterse un protocolo. El dictamen oficial se emitirá conforme a la Ley General de Salud, NOM-012-SSA3-2012 y la Declaración de Helsinki.",
  };
}

export async function notificarComiteSometimiento(
  input: NotificacionComiteSometimientoInput,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) {
    console.log(
      "[notificarComiteSometimiento] RESEND_API_KEY no configurada — omitiendo envío real",
      { protocoloId: input.protocoloId, destinatarioEmail: input.destinatarioEmail },
    );
    return { ok: true };
  }

  const from = process.env.RESEND_FROM ?? RESEND_FROM_DEFAULT;
  const overrideTo = process.env.RESEND_OVERRIDE_TO?.trim();
  const destinatario =
    overrideTo && overrideTo.length > 0 ? overrideTo : input.destinatarioEmail;
  const claveTxt = input.claveProtocolo ?? "(clave pendiente)";
  const subject = asuntoAvisoComite({
    clave: claveTxt,
    ronda: input.ronda ?? 1,
    tipoRonda: input.tipoRonda ?? "inicial",
  });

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
        "[notificarComiteSometimiento] Resend respondió error",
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
    console.error("[notificarComiteSometimiento] excepción:", msg);
    return { ok: false, error: msg };
  }
}

function construirTexto(i: NotificacionComiteSometimientoInput): string {
  const link = `${BASE_URL_PUBLICO}/comite/protocolo/${i.protocoloId}`;
  const claveTxt = i.claveProtocolo ?? "(clave pendiente)";
  const t = textosDe(i);
  const lineas: string[] = [
    `Estimado/a ${i.destinatarioNombre},`,
    ``,
    t.intro,
    ``,
    `   Clave: ${claveTxt}`,
    `   Título: ${i.tituloProtocolo}`,
    `   Investigador Principal: ${i.ipNombre}`,
  ];

  if (i.coInvestigadores.length > 0) {
    lineas.push(`   Co-investigadores:`);
    for (const co of i.coInvestigadores) {
      lineas.push(`      - ${co}`);
    }
  }

  if (i.area) lineas.push(`   Área de conocimiento: ${i.area}`);
  if (i.tipoInvestigacion) lineas.push(`   Tipo de investigación: ${i.tipoInvestigacion}`);
  if (i.riesgo) lineas.push(`   Clasificación de riesgo: ${i.riesgo}`);

  const obs = i.observacionesPrevias ?? [];
  if (obs.length > 0) {
    lineas.push(``, `Observaciones a verificar:`);
    obs.forEach((o, idx) => lineas.push(`   ${idx + 1}. ${o}`));
  }

  lineas.push(
    ``,
    t.instruccion,
    link,
    ``,
    t.nota,
    ``,
    `— Sistema CEICS CUTLAJO`,
    `   División Salud · Centro Universitario de Tlajomulco · Universidad de Guadalajara`,
  );

  return lineas.join("\n");
}

function construirHtml(i: NotificacionComiteSometimientoInput): string {
  const link = `${BASE_URL_PUBLICO}/comite/protocolo/${i.protocoloId}`;
  const claveTxt = i.claveProtocolo ?? "(clave pendiente)";

  const coInvHtml =
    i.coInvestigadores.length > 0
      ? `
      <div class="label">Co-investigadores</div>
      <div class="value">${i.coInvestigadores.map((c) => escapeHtml(c)).join("<br>")}</div>`
      : "";

  const areaHtml = i.area
    ? `
      <div class="label">Área de conocimiento</div>
      <div class="value">${escapeHtml(i.area)}</div>`
    : "";

  const tipoHtml = i.tipoInvestigacion
    ? `
      <div class="label">Tipo de investigación</div>
      <div class="value">${escapeHtml(i.tipoInvestigacion)}</div>`
    : "";

  const riesgoHtml = i.riesgo
    ? `
      <div class="label">Clasificación de riesgo</div>
      <div class="value">${escapeHtml(i.riesgo)}</div>`
    : "";

  const t = textosDe(i);
  const obs = i.observacionesPrevias ?? [];
  const obsHtml =
    obs.length > 0
      ? `
    <p style="margin:18px 0 6px 0;font-weight:600;">Observaciones a verificar</p>
    <ol style="margin:0 0 14px 0;padding-left:20px;font-size:14px;line-height:1.55;">
      ${obs.map((o) => `<li style="margin-bottom:6px;">${escapeHtml(o)}</li>`).join("")}
    </ol>`
      : "";

  return `
<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="utf-8">
<style>
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: ${EMAIL_COLORES.texto}; background: ${EMAIL_COLORES.fondo}; margin: 0; padding: 24px; }
  .wrap { max-width: 600px; margin: 0 auto; background: white; border-radius: 8px; overflow: hidden; box-shadow: 0 2px 8px rgba(0,0,0,0.06); }
  .header { background: ${EMAIL_COLORES.encabezado}; padding: 24px; }
  .header .eyebrow { color: ${EMAIL_COLORES.eyebrow}; text-transform: uppercase; letter-spacing: 0.16em; font-size: 11px; font-weight: 600; margin: 0 0 4px 0; }
  .header h1 { color: white; font-size: 22px; font-weight: 700; margin: 0; line-height: 1.3; }
  .accent { height: 4px; background: ${EMAIL_COLORES.franja}; }
  .body { padding: 28px 24px; line-height: 1.6; }
  .body p { margin: 0 0 14px 0; }
  .data { background: ${EMAIL_COLORES.fondo}; border-left: 3px solid ${EMAIL_COLORES.franja}; padding: 14px 16px; margin: 18px 0; font-size: 14px; }
  .data .label { color: ${EMAIL_COLORES.textoSuave}; font-size: 11px; text-transform: uppercase; letter-spacing: 0.08em; margin-bottom: 2px; }
  .data .value { color: ${EMAIL_COLORES.texto}; font-weight: 600; margin-bottom: 10px; }
  .data .value:last-child { margin-bottom: 0; }
  .cta { display: inline-block; background: ${EMAIL_COLORES.cta}; color: white; text-decoration: none; padding: 12px 22px; border-radius: 6px; font-weight: 600; margin: 8px 0 18px 0; }
  .footer { background: ${EMAIL_COLORES.footerFondo}; padding: 16px 24px; font-size: 12px; color: ${EMAIL_COLORES.textoSuave}; text-align: center; border-top: 1px solid ${EMAIL_COLORES.bordeSuave}; }
  .nota { font-size: 13px; color: ${EMAIL_COLORES.textoSuave}; font-style: italic; margin-top: 18px; }
</style>
</head>
<body>
<div class="wrap">
  <div class="header">
    <p class="eyebrow">${escapeHtml(t.eyebrow)}</p>
    <h1>${escapeHtml(t.titulo)}</h1>
  </div>
  <div class="accent"></div>
  <div class="body">
    <p>Estimado/a <strong>${escapeHtml(i.destinatarioNombre)}</strong>,</p>
    <p>${escapeHtml(t.intro)}</p>
    <div class="data">
      <div class="label">Clave</div>
      <div class="value">${escapeHtml(claveTxt)}</div>
      <div class="label">Título</div>
      <div class="value">${escapeHtml(i.tituloProtocolo)}</div>
      <div class="label">Investigador Principal</div>
      <div class="value">${escapeHtml(i.ipNombre)}</div>${coInvHtml}${areaHtml}${tipoHtml}${riesgoHtml}
    </div>
${obsHtml}
    <p>${escapeHtml(t.instruccion)}</p>
    <p><a href="${link}" style="display:inline-block;background:${EMAIL_COLORES.cta};color:#ffffff !important;text-decoration:none;padding:12px 22px;border-radius:6px;font-weight:600;margin:8px 0 18px 0;"><span style="color:#ffffff !important;text-decoration:none;">${escapeHtml(t.boton)}</span></a></p>
    <p class="nota">${escapeHtml(t.nota)}</p>
  </div>
  <div class="footer">
    Sistema CEICS CUTLAJO · División Salud · Centro Universitario de Tlajomulco · Universidad de Guadalajara
  </div>
</div>
</body>
</html>
`.trim();
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
