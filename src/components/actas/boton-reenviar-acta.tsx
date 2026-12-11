"use client";

import { useState, useTransition } from "react";
import { reenviarActaInvestigadorAction } from "@/lib/actas/actions";
import { useToast } from "@/components/ui/toast";
import { Spinner } from "@/components/ui/spinner";

/**
 * Botón de reenvío del acta al investigador cuando el correo original falló
 * (enviada_a_investigador_at en null). Solo se monta para Presidencia/Secretaría.
 *
 * Al tener éxito, la acción actualiza el expediente y este botón desaparece
 * (la tarjeta pasa a mostrar "Acta enviada por correo el…"); por eso la
 * confirmación va en un aviso flotante, que no depende de este componente.
 */
export function BotonReenviarActa({ actaId }: { actaId: string }) {
  const toast = useToast();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function handleReenviar() {
    setError(null);
    startTransition(async () => {
      const r = await reenviarActaInvestigadorAction(actaId);
      if (r.ok) {
        toast.exito(
          "Acta reenviada por correo",
          "El investigador recibirá el acta en PDF en su correo registrado.",
        );
      } else {
        setError(r.error);
        toast.error("No se pudo reenviar el acta", r.error);
      }
    });
  }

  return (
    <div className="space-y-2">
      <button
        type="button"
        onClick={handleReenviar}
        disabled={pending}
        aria-busy={pending}
        className="btn-secondary text-xs disabled:cursor-not-allowed disabled:opacity-50"
      >
        {pending && <Spinner className="h-3.5 w-3.5" />}
        {pending ? "Reenviando…" : "Reenviar acta por correo"}
      </button>
      {error && <p className="text-xs text-bad">{error}</p>}
    </div>
  );
}
