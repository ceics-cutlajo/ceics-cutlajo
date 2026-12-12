import Link from "next/link";
import { DECLARACION_INVITACION } from "@/lib/libro/invitacion";
import { Aviso } from "@/components/ui/aviso";
import { RUTA_LIBRO } from "@/lib/libro/rutas";
import { obtenerSesionLibro } from "@/lib/libro/sesion";
import { BotonConfirmar } from "./boton-confirmar";

export const dynamic = "force-dynamic";

/**
 * Llegada desde el enlace del correo. El enlace NO se canjea al abrir esta
 * página sino al pulsar el botón: así no lo gastan los filtros de correo que
 * abren los enlaces antes que la persona.
 */
export default async function ConfirmarPage({
  searchParams,
}: {
  searchParams: Promise<{ token_hash?: string; type?: string; k?: string; invitacion?: string }>;
}) {
  const [sp, sesion] = await Promise.all([searchParams, obtenerSesionLibro()]);
  const tokenHash = typeof sp.token_hash === "string" ? sp.token_hash : "";
  const tipo = typeof sp.type === "string" ? sp.type : "";
  const invitacion = sp.invitacion === "1";
  const sello = typeof sp.k === "string" ? sp.k : "";

  if (!tokenHash || !tipo || !sello) {
    return (
      <div className="space-y-5">
        <h1 className="font-display text-2xl font-semibold text-ink-900">
          Enlace incompleto
        </h1>
        <Aviso tono="aviso">
          Este enlace no trae los datos necesarios. Ábrelo completo desde el
          correo o pide uno nuevo.
        </Aviso>
        <Link href={`${RUTA_LIBRO}/ingresar`} className="btn-primary w-full">
          Pedir un enlace nuevo
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div>
        <h1 className="font-display text-2xl font-semibold text-ink-900">
          {invitacion ? "Invitación a la revisión por pares" : "Confirma tu acceso"}
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-ink-600">
          {invitacion
            ? DECLARACION_INVITACION
            : "Pulsa el botón para confirmar tu correo institucional y entrar a la revisión por pares."}
        </p>
      </div>
      {sesion && (
        <Aviso tono="info" compacto>
          En este navegador hay una sesión abierta como{" "}
          <strong>{sesion.email}</strong>. Al confirmar entrarás con el correo
          al que llegó este enlace.
        </Aviso>
      )}
      <BotonConfirmar
        tokenHash={tokenHash}
        tipo={tipo}
        sello={sello}
        invitacion={invitacion}
        haySesion={!!sesion}
      />
      {invitacion && (
        <Link href={`${RUTA_LIBRO}/ingresar`} className="btn-secondary w-full">
          Volver sin aceptar
        </Link>
      )}
    </div>
  );
}
