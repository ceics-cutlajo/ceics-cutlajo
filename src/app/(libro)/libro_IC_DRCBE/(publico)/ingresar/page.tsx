import { redirect } from "next/navigation";
import { destinoSeguroLibro, RUTA_LIBRO } from "@/lib/libro/rutas";
import {
  correoPendienteDeEnlace,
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
  const [sp, sesion, pendiente] = await Promise.all([
    searchParams,
    obtenerSesionLibro(),
    correoPendienteDeEnlace(),
  ]);
  if (await invitacionPendiente()) redirect(`${RUTA_LIBRO}/aceptar`);
  if (sesion) redirect(destinoSeguroLibro(sp.redirect));

  // Quien ya tiene sesión en la plataforma, pero no una abierta por esta
  // sección, ve el formulario con su correo puesto.
  return <FormularioAcceso correoConSesion={pendiente} />;
}
