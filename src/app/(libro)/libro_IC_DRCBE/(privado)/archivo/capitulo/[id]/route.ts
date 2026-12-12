/**
 * Lectura del PDF de un capítulo: autoriza y redirige a un enlace firmado de
 * corta duración (el archivo vive en un almacén privado).
 *
 * Puede abrirlo la coordinación o el revisor que tenga asignado el capítulo.
 * `?v=<id de versión>` (solo coordinación) abre una versión anterior; sin
 * eso se entrega la vigente.
 */
import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { esUuid } from "@/lib/libro/bitacora";
import { BUCKET_LIBRO, VIGENCIA_LECTURA_CAPITULO_S } from "@/lib/libro/constantes";
import { obtenerCapitulo } from "@/lib/libro/queries";
import { RUTA_LIBRO } from "@/lib/libro/rutas";
import { obtenerSesionLibro, puedeLeerCapitulo } from "@/lib/libro/sesion";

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
  if (!esUuid(id) || !(await puedeLeerCapitulo(u, id))) {
    return texto("No tienes acceso a este capítulo.", 403);
  }

  const expediente = await obtenerCapitulo(id);
  const pedida = new URL(request.url).searchParams.get("v");
  const version =
    pedida && u.esCoordinador
      ? expediente?.versiones.find((v) => v.id === pedida)
      : expediente?.versiones[0];
  if (!version) return texto("Este capítulo aún no tiene archivo.", 404);

  const admin = createAdminClient();
  const { data, error } = await admin.storage
    .from(BUCKET_LIBRO)
    .createSignedUrl(version.storage_path, VIGENCIA_LECTURA_CAPITULO_S);
  if (error || !data?.signedUrl) {
    return texto("No se pudo abrir el archivo. Intenta de nuevo.", 502);
  }
  return NextResponse.redirect(data.signedUrl, {
    status: 302,
    headers: { "Cache-Control": "no-store" },
  });
}
