/**
 * Redacción del acta que depende de la resolución.
 *
 * Módulo puro (sin imports de ejecución) para poder probarlo de forma aislada
 * en `scripts/test-reevaluacion.mjs`.
 *
 * Por qué existe: el acta de una ronda posterior afirmaba SIEMPRE que las
 * correcciones del investigador fueron "consideradas satisfactorias", aunque
 * la resolución de esa misma acta fuera «CONDICIONADO» o «NO APROBADO». Un
 * documento oficial no puede contradecirse: la nota debe corresponder a lo
 * que se resolvió.
 */

const APROBADO = "APROBADO";
const APROBADO_MENORES = "APROBADO CON OBSERVACIONES MENORES";
const CONDICIONADO = "CONDICIONADO A MODIFICACIONES MAYORES";
const NO_APROBADO = "NO APROBADO";

/**
 * Nota de antecedente para actas de ronda 2 en adelante: cita el dictamen
 * previo y dice qué pasó con las correcciones, de acuerdo con la resolución
 * de ESTA acta.
 */
export function textoNotaReevaluacion(p: {
  /** Resolución de esta acta (texto oficial en mayúsculas). */
  resolucion: string;
  resolucionPrevia: string;
  oficioPrevio: string;
  fechaPreviaLarga: string;
  claveProtocolo: string;
}): string {
  const antecedente = `Este protocolo fue previamente dictaminado como «${p.resolucionPrevia}» mediante el oficio ${p.oficioPrevio} de fecha ${p.fechaPreviaLarga}.`;
  const clave = `El presente dictamen conserva la misma clave de protocolo (${p.claveProtocolo}).`;

  let correcciones: string;
  switch (p.resolucion) {
    case APROBADO:
      // Redacción original: solo es verdadera cuando el acta aprueba.
      correcciones =
        "El Investigador Principal incorporó las correcciones solicitadas, las cuales fueron revisadas por este Comité y consideradas satisfactorias.";
      break;
    case APROBADO_MENORES:
      correcciones =
        "El Investigador Principal presentó una versión corregida, la cual fue revisada por este Comité. Las correcciones se consideraron satisfactorias en lo general; subsisten las observaciones menores que se detallan en el presente dictamen.";
      break;
    case CONDICIONADO:
      correcciones =
        "El Investigador Principal presentó una versión corregida, la cual fue revisada por este Comité. Las correcciones no atendieron en su totalidad las observaciones formuladas, por lo que subsisten las que se detallan en el presente dictamen.";
      break;
    case NO_APROBADO:
      correcciones =
        "El Investigador Principal presentó una versión corregida, la cual fue revisada por este Comité. Las correcciones no resultaron suficientes para subsanar las observaciones formuladas, por las razones que se exponen en el presente dictamen.";
      break;
    default:
      // Resolución desconocida: se cita el antecedente sin calificar las
      // correcciones (nunca afirmar algo que el acta no resolvió).
      correcciones =
        "El Investigador Principal presentó una versión corregida, la cual fue revisada por este Comité.";
  }
  return `${antecedente} ${correcciones} ${clave}`;
}

/**
 * Párrafo de consideración previo a la resolución. La redacción original
 * ("el protocolo cumple con los principios bioéticos…") se conserva íntegra
 * cuando el acta aprueba (con o sin observaciones menores). Cuando el acta
 * condiciona o no aprueba, afirmar que "cumple" contradice la resolución.
 */
export function textoConsideracion(resolucion: string): string {
  if (resolucion === CONDICIONADO) {
    return "Tras la deliberación correspondiente, este Comité considera que, para acreditar plenamente el cumplimiento de los principios bioéticos de autonomía, beneficencia, no maleficencia y justicia, así como del marco normativo nacional e internacional vigente en materia de investigación para la salud, el protocolo requiere las modificaciones que se detallan en el presente dictamen.";
  }
  if (resolucion === NO_APROBADO) {
    return "Tras la deliberación correspondiente, este Comité considera que el protocolo, en su versión actual, no acredita el cumplimiento de los principios bioéticos de autonomía, beneficencia, no maleficencia y justicia, ni del marco normativo nacional e internacional vigente en materia de investigación para la salud, por las razones que se exponen en el presente dictamen.";
  }
  return "Tras la deliberación correspondiente, este Comité considera que el protocolo cumple con los principios bioéticos de autonomía, beneficencia, no maleficencia y justicia, y se apega al marco normativo nacional e internacional vigente en materia de investigación para la salud.";
}

/**
 * Etiqueta de la fecha de sometimiento en la caja de identificación. Desde la
 * ronda 2 la fecha guardada es la del envío de la versión corregida, y el
 * acta debe decirlo.
 */
export function etiquetaFechaSometimiento(ronda: number | null | undefined): string {
  return ronda && ronda > 1
    ? "Fecha de sometimiento de la versión corregida: "
    : "Fecha de sometimiento: ";
}
