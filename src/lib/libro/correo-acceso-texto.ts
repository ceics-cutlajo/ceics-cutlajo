/**
 * Texto del correo con el enlace de acceso a la revisión por pares.
 * Módulo puro (se prueba solo). El envío está en `correo-acceso.ts`.
 *
 * Es un correo del LIBRO: no menciona al comité de ética, aunque salga por el
 * mismo servicio y dominio.
 */
import { EMAIL_COLORES } from "../email/colores";

export type CorreoAcceso = { asunto: string; texto: string; html: string };

/** Conserva el buzón verificado y da al libro su propio nombre visible. */
export function remitenteLibro(configurado?: string): string {
  const correo = configurado?.match(/^(?:[^<>\r\n]*<([^<>]+)>|([^<>]+))$/);
  const direccion = (correo?.[1] ?? correo?.[2] ?? "").trim();
  const buzon = /^[\w.+-]+@[\w.-]+\.[a-z]+$/i.test(direccion)
    ? direccion
    : "dictamenes@ceics-cutlajo.com";
  return `Revisión por pares · Departamento de Clínicas <${buzon}>`;
}

export function construirCorreoAcceso(o: {
  enlace: string;
  tituloObra: string;
  invitacion?: boolean;
}): CorreoAcceso {
  const asunto = o.invitacion ? "Invitación a la revisión externa por pares" : "Su acceso a la revisión por pares";
  const invitacion = "La editorial ha solicitado una revisión por pares. Agradecemos su colaboración como revisor externo. Su aceptación solo se registrará al pulsar «Aceptar invitación y entrar» en la plataforma.";
  const texto = [
    "Estimado(a) revisor(a):",
    "",
    `Recibimos una solicitud de acceso a la revisión por pares de la obra «${o.tituloObra}» con este correo institucional.`,
    "",
    o.invitacion ? invitacion : "Para confirmar su correo y entrar, abra este enlace:",
    o.enlace,
    "",
    "El enlace es personal, sirve una sola vez y vence en poco tiempo. Si venció, solicite otro desde la misma página de acceso.",
    "",
    "Si usted no solicitó este acceso, puede ignorar este mensaje.",
    "",
    "— Coordinación de la revisión por pares",
    "Departamento de Clínicas · División de Salud · CUTlajomulco · Universidad de Guadalajara",
  ].join("\n");

  const html = `<!doctype html>
<html lang="es">
<body style="margin:0;padding:0;background:${EMAIL_COLORES.fondo};font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;color:${EMAIL_COLORES.texto};">
  <div style="max-width:560px;margin:32px auto;background:#ffffff;border-radius:12px;overflow:hidden;box-shadow:0 2px 8px rgba(0,0,0,0.06);">
    <div style="background:${EMAIL_COLORES.encabezado};padding:24px 32px;color:#ffffff;">
      <div style="font-size:11px;letter-spacing:0.12em;text-transform:uppercase;opacity:0.85;">Revisión por pares</div>
      <div style="font-size:20px;font-weight:600;margin-top:4px;">${o.invitacion ? "Invitación a revisar la obra" : "Confirme su acceso"}</div>
    </div>
    <div style="padding:28px 32px;">
      <p style="margin:0 0 16px 0;font-size:15px;line-height:1.6;">
        Estimado(a) revisor(a): recibimos una solicitud de acceso a la revisión por pares de la obra
        <strong>«${escapeHtml(o.tituloObra)}»</strong> con este correo institucional.
      </p>
      ${o.invitacion ? `<p style="font-size:15px;line-height:1.6;">${invitacion}</p>` : ""}
      <div style="text-align:center;margin:28px 0 20px 0;">
        <a href="${escapeHtml(o.enlace)}" style="display:inline-block;background:${EMAIL_COLORES.cta};color:#ffffff;text-decoration:none;padding:12px 28px;border-radius:8px;font-size:15px;font-weight:500;">
          ${o.invitacion ? "Ver invitación" : "Confirmar mi correo y entrar"}
        </a>
      </div>
      <p style="margin:0 0 12px 0;font-size:13px;color:${EMAIL_COLORES.textoSuave};line-height:1.6;">
        El enlace es personal, sirve una sola vez y vence en poco tiempo. Si venció, solicite otro desde la misma página de acceso.
      </p>
      <p style="margin:0;font-size:13px;color:${EMAIL_COLORES.textoSuave};line-height:1.6;">
        Si usted no solicitó este acceso, puede ignorar este mensaje.
      </p>
    </div>
    <div style="padding:18px 32px;background:${EMAIL_COLORES.footerFondo};border-top:1px solid ${EMAIL_COLORES.bordeSuave};font-size:11px;color:${EMAIL_COLORES.textoSuave};line-height:1.5;">
      Coordinación de la revisión por pares<br>
      Departamento de Clínicas · División de Salud · CUTlajomulco · Universidad de Guadalajara
    </div>
  </div>
</body>
</html>`;

  return { asunto, texto, html };
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
