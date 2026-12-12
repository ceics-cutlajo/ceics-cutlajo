import { redirect } from "next/navigation";
import { destinoSeguroLibro, RUTA_LIBRO } from "@/lib/libro/rutas";
import {
  invitacionPendiente,
  obtenerSesionLibro,
} from "@/lib/libro/sesion";
import { FormularioAcceso } from "./formulario-acceso";

export const dynamic = "force-dynamic";

export default async function IngresarPage({
  searchParams,
}: {
  searchParams: Promise<{ redirect?: string }>;
}) {
  const [sp, sesion] = await Promise.all([
    searchParams,
    obtenerSesionLibro(),
  ]);
  if (await invitacionPendiente()) redirect(`${RUTA_LIBRO}/aceptar`);
  if (sesion) redirect(destinoSeguroLibro(sp.redirect));

  return <FormularioAcceso />;
}
