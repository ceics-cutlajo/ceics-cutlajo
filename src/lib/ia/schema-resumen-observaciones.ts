/**
 * Schema Zod del Job 3 — Resumen de observaciones.
 *
 * El modelo recibe los comentarios crudos que cada miembro del comité dejó al
 * votar (comentario global + comentarios por bloque + motivos de abstención) y
 * los sintetiza en una lista de observaciones formales, accionables y dirigidas
 * al investigador. El resultado NO se persiste: alimenta el textarea del
 * formulario de dictamen para que el Presidente/Secretario lo revise, edite y
 * finalmente lo guarde en `actas.observaciones` al emitir.
 *
 * DISEÑO: el esquema NORMALIZA en lugar de RECHAZAR. Antes, una nota de
 * síntesis de 601 caracteres tiraba el borrador completo con "String must
 * contain at most 600 character(s)" aunque las observaciones fueran válidas.
 * Ahora los topes de longitud se recortan (con "…" visible) y los renglones
 * demasiado cortos se descartan; solo un JSON estructuralmente inválido
 * (sin `observaciones`, tipos incorrectos) sigue siendo un error de formato.
 *
 * Cada observación cumple el contrato de `emitirDictamenInputSchema`
 * (mínimo 10 caracteres por observación) y ocupa UNA sola línea, porque el
 * cliente las une con "\n" y al emitir vuelve a separarlas por línea.
 *
 * Los topes del prompt (600 chars/observación, 400 chars/nota) son más
 * estrictos que los de aquí a propósito: el prompt guía al modelo, el esquema
 * es la red de seguridad.
 */
import { z } from "zod";

export const MAX_OBSERVACIONES = 30;
/** Contrato de `emitirDictamenInputSchema`. */
export const MIN_CHARS_OBSERVACION = 10;
export const MAX_CHARS_OBSERVACION = 1200;
export const MAX_CHARS_NOTA_SINTESIS = 900;

/** Colapsa saltos de línea y espacios repetidos en una sola línea. */
function unaLinea(texto: string): string {
  return texto.replace(/\s+/g, " ").trim();
}

/** Recorta al tope dejando una elipsis visible para quien edita el borrador. */
function recortar(texto: string, max: number): string {
  if (texto.length <= max) return texto;
  return `${texto.slice(0, max - 1).trimEnd()}…`;
}

export const resumenObservacionesSchema = z.object({
  // Una observación por elemento; el cliente las une con "\n" para el textarea.
  observaciones: z.array(z.string()).transform((lista) => {
    const vistas = new Set<string>();
    const limpias: string[] = [];
    for (const cruda of lista) {
      const texto = recortar(unaLinea(cruda), MAX_CHARS_OBSERVACION);
      if (texto.length < MIN_CHARS_OBSERVACION) continue;
      if (vistas.has(texto)) continue; // duplicado exacto
      vistas.add(texto);
      limpias.push(texto);
      if (limpias.length >= MAX_OBSERVACIONES) break;
    }
    return limpias;
  }),
  // Nota breve de síntesis (opcional). No va al acta; es contexto para el
  // Presidente sobre cómo se construyó el borrador. Acepta null/ausente.
  nota_sintesis: z
    .string()
    .nullish()
    .transform((nota) => {
      const texto = nota ? unaLinea(nota) : "";
      return texto.length > 0
        ? recortar(texto, MAX_CHARS_NOTA_SINTESIS)
        : undefined;
    }),
});

export type ResumenObservaciones = z.infer<typeof resumenObservacionesSchema>;
