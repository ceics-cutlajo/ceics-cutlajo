"use server";

/**
 * Acciones del investigador en el ciclo de observaciones: guardar la
 * respuesta a cada observación del acta (qué cambió y dónde) mientras
 * corrige. El envío mismo sigue en `lib/protocolos/actions.ts`, que exige que
 * las respuestas estén completas.
 */
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { verificarPropiedadEditable } from "@/lib/protocolos/autorizacion";
import {
  MAX_CARACTERES_RESPUESTA,
  estaEnCorreccion,
  rondaEnPreparacion,
  validarRespuestasInvestigador,
} from "./reglas";
import {
  estadoEsquemaVerificacion,
  listarRespuestasObservaciones,
  obtenerContextoRonda,
} from "./queries";

export type ActionResult<T = void> =
  | { ok: true; data?: T }
  | { ok: false; error: string };

const entradaSchema = z.object({
  protocoloId: z.string().uuid(),
  respuestas: z
    .array(
      z.object({
        numero: z.number().int().min(1).max(200),
        respuesta: z
          .string()
          .max(
            MAX_CARACTERES_RESPUESTA,
            `Cada respuesta admite hasta ${MAX_CARACTERES_RESPUESTA} caracteres.`,
          ),
      }),
    )
    .max(200),
});

export type RespuestasGuardadas = {
  /** Números de observación que siguen sin respuesta suficiente. */
  faltantes: number[];
  total: number;
};

/**
 * Guarda (o actualiza) las respuestas del investigador. Admite avances
 * parciales: lo que falte se exige al enviar, no al guardar.
 */
export async function guardarRespuestasObservacionesAction(input: {
  protocoloId: string;
  respuestas: { numero: number; respuesta: string }[];
}): Promise<ActionResult<RespuestasGuardadas>> {
  const parsed = entradaSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.errors[0]?.message ?? "Datos inválidos." };
  }
  const { protocoloId, respuestas } = parsed.data;

  const check = await verificarPropiedadEditable(protocoloId);
  if (!check.ok) return check;
  if (!estaEnCorreccion(check.estado)) {
    return {
      ok: false,
      error: "Las respuestas se capturan mientras atiendes las observaciones de un acta.",
    };
  }

  const admin = createAdminClient();
  const esquema = await estadoEsquemaVerificacion(admin);
  if (esquema === "pendiente") {
    return {
      ok: false,
      error: "La respuesta por observación todavía no está habilitada en la plataforma.",
    };
  }
  if (esquema === "error") {
    return {
      ok: false,
      error: "No se pudieron guardar tus respuestas. Inténtalo de nuevo en unos segundos.",
    };
  }

  const ronda = rondaEnPreparacion(check.estado, check.rondaActual);
  const contexto = await obtenerContextoRonda(protocoloId, ronda, admin);
  if (contexto.observaciones.length === 0) {
    return { ok: false, error: "El acta no tiene observaciones que responder." };
  }

  // Solo se aceptan números que existen en el acta; si un número llega
  // repetido, vale el último.
  const textoPorNumero = new Map(contexto.observaciones.map((o) => [o.numero, o.texto]));
  const ahora = new Date().toISOString();
  const porNumero = new Map<number, string>();
  for (const r of respuestas) {
    if (textoPorNumero.has(r.numero)) porNumero.set(r.numero, r.respuesta.trim());
  }
  const filas = [...porNumero.entries()].map(([numero, respuesta]) => ({
    protocolo_id: protocoloId,
    ronda,
    numero,
    observacion: textoPorNumero.get(numero) as string,
    respuesta,
    updated_at: ahora,
  }));

  if (filas.length > 0) {
    const { error } = await admin
      .from("protocolo_respuestas_observaciones")
      .upsert(filas, { onConflict: "protocolo_id,ronda,numero" });
    if (error) {
      console.error("[guardarRespuestasObservacionesAction]", error.message);
      return { ok: false, error: "No se pudieron guardar tus respuestas. Inténtalo de nuevo." };
    }
  }

  const guardadas = await listarRespuestasObservaciones(protocoloId, ronda, admin);
  const validacion = validarRespuestasInvestigador(contexto.observaciones, guardadas);

  revalidatePath(`/protocolo/${protocoloId}`);
  revalidatePath(`/protocolo/${protocoloId}/editar`);
  return {
    ok: true,
    data: {
      faltantes: validacion.ok ? [] : validacion.faltantes,
      total: contexto.observaciones.length,
    },
  };
}
