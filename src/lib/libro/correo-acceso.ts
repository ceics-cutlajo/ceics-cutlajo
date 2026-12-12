/**
 * Envío del correo con el enlace de acceso a la revisión por pares.
 *
 * Integración directa con Resend (sin SDK), igual que los avisos del comité.
 * Sin `RESEND_API_KEY` (entorno local) no se envía nada y se informa así.
 * El enlace es una llave de entrada: NUNCA se escribe en la bitácora.
 */
import { enviarConReintento } from "@/lib/email/throttle";
import { construirCorreoAcceso } from "./correo-acceso-texto";

const RESEND_API_URL = "https://api.resend.com/emails";
const RESEND_FROM_DEFAULT = "CEICS CUTLAJO <dictamenes@ceics-cutlajo.com>";

export type ResultadoCorreoAcceso =
  | { ok: true; enviado: boolean }
  | { ok: false; error: string };

export async function enviarCorreoAcceso(o: {
  para: string;
  enlace: string;
  tituloObra: string;
  invitacion?: boolean;
}): Promise<ResultadoCorreoAcceso> {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) {
    console.log(
      "[libro/correo-acceso] RESEND_API_KEY no configurada — se omite el envío real",
    );
    return { ok: true, enviado: false };
  }

  // El enlace es una llave de entrada a la cuenta de `o.para`: jamás se envía
  // a otro buzón. Si el desvío de pruebas de los avisos del comité está
  // activo (`RESEND_OVERRIDE_TO`), este correo no sale.
  if ((process.env.RESEND_OVERRIDE_TO ?? "").trim().length > 0) {
    console.error(
      "[libro/correo-acceso] RESEND_OVERRIDE_TO está activo: el enlace de acceso no se envía a un buzón distinto del solicitante",
    );
    return { ok: false, error: "Desvío de correos activo" };
  }

  const from = process.env.RESEND_FROM ?? RESEND_FROM_DEFAULT;
  const destinatario = o.para;
  const correo = construirCorreoAcceso({
    enlace: o.enlace,
    tituloObra: o.tituloObra,
    invitacion: o.invitacion,
  });

  const r = await enviarConReintento(async () => {
    try {
      const respuesta = await fetch(RESEND_API_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          from,
          to: [destinatario],
          subject: correo.asunto,
          html: correo.html,
          text: correo.texto,
        }),
      });
      if (!respuesta.ok) {
        const cuerpo = await respuesta.text().catch(() => "");
        return {
          ok: false as const,
          error: `Resend HTTP ${respuesta.status}: ${cuerpo.slice(0, 200) || respuesta.statusText}`,
        };
      }
      return { ok: true as const };
    } catch (e) {
      return {
        ok: false as const,
        error: e instanceof Error ? e.message : "Error desconocido al enviar",
      };
    }
  });

  if (!r.ok) {
    console.error("[libro/correo-acceso] no se pudo enviar:", r.error);
    return r;
  }
  return { ok: true, enviado: true };
}
