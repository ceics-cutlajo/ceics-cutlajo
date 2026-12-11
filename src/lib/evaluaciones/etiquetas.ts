/**
 * Etiquetas y tonos compartidos del voto del comité. Módulo puro (sin
 * dependencias) para usarlo igual en servidor, cliente y pruebas.
 */
import type { TipoVoto } from "./types";

/** El voto como acción ("Aprobar"), para formularios y confirmaciones. */
export const ETIQUETA_VOTO: Record<TipoVoto, string> = {
  aprobar: "Aprobar",
  aprobar_con_observaciones: "Aprobar con observaciones",
  no_aprobar: "No aprobar",
  abstener: "Abstener",
};

export const TONO_VOTO: Record<TipoVoto, string> = {
  aprobar: "bg-good-soft text-good",
  aprobar_con_observaciones: "bg-warn-soft text-warn",
  no_aprobar: "bg-bad-soft text-bad",
  abstener: "bg-ink-100 text-ink-700",
};

const NOMBRE_CONTEO: Record<TipoVoto, [singular: string, plural: string]> = {
  aprobar: ["aprobar", "aprobar"],
  aprobar_con_observaciones: ["con observaciones", "con observaciones"],
  no_aprobar: ["no aprobar", "no aprobar"],
  abstener: ["abstención", "abstenciones"],
};

/** "3 aprobar, 1 con observaciones, 1 abstención" (omite los ceros). */
export function resumenConteo(
  conteo: Partial<Record<TipoVoto, number>> | null | undefined,
): string {
  if (!conteo) return "";
  const orden: TipoVoto[] = [
    "aprobar",
    "aprobar_con_observaciones",
    "no_aprobar",
    "abstener",
  ];
  return orden
    .filter((t) => (conteo[t] ?? 0) > 0)
    .map((t) => {
      const n = conteo[t] ?? 0;
      return `${n} ${NOMBRE_CONTEO[t][n === 1 ? 0 : 1]}`;
    })
    .join(", ");
}
