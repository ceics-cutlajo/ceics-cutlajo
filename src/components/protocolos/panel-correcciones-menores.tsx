"use client";

import { useState } from "react";
import type { ObservacionActa } from "@/lib/reevaluacion/reglas";
import {
  FormularioRespuestasObservaciones,
  motivoBloqueoEnvio,
  type EstadoRespuestas,
} from "./formulario-respuestas-observaciones";
import { BotonEnviarCorrecciones } from "./boton-enviar-correcciones";

/**
 * Observaciones menores: el investigador responde cada observación y envía
 * sus correcciones desde el mismo recuadro. El botón de enviar se habilita
 * cuando todas las respuestas están guardadas.
 */
export function PanelCorreccionesMenores({
  protocoloId,
  oficio,
  observaciones,
  respuestasIniciales,
}: {
  protocoloId: string;
  oficio: string | null;
  observaciones: ObservacionActa[];
  respuestasIniciales: { numero: number; respuesta: string }[];
}) {
  const [estado, setEstado] = useState<EstadoRespuestas | null>(null);
  return (
    <>
      <FormularioRespuestasObservaciones
        className="mt-5"
        protocoloId={protocoloId}
        oficio={oficio}
        observaciones={observaciones}
        respuestasIniciales={respuestasIniciales}
        onEstado={setEstado}
      />
      <BotonEnviarCorrecciones
        protocoloId={protocoloId}
        bloqueo={motivoBloqueoEnvio(estado)}
      />
    </>
  );
}
