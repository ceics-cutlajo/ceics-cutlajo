"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ratificarCorreccionesMenoresAction } from "@/lib/actas/actions";
import { useToast } from "@/components/ui/toast";
import { Aviso } from "@/components/ui/aviso";
import { Spinner } from "@/components/ui/spinner";

/**
 * Botón de Presidencia/Secretaría para ratificar el cumplimiento de
 * observaciones menores y emitir el acta final 'APROBADO' (carril anterior,
 * sin votación del comité). Visible solo cuando el protocolo está en
 * 'correcciones_menores'.
 *
 * Emite un acta oficial e irreversible: por eso pide confirmación antes de
 * actuar y confirma el resultado con el número de oficio.
 */
export function BotonRatificarMenores({ protocoloId }: { protocoloId: string }) {
  const router = useRouter();
  const toast = useToast();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [confirmando, setConfirmando] = useState(false);

  function handleRatificar() {
    setError(null);
    startTransition(async () => {
      const r = await ratificarCorreccionesMenoresAction(protocoloId);
      if (!r.ok) {
        setError(r.error);
        setConfirmando(false);
        toast.error("No se emitió el acta", r.error);
        return;
      }
      const oficio = r.data?.numeroOficio ?? "";
      if (r.data?.advertencia) {
        toast.aviso(`Acta de aprobación emitida — Oficio ${oficio}`, r.data.advertencia);
      } else {
        toast.exito(
          `Acta de aprobación emitida — Oficio ${oficio}`,
          "Se envió por correo al investigador con el PDF adjunto.",
        );
      }
      router.push(
        `/comite/protocolo/${protocoloId}?emitida=${encodeURIComponent(oficio)}`,
      );
    });
  }

  return (
    <div className="space-y-3">
      {!confirmando ? (
        <button
          type="button"
          onClick={() => setConfirmando(true)}
          className="btn-primary text-sm"
        >
          Ratificar y emitir acta de aprobación
        </button>
      ) : (
        <Aviso
          tono="aviso"
          titulo="¿Confirmas la emisión del acta final de aprobación?"
          acciones={
            <>
              <button
                type="button"
                onClick={handleRatificar}
                disabled={pending}
                aria-busy={pending}
                className="btn-primary text-sm"
              >
                {pending && <Spinner />}
                {pending ? "Emitiendo acta…" : "Sí, emitir acta"}
              </button>
              <button
                type="button"
                onClick={() => setConfirmando(false)}
                disabled={pending}
                className="btn-secondary text-sm"
              >
                Cancelar
              </button>
            </>
          }
        >
          Se asignará un número de oficio, se generará el acta en PDF con
          resolución APROBADO y se enviará al investigador. Esta acción no se
          puede deshacer.
        </Aviso>
      )}
      {error && <p className="text-xs text-bad">{error}</p>}
    </div>
  );
}
