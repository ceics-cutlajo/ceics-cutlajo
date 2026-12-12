import { redirect } from "next/navigation";
import { Aviso } from "@/components/ui/aviso";
import { aceptarInvitacionAction, salirLibroAction } from "@/lib/libro/acceso-actions";
import { DECLARACION_INVITACION } from "@/lib/libro/invitacion";
import { RUTA_LIBRO } from "@/lib/libro/rutas";
import { invitacionPendiente } from "@/lib/libro/sesion";

export const dynamic = "force-dynamic";

/** Sesiones abiertas antes de la asignación y enlaces anteriores a la invitación. */
export default async function AceptarPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const pendiente = await invitacionPendiente();
  if (!pendiente) redirect(RUTA_LIBRO);
  return (
    <div className="space-y-5">
      <h1 className="font-display text-2xl font-semibold text-ink-900">
        Invitación a la revisión por pares
      </h1>
      <p className="break-all text-sm font-semibold text-navy-700">{pendiente.email}</p>
      <p className="text-sm leading-relaxed text-ink-700">{DECLARACION_INVITACION}</p>
      {(await searchParams).error && (
        <Aviso tono="error">No pudimos registrar tu aceptación. Intenta de nuevo.</Aviso>
      )}
      <form action={aceptarInvitacionAction}>
        <input type="hidden" name="correo" value={pendiente.email} />
        <button type="submit" name="aceptar" value="si" className="btn-primary w-full">
          Aceptar invitación y entrar
        </button>
      </form>
      <form action={salirLibroAction}>
        <button type="submit" className="btn-secondary w-full">
          Salir sin aceptar
        </button>
      </form>
    </div>
  );
}
