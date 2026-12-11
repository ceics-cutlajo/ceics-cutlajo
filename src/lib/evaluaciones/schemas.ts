import { z } from "zod";
import { CATEGORIAS } from "@/lib/checklist";

const resultadoSchema = z.enum(["cumple", "no_cumple", "parcial", "no_aplica"]);

export const bloqueVotoInputSchema = z
  .object({
    bloque: z.enum(CATEGORIAS),
    acordado_con_ia: z.boolean(),
    resultado: resultadoSchema,
    comentario: z.string().max(2000).nullable(),
  })
  .refine(
    (b) => b.acordado_con_ia || (b.comentario != null && b.comentario.trim().length >= 10),
    {
      message:
        "Si discrepas con la IA, el comentario es obligatorio (mínimo 10 caracteres).",
      path: ["comentario"],
    },
  );

/**
 * Verificación de UNA observación del acta anterior (rondas 2 en adelante):
 * ¿quedó atendida? Si no, el comentario explica qué falta.
 */
export const marcaVerificacionSchema = z.object({
  numero: z.number().int().min(1).max(200),
  atendida: z.boolean(),
  comentario: z.string().max(2000).optional().nullable(),
});
export type MarcaVerificacionInput = z.infer<typeof marcaVerificacionSchema>;

export const evaluacionInputSchema = z.object({
  protocoloId: z.string().uuid(),
  comentarioGlobal: z.string().max(2000).optional().nullable(),
  // Solo en re-evaluación (ronda > 1): verificación por observación que
  // acompaña a los 11 bloques.
  verificacion: z.array(marcaVerificacionSchema).max(200).optional(),
  bloques: z.array(bloqueVotoInputSchema).length(11, {
    message: "Debes emitir veredicto sobre los 11 bloques temáticos.",
  }),
  // Dictamen final elegido por el evaluador. La evaluación por bloque solo
  // SUGIERE un voto; el evaluador tiene la última palabra. Si se omite, el
  // servidor usa la sugerencia derivada de los bloques.
  votoFinal: z
    .enum(["aprobar", "aprobar_con_observaciones", "no_aprobar", "abstener"])
    .optional(),
});

export type EvaluacionInput = z.infer<typeof evaluacionInputSchema>;
export type BloqueVotoInput = z.infer<typeof bloqueVotoInputSchema>;

/**
 * Voto ligero de la verificación de observaciones menores: el miembro marca
 * cada observación y da su conformidad. No lleva los 11 bloques.
 */
export const verificacionInputSchema = z.object({
  protocoloId: z.string().uuid(),
  voto: z.enum(["aprobar", "aprobar_con_observaciones"]),
  comentarioGlobal: z.string().max(2000).optional().nullable(),
  marcas: z
    .array(marcaVerificacionSchema)
    .min(1, "Indica si se atendió cada observación.")
    .max(200),
});
export type VerificacionInput = z.infer<typeof verificacionInputSchema>;

export const abstencionCoiInputSchema = z.object({
  protocoloId: z.string().uuid(),
  motivo: z
    .string()
    .max(500)
    .optional()
    .nullable()
    .transform((v) => (v && v.trim().length > 0 ? v.trim() : null)),
});
export type AbstencionCoiInput = z.infer<typeof abstencionCoiInputSchema>;
