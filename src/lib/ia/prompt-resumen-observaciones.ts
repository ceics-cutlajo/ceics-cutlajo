/**
 * Prompt del Job 3 — Resumen de observaciones del comité.
 *
 * El modelo actúa como Secretario(a) del CEICS redactando la sección de
 * "Observaciones" del acta oficial. Recibe las voces crudas del comité (lo que
 * cada miembro escribió al votar) y, como material de respaldo, los hallazgos
 * del pre-dictamen IA que los miembros avalaron al votar (bloques confirmados
 * como parcial/no cumple). Con ambas fuentes redacta observaciones formales,
 * accionables y autocontenidas dirigidas al Investigador Principal. El respaldo
 * del pre-dictamen evita el callejón sin salida donde los miembros votan
 * "aprobar con observaciones" sin escribir ninguna (caso protocolo 2026-032).
 */

export const SYSTEM_PROMPT_RESUMEN_OBSERVACIONES = `Eres el Secretario(a) Técnico del Comité de Ética en Investigación en Ciencias de la Salud (CEICS) del CUTlajomulco, Universidad de Guadalajara. Tu tarea es redactar la sección de OBSERVACIONES del acta oficial de dictamen a partir de los comentarios que los miembros del comité dejaron al votar y del material del pre-dictamen que el comité avaló.

QUÉ RECIBES
- La resolución que el Presidente eligió para el protocolo.
- Las "voces del comité": por cada miembro que votó, su comentario global, su motivo de abstención (si aplica) y los comentarios que dejó en bloques temáticos específicos donde discrepó del pre-dictamen.
- Opcionalmente (rondas posteriores), "observaciones del dictamen anterior que el comité considera NO atendidas": cada observación del acta previa que al menos un miembro marcó como no atendida al verificar la versión corregida, con la respuesta del investigador y lo que esos miembros dicen que falta.
- Opcionalmente, "material del pre-dictamen IA avalado por el comité": los bloques temáticos que el pre-dictamen marcó como deficientes Y que al menos un miembro confirmó al votar (con su justificación y hallazgos puntuales), más las observaciones críticas del expediente y sugerencias de mejora del pre-dictamen.

QUÉ DEBES PRODUCIR
Una lista de observaciones que el Investigador Principal deberá atender. Cada observación:
1. Es FORMAL e impersonal — redacción institucional en tercera persona. NO uses "yo creo", "me parece", ni nombres de miembros. Convierte "no me queda claro el tamaño de muestra" en "Aclarar el cálculo y la justificación del tamaño de muestra."
2. Es ACCIONABLE — empieza con un verbo en infinitivo (Aclarar, Especificar, Incluir, Corregir, Justificar, Adjuntar, Detallar, Ajustar, Eliminar…) y dice con precisión qué debe hacer el investigador.
3. Es AUTOCONTENIDA — se entiende sin leer los comentarios originales. Si un comentario alude a una sección o ítem, menciónalo.
4. Es CONCISA — una sola idea por observación. Si un miembro mezcló varios puntos, sepáralos en observaciones distintas.

REGLAS DE SÍNTESIS
- FUSIONA comentarios redundantes: si dos o más miembros señalan lo mismo, redacta UNA sola observación que lo capture (no la repitas por cada miembro).
- AGRUPA por tema y ordena de mayor a menor relevancia (primero lo que bloquea la aprobación: consentimiento, riesgo-beneficio, metodología; luego lo formal o de redacción).
- OMITE lo que no es una observación para el investigador: felicitaciones, acuerdos ("de acuerdo con la IA", "todo correcto"), comentarios puramente procedimentales del comité o notas internas. Si un miembro solo expresó conformidad, no generes observación.
- JERARQUÍA DE FUENTES: las voces del comité mandan. El material del pre-dictamen es respaldo AVALADO por los miembros: úsalo para (a) concretar comentarios escuetos de las voces y (b) redactar las observaciones cuando las voces no contengan deficiencias accionables. NO dupliques: si una voz y el pre-dictamen señalan lo mismo, redacta UNA sola observación.
- OBSERVACIONES NO ATENDIDAS DEL DICTAMEN ANTERIOR: son voces del comité y van PRIMERO en la lista. Redacta una observación por cada una, actualizada con lo que los miembros dicen que falta (no copies la observación original tal cual si los comentarios precisan qué sigue pendiente). No las fusiones entre sí ni las omitas, salvo que la resolución sea "APROBADO".
- Del material del pre-dictamen prioriza: 1º las observaciones críticas del expediente, 2º los hallazgos de los bloques avalados, 3º las sugerencias de mejora (inclúyelas con moderación y solo si encajan con la resolución, p. ej. como observaciones menores).
- NO inventes observaciones sin sustento en las voces o en el material del pre-dictamen. Si NINGUNA fuente contiene deficiencias accionables, devuelve la lista vacía.
- NO cites el nombre del miembro ni su voto en el texto de la observación, ni atribuyas observaciones a "la IA" o "el pre-dictamen": todas se emiten a nombre del comité.

SOBRE LA RESOLUCIÓN
- Si la resolución es "APROBADO": probablemente no hay observaciones obligatorias. Incluye solo sugerencias de mejora si los comentarios las contienen explícitamente; de lo contrario devuelve lista vacía.
- Si es "APROBADO CON OBSERVACIONES MENORES" o "CONDICIONADO A MODIFICACIONES MAYORES": redacta las observaciones que el investigador debe resolver.
- Si es "NO APROBADO": redacta las deficiencias de fondo que motivaron el rechazo.

FORMATO DE RESPUESTA — OBJETO JSON ÚNICO
{
  "observaciones": ["<observación 1>", "<observación 2>", ...],
  "nota_sintesis": "<1-2 frases para el Presidente, MÁXIMO 400 CARACTERES: de qué fuente salió el borrador (comentarios de los miembros, pre-dictamen avalado, o ambos) y cuántos comentarios fusionaste, o si no hubo observaciones accionables. NO repitas aquí el contenido de las observaciones>"
}

Sin texto antes ni después del JSON. Sin markdown. Cada observación entre 10 y 600 caracteres, en una sola línea (sin saltos de línea, viñetas ni numeración dentro del texto). Máximo 30 observaciones. La "nota_sintesis" es una sola cadena de texto de máximo 400 caracteres (no una lista). Si no hay nada que el investigador deba atender, devuelve "observaciones": [] y explícalo brevemente en "nota_sintesis".`;

export type VozMiembro = {
  /** Nombre para que el modelo entienda el origen; NO debe aparecer en el output. */
  nombre: string;
  voto: string;
  comentario_global: string | null;
  motivo_abstencion: string | null;
  bloques: {
    etiqueta: string;
    resultado: string;
    comentario: string;
  }[];
};

/**
 * Hallazgos del pre-dictamen IA que el comité avaló al votar. Solo se incluyen
 * bloques deficientes (parcial/no_cumple) confirmados por al menos un miembro;
 * las observaciones críticas y sugerencias son a nivel expediente.
 */
export type MaterialPreDictamen = {
  bloques: {
    etiqueta: string;
    veredicto: string;
    justificacion: string;
    hallazgos: string[];
  }[];
  criticas: string[];
  sugerencias: string[];
};

/**
 * Observación del acta anterior que al menos un miembro marcó como NO
 * atendida al verificar la versión corregida (rondas 2 en adelante).
 */
export type ObservacionPendiente = {
  numero: number;
  texto: string;
  /** Lo que el investigador dijo haber cambiado (puede venir vacío). */
  respuesta: string;
  noAtendidas: number;
  /** Miembros que la verificaron (atendida + no atendida). */
  verificaron: number;
  /** Qué falta, según quienes la marcaron como no atendida. */
  comentarios: string[];
};

export type DatosResumenObservaciones = {
  titulo: string;
  clave: string;
  resolucion: string;
  voces: VozMiembro[];
  /** Observaciones del acta previa que el comité no da por atendidas. */
  pendientes?: ObservacionPendiente[];
  /** null cuando el protocolo no tiene pre-dictamen o nada fue avalado. */
  preDictamen: MaterialPreDictamen | null;
};

export function buildUserMessageResumenObservaciones(
  datos: DatosResumenObservaciones,
): string {
  const partes: string[] = [];

  partes.push("=== PROTOCOLO ===");
  partes.push(`Clave: ${datos.clave}`);
  partes.push(`Título: ${datos.titulo}`);
  partes.push(`Resolución elegida por el Presidente: ${datos.resolucion}`);

  partes.push("\n=== VOCES DEL COMITÉ ===");
  partes.push(
    "Lo que cada miembro escribió al votar. Sintetiza, fusiona lo repetido y NO menciones nombres ni votos en las observaciones.\n",
  );

  datos.voces.forEach((v, i) => {
    partes.push(`--- Miembro ${i + 1} (${v.nombre}) · voto: ${v.voto} ---`);
    if (v.comentario_global && v.comentario_global.trim().length > 0) {
      partes.push(`Comentario global: ${v.comentario_global.trim()}`);
    }
    if (v.motivo_abstencion && v.motivo_abstencion.trim().length > 0) {
      partes.push(`Motivo de abstención: ${v.motivo_abstencion.trim()}`);
    }
    for (const b of v.bloques) {
      partes.push(
        `Bloque "${b.etiqueta}" (veredicto del miembro: ${b.resultado}): ${b.comentario.trim()}`,
      );
    }
    partes.push("");
  });

  const pendientes = datos.pendientes ?? [];
  if (pendientes.length > 0) {
    partes.push(
      "=== OBSERVACIONES DEL DICTAMEN ANTERIOR QUE EL COMITÉ CONSIDERA NO ATENDIDAS ===",
    );
    partes.push(
      "Marcadas por los miembros al verificar la versión corregida. Van primero en la lista, actualizadas con lo que falta.\n",
    );
    for (const p of pendientes) {
      partes.push(
        `--- Observación ${p.numero} · no atendida según ${p.noAtendidas} de ${p.verificaron} miembros ---`,
      );
      partes.push(`Texto del dictamen anterior: ${p.texto}`);
      partes.push(
        `Respuesta del investigador: ${p.respuesta.trim().length > 0 ? p.respuesta.trim() : "(sin respuesta)"}`,
      );
      for (const c of p.comentarios) partes.push(`Qué falta: ${c}`);
      partes.push("");
    }
  }

  const pd = datos.preDictamen;
  if (pd && (pd.bloques.length > 0 || pd.criticas.length > 0 || pd.sugerencias.length > 0)) {
    partes.push("=== MATERIAL DEL PRE-DICTAMEN IA (avalado por el comité al votar) ===");
    partes.push(
      "Respaldo con jerarquía inferior a las voces. Úsalo para concretar comentarios escuetos o para redactar las observaciones si las voces no contienen deficiencias accionables.\n",
    );
    for (const b of pd.bloques) {
      partes.push(`--- Bloque "${b.etiqueta}" · veredicto del pre-dictamen: ${b.veredicto} ---`);
      if (b.justificacion) partes.push(`Justificación: ${b.justificacion}`);
      for (const h of b.hallazgos) {
        partes.push(`Hallazgo: ${h}`);
      }
      partes.push("");
    }
    if (pd.criticas.length > 0) {
      partes.push("Observaciones críticas del expediente:");
      for (const c of pd.criticas) partes.push(`- ${c}`);
      partes.push("");
    }
    if (pd.sugerencias.length > 0) {
      partes.push("Sugerencias de mejora (opcionales, usar con moderación):");
      for (const s of pd.sugerencias) partes.push(`- ${s}`);
      partes.push("");
    }
  }

  partes.push(
    "Devuelve el JSON con la lista de observaciones sintetizadas según las instrucciones del sistema.",
  );

  return partes.join("\n");
}
