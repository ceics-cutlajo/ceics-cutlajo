"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { guardarRespuestasObservacionesAction } from "@/lib/reevaluacion/actions";
import {
  MAX_CARACTERES_RESPUESTA,
  MIN_CARACTERES_RESPUESTA,
  type ObservacionActa,
} from "@/lib/reevaluacion/reglas";
import { useToast } from "@/components/ui/toast";
import { Spinner } from "@/components/ui/spinner";

/** Lo que necesita saber quien ofrece el botón de enviar. */
export type EstadoRespuestas = {
  /** Observaciones cuya respuesta GUARDADA aún no alcanza el mínimo. */
  faltantes: number[];
  /** Hay texto escrito que todavía no se guarda. */
  sinGuardar: boolean;
};

type Mapa = Record<number, string>;

function aMapa(
  observaciones: ObservacionActa[],
  respuestas: { numero: number; respuesta: string }[],
): Mapa {
  const mapa: Mapa = {};
  for (const o of observaciones) mapa[o.numero] = "";
  for (const r of respuestas) {
    if (r.numero in mapa) mapa[r.numero] = r.respuesta ?? "";
  }
  return mapa;
}

function respondida(texto: string | undefined): boolean {
  return (texto ?? "").trim().length >= MIN_CARACTERES_RESPUESTA;
}

/**
 * Respuesta del investigador a cada observación del acta: qué cambió y dónde.
 * Es obligatoria para reenviar el protocolo; el comité la lee junto a la
 * observación al verificar las correcciones.
 *
 * Se guarda con el botón y también al salir de cada recuadro, para que no se
 * pierda lo escrito si la persona cambia de pantalla.
 */
export function FormularioRespuestasObservaciones({
  protocoloId,
  oficio,
  observaciones,
  respuestasIniciales,
  onEstado,
  className = "",
}: {
  protocoloId: string;
  oficio: string | null;
  observaciones: ObservacionActa[];
  respuestasIniciales: { numero: number; respuesta: string }[];
  onEstado?: (estado: EstadoRespuestas) => void;
  className?: string;
}) {
  const toast = useToast();
  const [pending, startTransition] = useTransition();
  const [valores, setValores] = useState<Mapa>(() =>
    aMapa(observaciones, respuestasIniciales),
  );
  const [guardados, setGuardados] = useState<Mapa>(() =>
    aMapa(observaciones, respuestasIniciales),
  );
  const [error, setError] = useState<string | null>(null);

  const sinGuardar = observaciones.some(
    (o) => (valores[o.numero] ?? "").trim() !== (guardados[o.numero] ?? "").trim(),
  );
  const faltantesGuardadas = observaciones
    .filter((o) => !respondida(guardados[o.numero]))
    .map((o) => o.numero);
  const respondidas = observaciones.filter((o) => respondida(valores[o.numero])).length;

  // Avisar a quien ofrece el envío sin obligarlo a memorizar la función.
  const onEstadoRef = useRef(onEstado);
  onEstadoRef.current = onEstado;
  const claveEstado = `${faltantesGuardadas.join(",")}|${sinGuardar}`;
  useEffect(() => {
    onEstadoRef.current?.({ faltantes: faltantesGuardadas, sinGuardar });
    // `claveEstado` resume ambos valores: evita avisar en cada tecla.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [claveEstado]);

  function guardar(opciones: { avisar: boolean }) {
    if (!sinGuardar && !opciones.avisar) return;
    const instantanea = { ...valores };
    setError(null);
    startTransition(async () => {
      const r = await guardarRespuestasObservacionesAction({
        protocoloId,
        respuestas: observaciones.map((o) => ({
          numero: o.numero,
          respuesta: instantanea[o.numero] ?? "",
        })),
      });
      if (!r.ok) {
        setError(r.error);
        toast.error("No se guardaron tus respuestas", r.error);
        return;
      }
      setGuardados(instantanea);
      if (opciones.avisar) {
        const faltan = r.data?.faltantes.length ?? 0;
        toast.exito(
          "Respuestas guardadas",
          faltan === 0
            ? "Respondiste todas las observaciones."
            : `Falta${faltan === 1 ? "" : "n"} ${faltan} por responder.`,
        );
      }
    });
  }

  return (
    <div className={className}>
      <h3 className="text-sm font-semibold text-ink-800">
        Tu respuesta a cada observación
      </h3>
      <p className="mt-1 text-sm leading-relaxed text-ink-600">
        Indica, para cada observación{oficio ? ` del oficio ${oficio}` : ""}, qué
        cambiaste y dónde (documento, sección o página). El comité leerá tu
        respuesta junto a la observación al verificar las correcciones. Debes
        responder todas antes de enviar.
      </p>

      <ol className="mt-4 space-y-4">
        {observaciones.map((o) => {
          const texto = valores[o.numero] ?? "";
          const lista = respondida(texto);
          const idCampo = `respuesta-observacion-${o.numero}`;
          return (
            <li
              key={o.numero}
              className="rounded-md border border-ink-150 bg-white p-4"
            >
              <div className="flex items-start justify-between gap-3">
                <p className="text-sm leading-relaxed text-ink-800">
                  <span className="font-semibold text-ink-900">
                    Observación {o.numero}.
                  </span>{" "}
                  {o.texto}
                </p>
                <span
                  className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-medium ${
                    lista ? "bg-good-soft text-good" : "bg-warn-soft text-warn"
                  }`}
                >
                  {lista ? "Respondida" : "Pendiente"}
                </span>
              </div>
              <label
                htmlFor={idCampo}
                className="mt-3 block text-xs font-medium text-ink-700"
              >
                Tu respuesta
              </label>
              <textarea
                id={idCampo}
                value={texto}
                onChange={(e) =>
                  setValores((prev) => ({ ...prev, [o.numero]: e.target.value }))
                }
                onBlur={() => guardar({ avisar: false })}
                rows={3}
                maxLength={MAX_CARACTERES_RESPUESTA}
                placeholder="Ej.: Se agregó el cronograma por etapas en la sección 7 del Formato de protocolo (página 12)."
                className="mt-1 block w-full rounded-md border border-ink-200 bg-white px-3 py-2 text-sm"
              />
              <p className="mt-1 text-xs text-ink-500">
                {texto.trim().length < MIN_CARACTERES_RESPUESTA
                  ? `Mínimo ${MIN_CARACTERES_RESPUESTA} caracteres. `
                  : ""}
                {texto.length}/{MAX_CARACTERES_RESPUESTA}
              </p>
            </li>
          );
        })}
      </ol>

      <div className="mt-4 flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={() => guardar({ avisar: true })}
          disabled={pending}
          aria-busy={pending}
          className="btn-secondary text-sm"
        >
          {pending && <Spinner />}
          {pending ? "Guardando…" : "Guardar respuestas"}
        </button>
        <p className="text-xs text-ink-500" aria-live="polite">
          {respondidas} de {observaciones.length} respondida
          {observaciones.length === 1 ? "" : "s"}
          {sinGuardar ? " · Tienes cambios sin guardar." : " · Todo guardado."}
        </p>
      </div>
      {error && (
        <p role="alert" className="mt-2 text-xs text-bad">
          {error}
        </p>
      )}
    </div>
  );
}

/** Motivo por el que todavía no se puede enviar (null si ya se puede). */
export function motivoBloqueoEnvio(estado: EstadoRespuestas | null): string | null {
  if (!estado) return null;
  if (estado.sinGuardar) {
    return "Guarda tus respuestas a las observaciones antes de enviar.";
  }
  if (estado.faltantes.length > 0) {
    return estado.faltantes.length === 1
      ? `Falta responder la observación ${estado.faltantes[0]}.`
      : `Falta responder las observaciones ${estado.faltantes.join(", ")}.`;
  }
  return null;
}
