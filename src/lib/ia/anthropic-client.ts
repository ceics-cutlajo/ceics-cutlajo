/**
 * Cliente Anthropic singleton para el motor IA del CEICS.
 *
 * Se instancia una sola vez por proceso (warm function en Vercel) y se reutiliza
 * en cada invocación. La key se lee de `ANTHROPIC_API_KEY` (env var configurada
 * en Vercel Production+Preview y en .env.local para desarrollo).
 */
import Anthropic from "@anthropic-ai/sdk";

let _client: Anthropic | null = null;

export function getAnthropicClient(): Anthropic {
  if (_client) return _client;
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    throw new Error(
      "ANTHROPIC_API_KEY no está configurada. Revisa Vercel env vars o app/.env.local.",
    );
  }
  // timeout < maxDuration (60s) de Vercel: si una llamada se pasa de tiempo, el
  // SDK lanza una excepción ANTES de que Vercel mate el proceso, de modo que el
  // catch del route handler corre y marca la fila como 'error' (en vez de
  // dejarla colgada en 'procesando' para siempre → spinner infinito).
  // maxRetries:1 evita que reintentos internos del SDK consuman el presupuesto
  // de 60s. Las llamadas que necesiten un límite más estricto (extracción) lo
  // pasan por-request en el 2º argumento de messages.create().
  _client = new Anthropic({ apiKey, timeout: 55_000, maxRetries: 1 });
  return _client;
}

// Extracción de protocolos: Haiku 4.5 — 14 campos estructurados con confianza y
// citas. Se cambió de Sonnet a Haiku (2026-06-09) porque Sonnet sobre el
// documento COMPLETO (~73K caracteres) rebasaba el límite de tiempo de la
// función y colgaba la extracción. Haiku genera 3-5× más rápido y procesa el
// documento entero holgadamente; como esta extracción solo PRE-LLENA el
// formulario (el investigador revisa y corrige todo en el wizard), la precisión
// de Haiku es suficiente. Si la calidad del pre-llenado decepciona, se puede
// volver a Sonnet (ahora cabe con maxDuration=120 en Vercel Pro para documentos
// de tamaño típico).
export const MODELO_EXTRACCION = "claude-haiku-4-5-20251001";
// 8192 (era 4096): el JSON de 15 campos con valores largos (resumen hasta 3000
// chars) + citas podía superar 4096 tokens y TRUNCARSE → JSON inválido. 8192 da
// holgura; el modelo solo genera lo que necesita, así que no encarece ni alenta.
export const MAX_TOKENS_EXTRACCION = 8192;

// Límites de la API de Anthropic para PDFs enviados como bloque `document`
// (visión nativa) — usados en la ruta de OCR para PDFs escaneados. Si el PDF
// los excede, NO se manda: la extracción se marca como error con un mensaje
// accionable y el investigador sube una versión con texto seleccionable.
//   - 32 MB por request (tope duro de la API).
//   - 100 páginas en modelos de 200K de contexto (Haiku 4.5 es 200K).
// El subidor ya limita a 25 MB, pero re-verificamos en la ruta por defensa.
export const MAX_BYTES_PDF_OCR = 32 * 1024 * 1024;
export const MAX_PAGINAS_PDF_OCR = 100;

// Pre-dictamen del comité (modo "a fondo"): Sonnet — mejor que Haiku para
// buscar ítem por ítem en documentos largos y razonar sobre evidencia dispersa.
// Ahora recibe TODOS los documentos del paquete (carta, delegación, CV, BPC,
// consentimiento) además de más texto del protocolo, y REACTIVA la evaluación
// por ítem (cada CHK-NNN con veredicto + observación + fuente). Es una tarea de
// razonamiento, no mecánica: Sonnet justifica mejor por qué un ítem se satisface
// (o no) citando el documento que lo sustenta. Corre en Vercel Pro con budget de
// 300s, suficiente para Sonnet sobre documentos largos.
// Sonnet 5 (2026-07-02, era Sonnet 4.6): mejor verificación ítem-por-ítem en
// documentos largos + razonamiento adaptativo (activo por defecto al omitir
// `thinking`; el bloque de razonamiento va ANTES del texto — el parser ya
// busca el bloque `text` por tipo, no por posición).
export const MODELO_PRE_DICTAMEN = "claude-sonnet-5";
// 32000 (era 16000): en Sonnet 5 el razonamiento adaptativo consume de este
// mismo tope antes de la respuesta, y su tokenizador cuenta ~30% más tokens
// por el mismo texto. 32K evita que el JSON llegue truncado. Es un tope, no
// un costo: solo se paga lo que el modelo genera.
export const MAX_TOKENS_PRE_DICTAMEN = 32000;

// Resumen de observaciones (sesión 10, Job 3): Haiku 4.5 — síntesis de los
// comentarios del comité en observaciones formales para el acta. Tarea de
// redacción acotada (1 sola llamada), cabe holgada en 60s. El resultado es un
// borrador editable que el Presidente revisa antes de emitir el acta.
export const MODELO_RESUMEN_OBSERVACIONES = "claude-haiku-4-5-20251001";
// 8192: desde que el borrador se respalda con el pre-dictamen (bdf645a) puede
// llegar a 30 observaciones de hasta 600 caracteres (~5K tokens en español);
// con 4096 el JSON se truncaría y fallaría el parseo. Es un tope, no un costo.
export const MAX_TOKENS_RESUMEN_OBSERVACIONES = 8192;
