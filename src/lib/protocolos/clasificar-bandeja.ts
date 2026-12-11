/**
 * "Protocolos en evaluación": en qué sección cae cada protocolo según lo que
 * requiere de la persona que mira. Módulo puro (sin imports de ejecución),
 * probado en `scripts/test-reevaluacion.mjs`.
 *
 * Antes la lista mezclaba todo bajo "Pendientes": un protocolo que ya votaste,
 * uno que espera al investigador y uno que sí requiere tu voto se veían igual.
 */

export type SeccionBandeja =
  | "requiere_voto"
  | "analisis_previo"
  | "ya_votaste"
  | "espera_dictamen"
  | "espera_investigador"
  | "conflicto";

/** Orden de las secciones en pantalla. */
export const ORDEN_SECCIONES: SeccionBandeja[] = [
  "requiere_voto",
  "analisis_previo",
  "espera_dictamen",
  "ya_votaste",
  "espera_investigador",
  "conflicto",
];

/** Estados que siguen "en evaluación": activos hasta que exista el acta final. */
export const ESTADOS_EN_EVALUACION = [
  "en_evaluacion_ia",
  "en_revision_comite",
  "listo_dictamen",
  "observaciones",
  "aprobado_con_observaciones",
  "correcciones_menores",
] as const;

export function clasificarParaBandeja(p: {
  estado: string;
  /** La persona que mira es IP o co-investigador(a) de este protocolo. */
  conflictoInteres: boolean;
  /** Situación de su voto en la ronda en curso (null si no es votante). */
  miVoto: "voto" | "pendiente" | "conflicto" | null;
}): SeccionBandeja {
  if (p.conflictoInteres) return "conflicto";
  switch (p.estado) {
    case "en_evaluacion_ia":
      return "analisis_previo";
    case "en_revision_comite":
      return p.miVoto === "pendiente" ? "requiere_voto" : "ya_votaste";
    case "listo_dictamen":
    case "correcciones_menores":
      return "espera_dictamen";
    case "observaciones":
    case "aprobado_con_observaciones":
      return "espera_investigador";
    default:
      return "espera_dictamen";
  }
}

export type TextosSeccion = { titulo: string; ayuda: string; vacio?: string };

/** Títulos y ayudas por sección; cambian un poco si quien mira dictamina. */
export function textosSeccion(
  seccion: SeccionBandeja,
  puedeDictaminar: boolean,
): TextosSeccion {
  switch (seccion) {
    case "requiere_voto":
      return {
        titulo: "Requieren tu voto",
        ayuda: "La votación está abierta y aún no registras tu voto.",
        vacio: "No tienes votos pendientes.",
      };
    case "analisis_previo":
      return {
        titulo: "En análisis previo a votación",
        ayuda:
          "Al abrir el expediente se genera el análisis previo (de 1 a 5 minutos) y se abre la votación.",
      };
    case "espera_dictamen":
      return puedeDictaminar
        ? {
            titulo: "Listos para tu dictamen",
            ayuda:
              "La votación cerró o las correcciones menores ya se recibieron: corresponde emitir el acta.",
          }
        : {
            titulo: "Votación cerrada — en espera de dictamen",
            ayuda: "Presidencia emitirá el acta de la ronda.",
          };
    case "ya_votaste":
      return {
        titulo: "Ya votaste — votación en curso",
        ayuda: "Tu voto está registrado; faltan votos de otros miembros.",
      };
    case "espera_investigador":
      return {
        titulo: "En espera de correcciones del investigador",
        ayuda:
          "Se emitió un acta con observaciones. Cuando el investigador reenvíe, el protocolo volverá a esta lista para su revisión.",
      };
    case "conflicto":
      return {
        titulo: "Conflicto de interés — abstención obligatoria",
        ayuda:
          "Participas en estos protocolos como investigador(a); no puedes votarlos.",
      };
  }
}
