"use client";

import { useState, useTransition } from "react";
import { asignarAction } from "@/lib/libro/coordinacion-actions";
import type { ErrorAsignacion } from "@/lib/libro/reglas";
import { Aviso } from "@/components/ui/aviso";
import { Spinner } from "@/components/ui/spinner";
import { useToast } from "@/components/ui/toast";

/** Lista pegada «correo: capítulos», un revisor por renglón. */
export function FormularioAsignar({ numeros }: { numeros: number[] }) {
  const toast = useToast();
  const [pending, startTransition] = useTransition();
  const [texto, setTexto] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [errores, setErrores] = useState<ErrorAsignacion[]>([]);
  const [hecho, setHecho] = useState<string | null>(null);

  function asignar() {
    setError(null);
    setErrores([]);
    setHecho(null);
    startTransition(async () => {
      const r = await asignarAction({ texto });
      if (r.ok) {
        const resumen =
          `${r.nuevas} ${r.nuevas === 1 ? "asignación nueva" : "asignaciones nuevas"}` +
          (r.yaExistian > 0 ? ` · ${r.yaExistian} ya existían` : "") +
          ` · ${r.revisores} ${r.revisores === 1 ? "revisor" : "revisores"}`;
        setHecho(resumen);
        setTexto("");
        toast.exito("Asignaciones guardadas", resumen);
      } else {
        setError(r.error);
        setErrores(r.errores ?? []);
      }
    });
  }

  return (
    <section className="card space-y-4 p-5 sm:p-6">
      <div>
        <h2 className="font-display text-lg font-semibold text-ink-900">
          Asignar con una lista
        </h2>
        <p className="mt-0.5 text-sm leading-relaxed text-ink-500">
          Un revisor por renglón: su correo institucional, dos puntos y los
          números de capítulo separados por comas. Los rangos se escriben con
          guion. Para CUAltos usa el dominio completo @cualtos.udg.mx.
        </p>
      </div>

      <textarea
        aria-label="Lista de asignaciones"
        value={texto}
        onChange={(e) => setTexto(e.target.value)}
        rows={7}
        spellCheck={false}
        placeholder={
          "revisor.uno@academicos.udg.mx: 4, 5, 12\nrevisor.dos@cualtos.udg.mx: 20-22"
        }
        className="input-field resize-y font-mono text-[13px] leading-relaxed"
      />

      {numeros.length === 0 && (
        <Aviso tono="aviso" compacto>
          Aún no hay capítulos cargados. Carga primero los PDF para poder
          asignarlos.
        </Aviso>
      )}

      {error && (
        <Aviso tono="error" titulo={error}>
          {errores.length > 0 && (
            <ul className="mt-1 space-y-1">
              {errores.map((e) => (
                <li key={`${e.linea}-${e.motivo}`}>
                  <strong>Renglón {e.linea}:</strong> {e.motivo}{" "}
                  <span className="break-all text-ink-500">({e.texto})</span>
                </li>
              ))}
            </ul>
          )}
        </Aviso>
      )}
      {hecho && (
        <Aviso tono="exito" compacto>
          {hecho}.
        </Aviso>
      )}

      <button
        type="button"
        onClick={asignar}
        disabled={pending || texto.trim().length === 0}
        aria-busy={pending}
        className="btn-primary"
      >
        {pending && <Spinner />}
        {pending ? "Asignando…" : "Asignar"}
      </button>
    </section>
  );
}
