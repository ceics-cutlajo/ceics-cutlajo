/**
 * POST /api/ia/pre-dictamen
 *
 * Genera un pre-dictamen del comité contrastando el protocolo contra los 100
 * ítems del checklist maestro (agrupados en 11 bloques temáticos). El resultado
 * se escribe en la tabla `pre_informes` y queda disponible para que cada miembro
 * del comité lo valide o discrepe en la pantalla `/comite/protocolo/[id]`.
 *
 * Disparado on-demand desde el cliente: la primera vez que un miembro abre
 * `/comite/protocolo/[id]`, si no hay pre_informe vigente, este handler corre.
 * Idempotente: si ya hay un pre_informe activo, devuelve `skipped: true`.
 */
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  getAnthropicClient,
  MAX_TOKENS_PRE_DICTAMEN,
  MODELO_PRE_DICTAMEN,
} from "@/lib/ia/anthropic-client";
import {
  SYSTEM_PROMPT_PRE_DICTAMEN,
  buildUserMessagePreDictamen,
  GRUPOS_BLOQUES,
} from "@/lib/ia/prompt-pre-dictamen";
import {
  preDictamenSchema,
  preDictamenParcialSchema,
  CATEGORIAS_BLOQUE,
  type PreDictamenParcial,
  type PreDictamen,
} from "@/lib/ia/schema-pre-dictamen";
import {
  agruparPorCategoria,
  filtrarPorAplicabilidad,
  ETIQUETAS_CATEGORIA,
  type Categoria,
} from "@/lib/checklist";
import { extraerTextoDeBuffer } from "@/lib/protocolos/extraccion";
import { listarRespuestasObservaciones } from "@/lib/reevaluacion/queries";
import {
  parsearObservacionesActa,
  textoObservacionesConRespuestas,
} from "@/lib/reevaluacion/reglas";
import { resolverTextoFuenteRonda } from "@/lib/ia/texto-fuente-ronda";
import { ETIQUETAS_DOCUMENTO, TIPO_ANEXO, type TipoDocumento } from "@/lib/protocolos/schemas";

export const maxDuration = 300;
export const dynamic = "force-dynamic";

const bodySchema = z.object({
  protocoloId: z.string().uuid(),
});

const BUCKET_PROTOCOLOS = "protocolos";

const ROLES_COMITE = new Set([
  "comite_vocal",
  "comite_secretario",
  "presidente",
  "admin_sistema",
]);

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

  // 2. Auth + rol comité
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
  if (!roles.some((r) => ROLES_COMITE.has(r))) {
    return NextResponse.json(
      { ok: false, error: "forbidden", message: "Solo miembros del comité pueden generar el pre-dictamen." },
      { status: 403 },
    );
  }

  // 3. Cargar protocolo + IP + texto_fuente
  const { data: prot } = await admin
    .from("protocolos")
    .select(
      "id, titulo, resumen, area_conocimiento_id, tipo_investigacion_id, clasificacion_riesgo, involucra_humanos, involucra_menores, involucra_datos_geneticos, involucra_medicamento, solicita_dispensa_consentimiento, objetivo_general, objetivos_especificos, criterios_inclusion, criterios_exclusion, metodologia, cronograma, investigador_principal_id, estado, ronda_actual",
    )
    .eq("id", body.protocoloId)
    .single();
  if (!prot) {
    return NextResponse.json(
      { ok: false, error: "protocolo-no-encontrado" },
      { status: 404 },
    );
  }
  if (!["en_evaluacion_ia", "en_revision_comite", "listo_dictamen"].includes(prot.estado)) {
    return NextResponse.json(
      {
        ok: false,
        error: "estado-invalido",
        message: `El protocolo debe estar enviado al comité (estado actual: ${prot.estado}).`,
      },
      { status: 422 },
    );
  }

  // 4. ¿Ya existe un pre_informe PARA LA RONDA ACTUAL? → idempotente.
  // En el ciclo de re-evaluación, cada ronda genera su propio pre_informe
  // (version = ronda_actual). No basta con "existe alguno": una ronda 2 debe
  // generar la versión 2 aunque la 1 ya exista.
  const rondaActual = (prot.ronda_actual as number | null) ?? 1;
  const { data: preInformeRonda } = await admin
    .from("pre_informes")
    .select("id")
    .eq("protocolo_id", body.protocoloId)
    .eq("version", rondaActual)
    .maybeSingle();
  if (preInformeRonda) {
    // Autocorrección: si el pre-informe existe pero el protocolo se quedó en
    // en_evaluacion_ia (falló el UPDATE de estado en una corrida previa),
    // repararlo aquí para que el comité pueda votar.
    if (prot.estado === "en_evaluacion_ia") {
      const { error: errReparar } = await admin
        .from("protocolos")
        .update({ estado: "en_revision_comite" })
        .eq("id", body.protocoloId)
        .eq("estado", "en_evaluacion_ia");
      if (errReparar) {
        console.error("[pre-dictamen] autocorrección de estado falló:", errReparar.message);
      }
    }
    return NextResponse.json({
      ok: true,
      skipped: true,
      reason: "pre-informe-ya-existe",
      pre_informe_id: preInformeRonda.id,
    });
  }

  // 5. Texto del documento principal QUE CORRESPONDE A ESTA RONDA: el archivo
  // vigente si es posterior a la extracción inicial (versión corregida o
  // archivo reemplazado); si no, el texto que ya guardó la extracción.
  const fuenteTexto = await resolverTextoFuenteRonda(admin, body.protocoloId);

  // 6. Nombre del IP
  const { data: ipUsuario } = await admin
    .from("usuarios")
    .select("nombre, apellido_paterno, apellido_materno")
    .eq("id", prot.investigador_principal_id)
    .single();
  const ipNombre = ipUsuario
    ? `${ipUsuario.nombre} ${ipUsuario.apellido_paterno}${ipUsuario.apellido_materno ? " " + ipUsuario.apellido_materno : ""}`
    : "(IP desconocido)";

  // 7. Filtrar checklist por aplicabilidad
  const todosAgrupados = agruparPorCategoria();
  const filtradoPorCategoria: Record<Categoria, typeof todosAgrupados[Categoria]> = {
    identificacion: [],
    estructura_cientifica: [],
    metodologia: [],
    riesgo_beneficio: [],
    consentimiento: [],
    poblaciones_vulnerables: [],
    confidencialidad_datos: [],
    productos_salud: [],
    gobernanza_cei: [],
    transparencia_publicacion: [],
    aspectos_economicos: [],
  };
  for (const cat of CATEGORIAS_BLOQUE) {
    filtradoPorCategoria[cat] = filtrarPorAplicabilidad(todosAgrupados[cat], {
      tipo_investigacion: prot.tipo_investigacion_id,
      involucra_humanos: prot.involucra_humanos,
      involucra_menores: prot.involucra_menores,
      involucra_datos_geneticos: prot.involucra_datos_geneticos,
    });
  }

  // 8. Llamar a Sonnet 3 veces en paralelo, una por grupo de bloques
  const inicio = Date.now();
  try {
    const anthropic = getAnthropicClient();
    const documentosPaquete = await cargarDocumentosPaquete(admin, body.protocoloId);

    // Re-evaluación dirigida: en rondas > 1 traemos las observaciones del acta
    // de la ronda previa para que la IA verifique si fueron atendidas.
    let observacionesPrevias: string | null = null;
    let observacionesConRespuestas = false;
    if (rondaActual > 1) {
      const { data: actaPrevia } = await admin
        .from("actas")
        .select("observaciones, numero_oficio")
        .eq("protocolo_id", body.protocoloId)
        .lt("ronda", rondaActual)
        .order("ronda", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (actaPrevia?.observaciones) {
        // Con la migración 028 el investigador responde cada observación: la
        // IA la recibe bajo la observación para saber dónde buscar el cambio.
        const respuestas = (
          await listarRespuestasObservaciones(body.protocoloId, rondaActual, admin)
        ).filter((r) => r.respuesta.trim().length > 0);
        observacionesConRespuestas = respuestas.length > 0;
        observacionesPrevias = `Oficio ${actaPrevia.numero_oficio}:\n${
          observacionesConRespuestas
            ? textoObservacionesConRespuestas(
                parsearObservacionesActa(actaPrevia.observaciones),
                respuestas,
              )
            : actaPrevia.observaciones
        }`;
      }
    }

    const datosPrompt = {
      titulo: prot.titulo,
      resumen: prot.resumen,
      area_conocimiento_id: prot.area_conocimiento_id,
      tipo_investigacion_id: prot.tipo_investigacion_id,
      clasificacion_riesgo: prot.clasificacion_riesgo,
      involucra_humanos: prot.involucra_humanos,
      involucra_menores: prot.involucra_menores,
      involucra_datos_geneticos: prot.involucra_datos_geneticos,
      involucra_medicamento: prot.involucra_medicamento,
      solicita_dispensa_consentimiento: prot.solicita_dispensa_consentimiento,
      objetivo_general: prot.objetivo_general,
      objetivos_especificos: (prot.objetivos_especificos as string[] | null) ?? [],
      criterios_inclusion: (prot.criterios_inclusion as string[] | null) ?? [],
      criterios_exclusion: (prot.criterios_exclusion as string[] | null) ?? [],
      metodologia: prot.metodologia,
      cronograma:
        (prot.cronograma as { etapa: string; inicio?: string; fin?: string }[] | null) ?? [],
      ip_nombre: ipNombre,
      texto_fuente: fuenteTexto.texto,
      documentos: documentosPaquete,
      observaciones_previas: observacionesPrevias,
      observaciones_previas_con_respuestas: observacionesConRespuestas,
    };

    const parciales = await Promise.all(
      GRUPOS_BLOQUES.map(async (grupo) => {
        const response = await anthropic.messages.create(
          {
            model: MODELO_PRE_DICTAMEN,
            max_tokens: MAX_TOKENS_PRE_DICTAMEN,
            system: SYSTEM_PROMPT_PRE_DICTAMEN,
            messages: [
              {
                role: "user",
                content: buildUserMessagePreDictamen(datosPrompt, filtradoPorCategoria, grupo),
              },
            ],
          },
          // El cliente compartido tiene timeout default de 55s, insuficiente para
          // Sonnet sobre documentos largos. Subimos a 290s (bajo maxDuration=300).
          // maxRetries:0 — un reintento tras timeout arrancaría a los ~290s y
          // Vercel mataría el proceso a los 300s sin correr el catch (mismo
          // patrón del bug del spinner). Mejor fallar limpio: no queda
          // pre_informe escrito, así que se puede relanzar la generación.
          { timeout: 290_000, maxRetries: 0 },
        );
        const textBlock = response.content.find((b) => b.type === "text");
        if (!textBlock || textBlock.type !== "text") {
          throw new Error(`Respuesta IA sin texto para grupo ${grupo.join(",")}.`);
        }
        const rawJson = extractJsonObject(textBlock.text);
        let parsed: unknown;
        try {
          parsed = JSON.parse(rawJson);
        } catch (e) {
          throw new Error(
            `JSON inválido para grupo ${grupo.join(",")}: ` +
              (e instanceof Error ? e.message : String(e)),
          );
        }
        const validado = preDictamenParcialSchema.safeParse(parsed);
        if (!validado.success) {
          const issues = validado.error.errors
            .slice(0, 5)
            .map((er) => `${er.path.join(".") || "(root)"}: ${er.message}`)
            .join("; ");
          throw new Error(`Schema inválido grupo ${grupo.join(",")}: ${issues}`);
        }
        return {
          parcial: validado.data,
          tokensIn: response.usage.input_tokens,
          tokensOut: response.usage.output_tokens,
        };
      }),
    );

    // Merge: combinar bloques de las 3 parciales (no se solapan por diseño),
    // concatenar observaciones críticas y sugerencias, sumar tokens.
    const bloquesCombinados: PreDictamenParcial["bloques"] = {};
    const observacionesTodos: string[] = [];
    const sugerenciasTodos: string[] = [];
    let tokensInTotal = 0;
    let tokensOutTotal = 0;
    for (const { parcial: p, tokensIn, tokensOut } of parciales) {
      Object.assign(bloquesCombinados, p.bloques);
      observacionesTodos.push(...(p.observaciones_criticas ?? []));
      sugerenciasTodos.push(...(p.sugerencias ?? []));
      tokensInTotal += tokensIn;
      tokensOutTotal += tokensOut;
    }

    // Construir resumen ejecutivo en código a partir de los veredictos. Más
    // rápido y predecible que pedirle al modelo una 4ta llamada.
    const resumenEjecutivo = construirResumenEjecutivo(
      bloquesCombinados,
      observacionesTodos.length,
    );

    const objetoCompleto: PreDictamen = {
      resumen_ejecutivo: resumenEjecutivo,
      bloques: bloquesCombinados,
      observaciones_criticas: observacionesTodos.length > 0 ? observacionesTodos : undefined,
      sugerencias: sugerenciasTodos.length > 0 ? sugerenciasTodos : undefined,
      tokens_input: tokensInTotal,
      tokens_output: tokensOutTotal,
    };

    const validated = preDictamenSchema.safeParse(objetoCompleto);
    if (!validated.success) {
      const issues = validated.error.errors
        .slice(0, 5)
        .map((e) => `${e.path.join(".") || "(root)"}: ${e.message}`)
        .join("; ");
      throw new Error(`Pre-dictamen combinado no cumple schema: ${issues}`);
    }

    // 9. Calcular agregados POR BLOQUE (no por ítem). Desde que el modelo ya
    // no devuelve items_evaluados, los conteos significativos son a nivel
    // bloque. Las columnas pre_informes.items_* (heredadas de migración 007)
    // se reutilizan con nueva semántica: ahora cuentan BLOQUES, no ítems.
    let totalBloques = 0;
    let cumple = 0;
    let noCumple = 0;
    let parcial = 0;
    let noAplica = 0;
    for (const bloque of Object.values(validated.data.bloques)) {
      if (!bloque) continue;
      totalBloques++;
      if (bloque.resultado === "cumple") cumple++;
      else if (bloque.resultado === "no_cumple") noCumple++;
      else if (bloque.resultado === "parcial") parcial++;
      else if (bloque.resultado === "no_aplica") noAplica++;
    }
    const cumpleGlobal = noCumple === 0 && parcial === 0;

    // 10. Insertar pre_informe
    const duracionSegundos = Math.round((Date.now() - inicio) / 1000);
    const { data: nuevoPreInforme, error: errInsert } = await admin
      .from("pre_informes")
      .insert({
        protocolo_id: body.protocoloId,
        version: rondaActual,
        generado_por: "route-handler-sonnet-5",
        modelo_usado: MODELO_PRE_DICTAMEN,
        contenido: validated.data,
        resumen_ejecutivo: validated.data.resumen_ejecutivo,
        cumple_global: cumpleGlobal,
        // Estas 5 columnas heredadas de migración 007 ahora cuentan BLOQUES,
        // no ítems individuales (los items_evaluados ya no se piden al modelo).
        total_items_evaluados: totalBloques,
        items_cumple: cumple,
        items_no_cumple: noCumple,
        items_parcial: parcial,
        items_no_aplica: noAplica,
        observaciones_criticas: validated.data.observaciones_criticas ?? [],
        sugerencias: validated.data.sugerencias ?? [],
        duracion_segundos: duracionSegundos,
      })
      .select("id")
      .single();
    if (errInsert?.code === "23505") {
      // Dos miembros abrieron el expediente casi al mismo tiempo y la otra
      // corrida guardó primero el pre-dictamen de esta ronda (restricción
      // única protocolo+versión). No es un error: ya está generado.
      const { data: existente } = await admin
        .from("pre_informes")
        .select("id")
        .eq("protocolo_id", body.protocoloId)
        .eq("version", rondaActual)
        .maybeSingle();
      await admin
        .from("protocolos")
        .update({ estado: "en_revision_comite" })
        .eq("id", body.protocoloId)
        .eq("estado", "en_evaluacion_ia");
      return NextResponse.json({
        ok: true,
        skipped: true,
        reason: "pre-informe-ya-existe",
        pre_informe_id: existente?.id ?? null,
      });
    }
    if (errInsert || !nuevoPreInforme) {
      throw new Error(
        "Error al guardar pre_informe: " + (errInsert?.message ?? "desconocido"),
      );
    }

    // 11. Abrir la votación: 'en_evaluacion_ia' → 'en_revision_comite'. Con
    // candado sobre el estado: si entretanto el protocolo avanzó (otra corrida
    // ya lo abrió, o incluso cerró la votación), este cambio no lo regresa.
    if (prot.estado === "en_evaluacion_ia") {
      const { error: errEstado } = await admin
        .from("protocolos")
        .update({ estado: "en_revision_comite" })
        .eq("id", body.protocoloId)
        .eq("estado", "en_evaluacion_ia");
      if (errEstado) {
        // El pre-informe ya quedó guardado; el catch registra el evento de
        // error y la rama idempotente reparará el estado en el reintento.
        throw new Error(
          `Pre-informe guardado pero falló el cambio de estado: ${errEstado.message}`,
        );
      }
    }

    // 12. Evento
    await admin.from("protocolo_eventos").insert({
      protocolo_id: body.protocoloId,
      tipo: "pre_dictamen_generado",
      descripcion: `Pre-dictamen IA generado${rondaActual > 1 ? ` · ronda ${rondaActual}` : ""} (${totalBloques} bloques evaluados, cumple_global=${cumpleGlobal})`,
      datos: {
        pre_informe_id: nuevoPreInforme.id,
        modelo: MODELO_PRE_DICTAMEN,
        duracion_segundos: duracionSegundos,
        bloques_no_cumple: noCumple,
        bloques_parcial: parcial,
        ronda: rondaActual,
        fuente_texto: fuenteTexto.origen,
        ronda_documento: fuenteTexto.rondaDocumento,
      },
    });
    if (fuenteTexto.aviso) {
      // Queda en el historial para que el comité sepa que la IA no pudo leer
      // la versión vigente del documento principal.
      await admin.from("protocolo_eventos").insert({
        protocolo_id: body.protocoloId,
        tipo: "pre_dictamen_aviso",
        descripcion: fuenteTexto.aviso,
        datos: { ronda: rondaActual, fuente_texto: fuenteTexto.origen },
      });
    }

    return NextResponse.json({
      ok: true,
      pre_informe_id: nuevoPreInforme.id,
      duracion_segundos: duracionSegundos,
      tokens_input: tokensInTotal,
      tokens_output: tokensOutTotal,
      aviso: fuenteTexto.aviso,
    });
  } catch (e) {
    const mensaje =
      e instanceof Error ? e.message : "Error desconocido generando pre-dictamen.";
    // Registrar el error como evento (sin escribir pre_informe parcial)
    await admin.from("protocolo_eventos").insert({
      protocolo_id: body.protocoloId,
      tipo: "pre_dictamen_error",
      descripcion: `Falló la generación del pre-dictamen: ${mensaje.slice(0, 300)}`,
    });
    return NextResponse.json(
      { ok: false, error: "ia-error", message: mensaje },
      { status: 500 },
    );
  }
}

const TIPOS_DOC_PAQUETE: TipoDocumento[] = [
  "carta_presidente", "delegacion", "cv_ip", "bpc", "consentimiento", "asentimiento",
]; // excluye formato_protocolo: ya es el texto_fuente
const MAX_CHARS_DOC_PAQUETE = 12_000;

async function cargarDocumentosPaquete(
  admin: ReturnType<typeof createAdminClient>,
  protocoloId: string,
): Promise<{ etiqueta: string; texto: string }[]> {
  const { data: rows } = await admin
    .from("protocolo_documentos")
    .select("tipo_documento_id, storage_path, mime_type, ronda, uploaded_at, etiqueta")
    .eq("protocolo_id", protocoloId)
    .order("ronda", { ascending: false })
    .order("uploaded_at", { ascending: false });
  if (!rows || rows.length === 0) return [];
  const vistos = new Set<string>();
  const seleccion = rows.filter((r) => {
    const tipo = r.tipo_documento_id as string;
    // Los anexos (tipo libre) NO se deduplican: pueden ser varios y todos van al
    // paquete para que la IA los identifique y use.
    if (tipo === TIPO_ANEXO) return true;
    if (!TIPOS_DOC_PAQUETE.includes(tipo as TipoDocumento)) return false;
    if (vistos.has(tipo)) return false;
    vistos.add(tipo);
    return true;
  });
  const extraidos = await Promise.all(
    seleccion.map(async (r) => {
      try {
        const { data: fileData } = await admin.storage
          .from(BUCKET_PROTOCOLOS)
          .download(r.storage_path);
        if (!fileData) return null;
        const buffer = Buffer.from(await fileData.arrayBuffer());
        const { texto } = await extraerTextoDeBuffer(buffer, r.mime_type);
        if (!texto || texto.trim().length === 0) return null;
        const recortado =
          texto.length > MAX_CHARS_DOC_PAQUETE
            ? texto.slice(0, MAX_CHARS_DOC_PAQUETE) + "\n[...documento truncado...]"
            : texto;
        const etiqueta =
          r.tipo_documento_id === TIPO_ANEXO
            ? `Anexo: ${((r.etiqueta as string | null) ?? "").trim() || "(sin etiqueta)"}`
            : ETIQUETAS_DOCUMENTO[r.tipo_documento_id as TipoDocumento] ??
              (r.tipo_documento_id as string);
        return { etiqueta, texto: recortado.trim() };
      } catch {
        return null;
      }
    }),
  );
  return extraidos.filter(
    (d): d is { etiqueta: string; texto: string } => d !== null,
  );
}

/**
 * El modelo a veces envuelve el JSON en bloques markdown o añade preámbulo pese
 * al system prompt. Esta función extrae el primer objeto JSON balanceado de
 * la respuesta.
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

/**
 * Construye un resumen ejecutivo en texto a partir de los veredictos por bloque.
 * Más rápido y predecible que pedirle al modelo una llamada adicional.
 */
function construirResumenEjecutivo(
  bloques: PreDictamenParcial["bloques"],
  cantidadObservacionesCriticas: number,
): string {
  const cuentaPor: Record<string, string[]> = {
    cumple: [],
    parcial: [],
    no_cumple: [],
    no_aplica: [],
  };
  for (const [cat, b] of Object.entries(bloques) as [Categoria, { resultado: string } | undefined][]) {
    if (!b) continue;
    if (cuentaPor[b.resultado]) {
      cuentaPor[b.resultado].push(ETIQUETAS_CATEGORIA[cat]);
    }
  }
  const total = cuentaPor.cumple.length + cuentaPor.parcial.length + cuentaPor.no_cumple.length;
  const noCumple = cuentaPor.no_cumple.length;
  const parcial = cuentaPor.parcial.length;

  const partes: string[] = [];

  if (noCumple === 0 && parcial === 0) {
    partes.push(
      `El pre-dictamen IA encuentra que el protocolo CUMPLE en los ${total} bloques temáticos evaluados.`,
    );
  } else if (noCumple === 0) {
    partes.push(
      `El pre-dictamen IA encuentra que el protocolo cumple con observaciones. ${parcial} de ${total} bloques presentan deficiencias menores que el comité debe revisar: ${cuentaPor.parcial.join(", ")}.`,
    );
  } else {
    partes.push(
      `El pre-dictamen IA encuentra fallas en ${noCumple} bloque${noCumple === 1 ? "" : "s"} (${cuentaPor.no_cumple.join(", ")})${parcial > 0 ? ` y observaciones en ${parcial} bloque${parcial === 1 ? "" : "s"} (${cuentaPor.parcial.join(", ")})` : ""}.`,
    );
  }

  if (cantidadObservacionesCriticas > 0) {
    partes.push(
      `Se identificaron ${cantidadObservacionesCriticas} observación${cantidadObservacionesCriticas === 1 ? "" : "es"} crítica${cantidadObservacionesCriticas === 1 ? "" : "s"} que requieren atención.`,
    );
  }

  partes.push(
    "Cada miembro del comité puede validar o discrepar el veredicto de cada bloque en la siguiente fase.",
  );

  return partes.join(" ");
}
