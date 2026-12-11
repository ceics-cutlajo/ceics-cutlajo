"use client";

import { useState, useTransition } from "react";
import { eliminarBorradorAction } from "@/lib/protocolos/actions";
import { useToast } from "@/components/ui/toast";
import { Spinner } from "@/components/ui/spinner";

/**
 * Botón para borrar un borrador desde "Mis protocolos". La confirmación se
 * hace dentro de la fila (antes era el cuadro `confirm()` del navegador) y el
 * resultado se anuncia con un aviso de la plataforma.
 */
export function BorrarBorradorBoton({
  protocoloId,
  titulo,
}: {
  protocoloId: string;
  titulo?: string;
}) {
  const toast = useToast();
  const [pending, startTransition] = useTransition();
  const [confirmando, setConfirmando] = useState(false);

  function eliminar() {
    startTransition(async () => {
      const res = await eliminarBorradorAction(protocoloId);
      if (res.ok) {
        toast.exito(
          "Borrador eliminado",
          titulo ? `«${titulo}» y sus documentos se eliminaron.` : undefined,
        );
      } else {
        setConfirmando(false);
        toast.error("No se eliminó el borrador", res.error);
      }
    });
  }

  if (!confirmando) {
    return (
      <button
        type="button"
        onClick={() => setConfirmando(true)}
        className="text-xs font-medium text-ink-400 transition hover:text-bad"
      >
        Borrar
      </button>
    );
  }

  return (
    <span className="inline-flex animate-fade-in items-center gap-2 text-xs">
      <span className="text-ink-600">¿Eliminar con sus documentos?</span>
      <button
        type="button"
        onClick={eliminar}
        disabled={pending}
        aria-busy={pending}
        className="inline-flex items-center gap-1.5 font-semibold text-bad hover:underline disabled:opacity-50"
      >
        {pending && <Spinner className="h-3 w-3" />}
        {pending ? "Eliminando…" : "Sí, eliminar"}
      </button>
      <button
        type="button"
        onClick={() => setConfirmando(false)}
        disabled={pending}
        className="font-medium text-ink-500 hover:underline disabled:opacity-50"
      >
        Cancelar
      </button>
    </span>
  );
}
