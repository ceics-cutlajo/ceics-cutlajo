/**
 * Imagen de la firma de quien tiene la sesión (y de nadie más). Se entrega
 * directamente, sin enlace firmado, para que no quede una dirección
 * reutilizable de la firma.
 */
import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { sha256Hex } from "@/lib/libro/acta/formatos";
import { BUCKET_LIBRO } from "@/lib/libro/constantes";
import { obtenerSesionLibro } from "@/lib/libro/sesion";

export const dynamic = "force-dynamic";

export async function GET() {
  const u = await obtenerSesionLibro();
  const ruta = u?.perfil?.firma_storage_path;
  if (!ruta) return new NextResponse(null, { status: 404 });

  const admin = createAdminClient();
  const { data } = await admin.storage.from(BUCKET_LIBRO).download(ruta);
  if (!data) return new NextResponse(null, { status: 404 });

  const png = await data.arrayBuffer();
  return new NextResponse(png, {
    status: 200,
    headers: {
      "Content-Type": "image/png",
      "X-Firma-SHA256": sha256Hex(new Uint8Array(png)),
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
