"use client";

/**
 * Carga del PDF de un capítulo desde el navegador, en tres pasos:
 *   1. el servidor registra el capítulo y entrega un permiso de un solo uso;
 *   2. el archivo viaja directo al almacén privado (no pasa por el servidor,
 *      que no admite archivos de este tamaño);
 *   3. el servidor comprueba lo que llegó y registra la versión.
 */
import { createClient } from "@supabase/supabase-js";
import {
  confirmarSubidaAction,
  prepararSubidaAction,
} from "@/lib/libro/coordinacion-actions";
import { BUCKET_LIBRO, LIMITE_PDF_CAPITULO_BYTES } from "@/lib/libro/constantes";

export type ResultadoSubida =
  | { ok: true; version: number }
  | { ok: false; error: string };

export function parecePdf(archivo: File): boolean {
  return archivo.type === "application/pdf" || /\.pdf$/i.test(archivo.name);
}

export async function subirPdfCapitulo(o: {
  archivo: File;
  numero: number;
  titulo: string;
}): Promise<ResultadoSubida> {
  if (!parecePdf(o.archivo)) {
    return { ok: false, error: "Solo se admiten archivos PDF." };
  }
  if (o.archivo.size === 0) return { ok: false, error: "El archivo está vacío." };
  if (o.archivo.size > LIMITE_PDF_CAPITULO_BYTES) {
    return { ok: false, error: "El PDF supera el tamaño máximo de 50 MB." };
  }

  const preparada = await prepararSubidaAction({
    numero: o.numero,
    titulo: o.titulo,
    tamano: o.archivo.size,
  });
  if (!preparada.ok) return preparada;
  if (!preparada.data) return { ok: false, error: "No se pudo preparar la carga." };
  const { capituloId, version, path, token } = preparada.data;

  // El almacén solo admite PDF y se guía por el tipo que declara el archivo;
  // hay equipos que no lo declaran, así que se fija aquí. Que de verdad sea
  // un PDF lo comprueba el servidor en el paso siguiente.
  const cuerpo = o.archivo.slice(0, o.archivo.size, "application/pdf");
  // La autorización es el permiso de carga. No leer ni refrescar la sesión de CEICS.
  const carga = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      auth: {
        storageKey: "carga-libro",
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
    },
  );
  const { error } = await carga
    .storage.from(BUCKET_LIBRO)
    .uploadToSignedUrl(path, token, cuerpo, { contentType: "application/pdf" });
  if (error) {
    return {
      ok: false,
      error: "El archivo no llegó al almacén. Revisa tu conexión y vuelve a intentarlo.",
    };
  }

  const confirmada = await confirmarSubidaAction({
    capituloId,
    version,
    path,
    nombreOriginal: o.archivo.name,
  });
  if (!confirmada.ok) return confirmada;
  return { ok: true, version: confirmada.data?.version ?? version };
}
