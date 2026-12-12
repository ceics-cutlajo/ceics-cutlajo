/**
 * Acta de revisión en PDF: autoriza y redirige a un enlace firmado que vence
 * en un par de minutos. La pueden abrir la coordinación y el revisor que la
 * firmó. `?descargar=1` la baja como archivo en lugar de mostrarla.
 */
import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { esUuid } from "@/lib/libro/bitacora";
import { BUCKET_LIBRO, VIGENCIA_DESCARGA_ACTA_S } from "@/lib/libro/constantes";
import { RUTA_LIBRO } from "@/lib/libro/rutas";
import { obtenerSesionLibro } from "@/lib/libro/sesion";

export const dynamic = "force-dynamic";

const texto = (mensaje: string, status: number) =>
  new NextResponse(mensaje, {
    status,
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
  });

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const u = await obtenerSesionLibro();
  if (!u) {
    return NextResponse.redirect(new URL(`${RUTA_LIBRO}/ingresar`, request.url));
  }
  if (!esUuid(id)) return texto("Acta no encontrada.", 404);

  const admin = createAdminClient();
  const { data: acta } = await admin
    .from("libro_actas")
    .select("id, folio, revision_id, storage_path, estado")
    .eq("id", id)
    .maybeSingle();
  if (!acta?.storage_path || acta.estado === "en_proceso") {
    return texto("Acta no encontrada.", 404);
  }

  let permitido = u.esCoordinador;
  if (!permitido && acta.revision_id && u.usuarioId) {
    const { data: revision } = await admin
      .from("libro_revisiones")
      .select("revisor_usuario_id")
      .eq("id", acta.revision_id)
      .maybeSingle();
    permitido = revision?.revisor_usuario_id === u.usuarioId;
  }
  if (!permitido) return texto("No tienes acceso a esta acta.", 403);

  const descargar = new URL(request.url).searchParams.get("descargar") === "1";
  const nombre = `Acta-${String(acta.folio).replace(/[^A-Za-z0-9]+/g, "-")}.pdf`;
  const { data, error } = await admin.storage
    .from(BUCKET_LIBRO)
    .createSignedUrl(
      acta.storage_path,
      VIGENCIA_DESCARGA_ACTA_S,
      descargar ? { download: nombre } : undefined,
    );
  if (error || !data?.signedUrl) {
    return texto("No se pudo abrir el acta. Intenta de nuevo.", 502);
  }
  return NextResponse.redirect(data.signedUrl, {
    status: 302,
    headers: { "Cache-Control": "no-store" },
  });
}
