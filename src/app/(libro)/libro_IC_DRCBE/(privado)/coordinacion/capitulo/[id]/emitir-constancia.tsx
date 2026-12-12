"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { emitirConstanciaAction } from "@/lib/libro/constancia-actions";

export function EmitirConstancia({
  actaId,
  numero,
  nombre,
}: {
  actaId: string;
  numero: number;
  nombre: string;
}) {
  const router = useRouter();
  const [pendiente, iniciar] = useTransition();
  const [aviso, cambiar] = useState("");
  return (
    <div className="space-y-1">
      <button
        className="btn-secondary"
        type="button"
        disabled={pendiente}
        onClick={() => {
          if (
            !window.confirm(
              "¿Emitir la constancia de " +
                nombre +
                " por el capítulo " +
                numero +
                "? Se habilitará su descarga en Mis capítulos. Si reabres el dictamen, se anulará esta constancia.",
            )
          )
            return;
          cambiar("");
          iniciar(async () => {
            try {
              const res = await emitirConstanciaAction(actaId);
              if (!res.ok) return cambiar(res.error);
              router.refresh();
            } catch {
              cambiar("No se pudo confirmar la emisión. Actualiza el expediente.");
            }
          });
        }}
      >
        {pendiente ? "Emitiendo…" : "Emitir constancia"}
      </button>
      {aviso && (
        <p role="alert" className="max-w-xs text-sm text-bad">
          {aviso}
        </p>
      )}
    </div>
  );
}
