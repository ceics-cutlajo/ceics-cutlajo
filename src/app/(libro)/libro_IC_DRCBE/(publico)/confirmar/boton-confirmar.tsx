"use client";

import Link from "next/link";
import { useState } from "react";
import { confirmarAccesoAction } from "@/lib/libro/acceso-actions";
import { RUTA_LIBRO } from "@/lib/libro/rutas";
import { Aviso } from "@/components/ui/aviso";
import { Spinner } from "@/components/ui/spinner";

export function BotonConfirmar({
  tokenHash,
  tipo,
  sello,
  haySesion,
  invitacion,
}: {
  tokenHash: string;
  tipo: string;
  sello: string;
  haySesion: boolean;
  invitacion: boolean;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function confirmar(formData: FormData) {
    setPending(true);
    setError(null);
    // Si sale bien, la acción cambia de página y no regresa.
    const r = await confirmarAccesoAction(formData);
    setPending(false);
    if (r && !r.ok) setError(r.error);
  }

  if (error) {
    return (
      <div className="space-y-4">
        <Aviso tono="error">{error}</Aviso>
        <Link href={`${RUTA_LIBRO}/ingresar`} className="btn-primary w-full">
          Pedir un enlace nuevo
        </Link>
        {haySesion && (
          <Link href={RUTA_LIBRO} className="btn-secondary w-full">
            Continuar con la sesión abierta
          </Link>
        )}
      </div>
    );
  }

  return (
    <form action={confirmar}>
      <input type="hidden" name="token_hash" value={tokenHash} />
      <input type="hidden" name="type" value={tipo} />
      <input type="hidden" name="k" value={sello} />
      <button
        type="submit"
        name="aceptar"
        value={invitacion ? "si" : "no"}
        disabled={pending}
        aria-busy={pending}
        className="btn-primary w-full"
      >
        {pending && <Spinner />}
        {pending
          ? "Confirmando…"
          : invitacion
            ? "Aceptar invitación y entrar"
            : "Confirmar mi correo y entrar"}
      </button>
    </form>
  );
}
