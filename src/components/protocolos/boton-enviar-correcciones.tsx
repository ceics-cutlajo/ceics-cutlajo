"use client";

import { useState, useTransition } from "react";
import { enviarCorreccionesMenoresAction } from "@/lib/protocolos/actions";
import { useToast } from "@/components/ui/toast";
import { Aviso } from "@/components/ui/aviso";
import { Spinner } from "@/components/ui/spinner";

/**
 * Botón del investigador para enviar las correcciones de observaciones MENORES.
 * Visible solo cuando el protocolo está en estado 'aprobado_con_observaciones'.
 *
 * Pide confirmación en pantalla (el envío no se puede deshacer y bloquea la
 * edición) y anuncia el resultado con un aviso; la página se actualiza sola
 * porque la acción revalida la ruta.
 */
export function BotonEnviarCorrecciones({
  protocoloId,
  bloqueo = null,
}: {
  protocoloId: string;
  /** Motivo por el que aún no se puede enviar (respuestas pendientes). */
  bloqueo?: string | null;
}) {
  const toast = useToast();
  const [pending, startTransition] = useTransition();
  const [confirmando, setConfirmando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function handleEnviar() {
    setError(null);
    startTransition(async () => {
      const r = await enviarCorreccionesMenoresAction(protocoloId);
      if (r.ok) {
        toast.exito(
          "Correcciones enviadas al CEICS",
          r.data?.modalidad === "verificacion_comite"
            ? "Se avisó a los miembros del comité para que las verifiquen. Te enviamos un acuse de recibo por correo."
            : "Te enviamos un acuse de recibo por correo.",
        );
      } else {
        setConfirmando(false);
        setError(r.error);
        toast.error("No se enviaron las correcciones", r.error);
      }
    });
  }

  if (confirmando) {
    return (
      <Aviso
        tono="aviso"
        className="mt-5"
        titulo="¿Enviar tus correcciones al CEICS?"
        acciones={
          <>
            <button
              type="button"
              onClick={handleEnviar}
              disabled={pending}
              aria-busy={pending}
              className="btn-primary"
            >
              {pending && <Spinner />}
              {pending ? "Enviando…" : "Sí, enviar"}
            </button>
            <button
              type="button"
              onClick={() => setConfirmando(false)}
              disabled={pending}
              className="btn-secondary"
            >
              Todavía no
            </button>
          </>
        }
      >
        Confirma que ya atendiste cada observación y que subiste la versión
        corregida de los documentos que cambiaron. Después de enviar ya no
        podrás editar el protocolo ni tus respuestas.
      </Aviso>
    );
  }

  return (
    <div className="mt-5 space-y-2">
      <button
        type="button"
        onClick={() => setConfirmando(true)}
        disabled={bloqueo != null}
        className="btn-primary text-sm disabled:cursor-not-allowed"
      >
        Enviar correcciones al CEICS
      </button>
      {bloqueo && <p className="text-xs text-ink-600">{bloqueo}</p>}
      {error && (
        <p role="alert" className="text-xs text-bad">
          {error}
        </p>
      )}
    </div>
  );
}
