/**
 * Texto del documento principal ("Formato de protocolo") que debe leer la IA
 * al generar el pre-dictamen de la ronda en curso.
 *
 * Por qué existe: el pre-dictamen tomaba SIEMPRE el texto guardado por la
 * extracción inicial (`extracciones_ia.texto_fuente`). Consecuencias:
 *   - En la ronda 2 la IA evaluaba el documento viejo, no el corregido.
 *   - Si el investigador reemplazaba el archivo antes de enviar, igual.
 *   - En protocolos capturados a mano (sin extracción) la IA nunca leía el
 *     documento principal.
 * Aquí se decide la fuente correcta y, si hace falta, se lee el archivo
 * vigente desde Storage.
 */
import type { createAdminClient } from "@/lib/supabase/admin";
import { extraerTextoDeBuffer } from "@/lib/protocolos/extraccion";
import { elegirFuenteTexto } from "@/lib/reevaluacion/reglas";

type AdminClient = ReturnType<typeof createAdminClient>;

const BUCKET_PROTOCOLOS = "protocolos";
const TIPO_FORMATO = "formato_protocolo";

export type TextoFuenteRonda = {
  texto: string | null;
  /** De dónde salió el texto que leerá la IA. */
  origen: "documento_vigente" | "extraccion_inicial" | "ninguno";
  /** Ronda del documento vigente (null si no hay documento principal). */
  rondaDocumento: number | null;
  /**
   * Se llena cuando NO se pudo leer el documento vigente y se usó el texto de
   * una versión anterior (o ninguno): el comité debe saberlo.
   */
  aviso: string | null;
};

export async function resolverTextoFuenteRonda(
  admin: AdminClient,
  protocoloId: string,
): Promise<TextoFuenteRonda> {
  const [{ data: doc }, { data: extraccion }] = await Promise.all([
    admin
      .from("protocolo_documentos")
      .select("storage_path, mime_type, ronda, uploaded_at")
      .eq("protocolo_id", protocoloId)
      .eq("tipo_documento_id", TIPO_FORMATO)
      .order("ronda", { ascending: false })
      .order("uploaded_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
    admin
      .from("extracciones_ia")
      .select("texto_fuente, created_at")
      .eq("protocolo_id", protocoloId)
      .eq("estado", "completado")
      .order("completed_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);

  const textoExtraccion =
    ((extraccion?.texto_fuente as string | null) ?? "").trim() || null;
  const rondaDocumento = doc ? ((doc.ronda as number | null) ?? 1) : null;

  const fuente = elegirFuenteTexto({
    hayDocumento: !!doc,
    documentoSubidoAt: (doc?.uploaded_at as string | null) ?? null,
    hayTextoExtraccion: !!textoExtraccion,
    extraccionCreadaAt: (extraccion?.created_at as string | null) ?? null,
  });

  if (fuente === "ninguna") {
    return { texto: null, origen: "ninguno", rondaDocumento, aviso: null };
  }
  if (fuente === "extraccion") {
    return {
      texto: textoExtraccion,
      origen: "extraccion_inicial",
      rondaDocumento,
      aviso: null,
    };
  }

  // fuente === "documento": leer el archivo vigente.
  try {
    const { data: archivo } = await admin.storage
      .from(BUCKET_PROTOCOLOS)
      .download(doc!.storage_path as string);
    if (archivo) {
      const buffer = Buffer.from(await archivo.arrayBuffer());
      const { texto } = await extraerTextoDeBuffer(buffer, doc!.mime_type as string);
      if (texto && texto.trim().length > 0) {
        return {
          texto: texto.trim(),
          origen: "documento_vigente",
          rondaDocumento,
          aviso: null,
        };
      }
    }
  } catch (e) {
    console.error("[texto-fuente-ronda] no se pudo leer el documento vigente:", e);
  }

  // El documento vigente no tiene texto legible (p. ej. PDF escaneado) o no se
  // pudo descargar. Mejor el texto anterior con aviso que evaluar a ciegas.
  if (textoExtraccion) {
    return {
      texto: textoExtraccion,
      origen: "extraccion_inicial",
      rondaDocumento,
      aviso:
        "No se pudo leer el texto de la versión más reciente del Formato de protocolo (posible documento escaneado). El análisis de la IA usó el texto de la versión anterior: revise directamente el documento vigente.",
    };
  }
  return {
    texto: null,
    origen: "ninguno",
    rondaDocumento,
    aviso:
      "No se pudo leer el texto del Formato de protocolo (posible documento escaneado). El análisis de la IA se basó en los datos capturados y en los demás documentos.",
  };
}
