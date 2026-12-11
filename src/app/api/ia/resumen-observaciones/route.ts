/**
 * POST /api/ia/resumen-observaciones  (Job 3)
 *
 * Sintetiza los comentarios que los miembros del comité dejaron al votar
 * (comentario global + motivos de abstención + comentarios por bloque) en una
 * lista de observaciones formales y accionables dirigidas al Investigador
 * Principal.
 *
 * Como material de respaldo incluye los hallazgos del pre-dictamen IA que el
 * comité AVALÓ al votar (bloques parcial/no_cumple confirmados por al menos un
 * miembro con `acordado_con_ia` o con su propio veredicto), más las
 * observaciones críticas y sugerencias del pre-informe. Así el borrador no
 * queda vacío cuando los miembros votan "aprobar con observaciones" sin
 * escribir comentarios (caso protocolo 2026-032).
 *
 * Disparado on-demand desde el formulario de dictamen del Presidente/Secretario
 * (botón "Generar borrador con IA"). El resultado NO se persiste: se devuelve al
 * cliente para rellenar el textarea de observaciones, que el Presidente revisa y
 * edita antes de emitir el acta. Solo se persiste un evento de auditoría.
 */
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  getAnthropicClient,
  MAX_TOKENS_RESUMEN_OBSERVACIONES,
  MODELO_RESUMEN_OBSERVACIONES,
} from "@/lib/ia/anthropic-client";
import {
  SYSTEM_PROMPT_RESUMEN_OBSERVACIONES,
  buildUserMessageResumenObservaciones,
  type VozMiembro,
  type MaterialPreDictamen,
  type ObservacionPendiente,
} from "@/lib/ia/prompt-resumen-observaciones";
import {
  listarVerificacionRonda,
  obtenerContextoRonda,
} from "@/lib/reevaluacion/queries";
import { resumirVerificacion } from "@/lib/reevaluacion/reglas";
import { resumenObservacionesSchema } from "@/lib/ia/schema-resumen-observaciones";
import { resolucionDesdeRecomendacion } from "@/lib/actas/schemas";
import { ETIQUETAS_CATEGORIA, type Categoria } from "@/lib/checklist";

export const maxDuration = 60;
export const dynamic = "force-dynamic";

const bodySchema = z.object({
  protocoloId: z.string().uuid(),
});

// Solo quien emite el acta puede generar el borrador de observaciones.
const ROLES_EMISORES = new Set([
  "presidente",
  "comite_secretario",
  "admin_sistema",
]);

function votoLegible(voto_global: string, conflicto: boolean): string {
  if (voto_global === "abstener" || conflicto) return "Abstención";
  if (voto_global === "no_aprobar") return "En contra";
  return "A favor";
}

export async function POST(req: NextRequest) {
  // 1. Parse body
  let body: z.infer<typeof bodySchema>;
  try {
    body = bodySchema.parse(await req.json());
  } catch {
    return NextResponse.json(
      { ok: false, error: "bad-request", message: "protocoloId requerido (uuid)" },
      { status: 400 },
    );
  }

  // 2. Auth + rol emisor
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user?.email) {
    return NextResponse.json({ ok: false, error: "no-auth" }, { status: 401 });
  }

  const admin = createAdminClient();
  const { data: usuario } = await admin
    .from("usuarios")
    .select("id")
    .eq("email", user.email)
    .single();
  if (!usuario) {
    return NextResponse.json({ ok: false, error: "no-profile" }, { status: 403 });
  }

  const { data: rolesRows } = await admin
    .from("usuario_roles")
    .select("rol")
    .eq("usuario_id", usuario.id);
  const roles = (rolesRows ?? []).map((r) => r.rol as string);
  if (!roles.some((r) => ROLES_EMISORES.has(r))) {
    return NextResponse.json(
      {
        ok: false,
        error: "forbidden",
        message: "Solo Presidencia o Secretaría pueden generar el borrador de observaciones.",
      },
      { status: 403 },
    );
  }

  // 3. Protocolo
  const { data: prot } = await admin
    .from("protocolos")
    .select("id, clave, titulo, estado, recomendacion_comite, ronda_actual")
    .eq("id", body.protocoloId)
    .single();
  if (!prot) {
    return NextResponse.json(
      { ok: false, error: "protocolo-no-encontrado" },
      { status: 404 },
    );
  }

  // 4. Evaluaciones del comité DE LA RONDA EN CURSO (cabecera + nombre del
  // miembro). Antes se mezclaban los votos de todas las rondas: el borrador de
  // la ronda 2 repetía observaciones que el comité ya había dado por atendidas.
  const rondaActual = (prot.ronda_actual as number | null) ?? 1;
  const { data: evals } = await admin
    .from("evaluaciones")
    .select(
      "id, miembro_id, voto_global, comentario_global, conflicto_interes, motivo_abstencion, usuarios:miembro_id(nombre, apellido_paterno)",
    )
    .eq("protocolo_id", body.protocoloId)
    .eq("ronda", rondaActual);

  if (!evals || evals.length === 0) {
    return NextResponse.json({
      ok: true,
      observaciones: [],
      nota_sintesis:
        rondaActual > 1
          ? `Aún no hay votos del comité registrados en la ronda ${rondaActual}; redacta las observaciones manualmente.`
          : "Aún no hay votos del comité registrados para este protocolo; redacta las observaciones manualmente.",
    });
  }

  // 5. Comentarios por bloque (solo los que tienen texto)
  const evalIds = evals.map((e) => e.id);
  const { data: bloquesRows } = await admin
    .from("evaluaciones_bloques")
    .select("evaluacion_id, bloque, resultado, comentario")
    .in("evaluacion_id", evalIds);

  const bloquesPorEval = new Map<
    string,
    { etiqueta: string; resultado: string; comentario: string }[]
  >();
  for (const b of bloquesRows ?? []) {
    if (!b.comentario || b.comentario.trim().length === 0) continue;
    const lista = bloquesPorEval.get(b.evaluacion_id) ?? [];
    const cat = b.bloque as Categoria;
    lista.push({
      etiqueta: ETIQUETAS_CATEGORIA[cat] ?? (b.bloque as string),
      resultado: (b.resultado as string) ?? "—",
      comentario: b.comentario,
    });
    bloquesPorEval.set(b.evaluacion_id, lista);
  }

  // 6. Armar las "voces" del comité
  const voces: VozMiembro[] = evals.map((e) => {
    const u = e.usuarios as unknown as {
      nombre: string;
      apellido_paterno: string;
    } | null;
    return {
      nombre: u ? `${u.nombre} ${u.apellido_paterno}` : "(miembro)",
      voto: votoLegible(e.voto_global as string, e.conflicto_interes),
      comentario_global: e.comentario_global ?? null,
      motivo_abstencion: e.motivo_abstencion ?? null,
      bloques: bloquesPorEval.get(e.id) ?? [],
    };
  });

  // 6.5 Material de respaldo: hallazgos del pre-dictamen que el comité avaló.
  // "Avalado" = al menos un miembro marcó ese bloque como parcial/no_cumple al
  // votar (confirmando a la IA o con veredicto propio).
  const bloquesAvalados = new Set<string>();
  for (const b of bloquesRows ?? []) {
    const res = b.resultado as string | null;
    if (res === "parcial" || res === "no_cumple") {
      bloquesAvalados.add(b.bloque as string);
    }
  }
  const materialPre = await construirMaterialPreDictamen(
    admin,
    body.protocoloId,
    bloquesAvalados,
    rondaActual,
  );

  // 6.6 Rondas posteriores: observaciones del acta anterior que algún miembro
  // marcó como NO atendidas al verificar (migración 028). Son la materia prima
  // más directa de las observaciones de esta ronda.
  let pendientes: ObservacionPendiente[] = [];
  if (rondaActual > 1) {
    const contexto = await obtenerContextoRonda(body.protocoloId, rondaActual, admin);
    if (contexto.disponible && contexto.observaciones.length > 0) {
      const respuestas = new Map(
        contexto.respuestas.map((r) => [r.numero, r.respuesta]),
      );
      pendientes = resumirVerificacion(
        contexto.observaciones,
        await listarVerificacionRonda(body.protocoloId, rondaActual, admin),
      )
        .filter((m) => m.noAtendidas > 0)
        .map((m) => ({
          numero: m.numero,
          texto: m.texto,
          respuesta: respuestas.get(m.numero) ?? "",
          noAtendidas: m.noAtendidas,
          verificaron: m.atendidas + m.noAtendidas,
          comentarios: m.comentarios,
        }));
    }
  }

  // ¿Hay algo que sintetizar?
  const hayContenido =
    pendientes.length > 0 ||
    voces.some(
      (v) =>
        (v.comentario_global && v.comentario_global.trim().length > 0) ||
        (v.motivo_abstencion && v.motivo_abstencion.trim().length > 0) ||
        v.bloques.length > 0,
    );
  if (!hayContenido && !materialPre) {
    return NextResponse.json({
      ok: true,
      observaciones: [],
      nota_sintesis:
        "El comité no dejó comentarios escritos al votar y el pre-dictamen no tiene hallazgos avalados; no hay observaciones que sintetizar. Redáctalas manualmente si la resolución lo requiere.",
    });
  }

  const resolucion = resolucionDesdeRecomendacion(prot.recomendacion_comite);

  // 7. Llamar a Haiku (1 sola llamada)
  const inicio = Date.now();
  try {
    const anthropic = getAnthropicClient();
    const response = await anthropic.messages.create({
      model: MODELO_RESUMEN_OBSERVACIONES,
      max_tokens: MAX_TOKENS_RESUMEN_OBSERVACIONES,
      system: SYSTEM_PROMPT_RESUMEN_OBSERVACIONES,
      messages: [
        {
          role: "user",
          content: buildUserMessageResumenObservaciones({
            titulo: prot.titulo,
            clave: prot.clave ?? "(sin clave)",
            resolucion,
            voces,
            pendientes,
            preDictamen: materialPre,
          }),
        },
      ],
    });

    const textBlock = response.content.find((b) => b.type === "text");
    if (!textBlock || textBlock.type !== "text") {
      throw new Error("La IA no devolvió texto.");
    }
    const rawJson = extractJsonObject(textBlock.text);
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawJson);
    } catch (e) {
      throw new Error(
        "JSON inválido en la respuesta IA: " +
          (e instanceof Error ? e.message : String(e)),
      );
    }
    const validado = resumenObservacionesSchema.safeParse(parsed);
    if (!validado.success) {
      const issues = validado.error.errors
        .slice(0, 5)
        .map((er) => `${er.path.join(".") || "(root)"}: ${er.message}`)
        .join("; ");
      throw new Error(`El borrador no cumple el formato esperado: ${issues}`);
    }

    const duracionSegundos = Math.round((Date.now() - inicio) / 1000);

    // 8. Evento de auditoría (no se persiste el contenido del borrador)
    await admin.from("protocolo_eventos").insert({
      protocolo_id: body.protocoloId,
      tipo: "resumen_observaciones_generado",
      descripcion: `Borrador IA de observaciones generado (${validado.data.observaciones.length} observaciones) por ${user.email}`,
      datos: {
        modelo: MODELO_RESUMEN_OBSERVACIONES,
        duracion_segundos: duracionSegundos,
        observaciones_generadas: validado.data.observaciones.length,
        tokens_input: response.usage.input_tokens,
        tokens_output: response.usage.output_tokens,
        uso_pre_dictamen: materialPre != null,
        bloques_pre_dictamen: materialPre?.bloques.length ?? 0,
      },
    });

    return NextResponse.json({
      ok: true,
      observaciones: validado.data.observaciones,
      nota_sintesis: validado.data.nota_sintesis ?? null,
      duracion_segundos: duracionSegundos,
    });
  } catch (e) {
    const mensaje =
      e instanceof Error ? e.message : "Error desconocido generando el borrador.";
    await admin.from("protocolo_eventos").insert({
      protocolo_id: body.protocoloId,
      tipo: "resumen_observaciones_error",
      descripcion: `Falló la generación del borrador de observaciones: ${mensaje.slice(0, 300)}`,
    });
    return NextResponse.json(
      { ok: false, error: "ia-error", message: mensaje },
      { status: 500 },
    );
  }
}

/**
 * Arma el material de respaldo desde el pre-informe más reciente del protocolo.
 * Solo incluye bloques deficientes (parcial/no_cumple) que el comité avaló al
 * votar; las observaciones críticas y sugerencias del expediente se incluyen
 * siempre que existan. Devuelve null si no hay pre-informe o nada utilizable.
 */
async function construirMaterialPreDictamen(
  admin: ReturnType<typeof createAdminClient>,
  protocoloId: string,
  bloquesAvalados: Set<string>,
  ronda: number,
): Promise<MaterialPreDictamen | null> {
  // El pre-dictamen de ESTA ronda (version = ronda), no "el más reciente".
  const { data: preInf } = await admin
    .from("pre_informes")
    .select("contenido, observaciones_criticas, sugerencias")
    .eq("protocolo_id", protocoloId)
    .eq("version", ronda)
    .maybeSingle();
  if (!preInf) return null;

  const soloTextos = (v: unknown, max: number, tope: number): string[] =>
    Array.isArray(v)
      ? v
          .filter((x): x is string => typeof x === "string" && x.trim().length > 0)
          .slice(0, max)
          .map((x) => x.trim().slice(0, tope))
      : [];

  type ItemPre = { id?: unknown; resultado?: unknown; observacion?: unknown };
  type BloquePre = {
    resultado?: unknown;
    justificacion?: unknown;
    items_evaluados?: unknown;
  };
  const contenido = preInf.contenido as unknown as {
    bloques?: Record<string, BloquePre | null>;
  } | null;

  const bloques: MaterialPreDictamen["bloques"] = [];
  for (const [cat, b] of Object.entries(contenido?.bloques ?? {})) {
    const veredicto = typeof b?.resultado === "string" ? b.resultado : "";
    if (veredicto !== "parcial" && veredicto !== "no_cumple") continue;
    if (!bloquesAvalados.has(cat)) continue;
    const items = Array.isArray(b?.items_evaluados)
      ? (b.items_evaluados as ItemPre[])
      : [];
    const hallazgos = items
      .filter((it) => it.resultado === "parcial" || it.resultado === "no_cumple")
      .map((it) => {
        const id = typeof it.id === "string" ? it.id : "ítem";
        const obs = typeof it.observacion === "string" ? it.observacion.trim() : "";
        return obs ? `${id}: ${obs}`.slice(0, 300) : "";
      })
      .filter((h) => h.length > 0)
      .slice(0, 8);
    bloques.push({
      etiqueta: ETIQUETAS_CATEGORIA[cat as Categoria] ?? cat,
      veredicto: veredicto === "no_cumple" ? "no cumple" : "cumple parcialmente",
      justificacion:
        typeof b?.justificacion === "string"
          ? b.justificacion.trim().slice(0, 900)
          : "",
      hallazgos,
    });
  }

  const criticas = soloTextos(preInf.observaciones_criticas, 10, 600);
  const sugerencias = soloTextos(preInf.sugerencias, 12, 400);

  if (bloques.length === 0 && criticas.length === 0 && sugerencias.length === 0) {
    return null;
  }
  return { bloques, criticas, sugerencias };
}

/**
 * El modelo a veces envuelve el JSON en markdown o añade preámbulo pese al
 * system prompt. Extrae el primer objeto JSON balanceado.
 */
function extractJsonObject(text: string): string {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fenced) return fenced[1].trim();
  const first = text.indexOf("{");
  const last = text.lastIndexOf("}");
  if (first !== -1 && last !== -1 && last > first) {
    return text.slice(first, last + 1);
  }
  return text;
}
