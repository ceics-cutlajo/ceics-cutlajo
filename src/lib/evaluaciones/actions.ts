"use server";

/**
 * Server Actions del flujo de voto del comité (sesión 8b).
 *
 * Cuatro acciones públicas:
 *   - registrarEvaluacionAction        (voto pleno, 11 bloques)
 *   - registrarVerificacionAction      (voto ligero: verificación de observaciones menores)
 *   - registrarAbstencionCoiAction     (abstención obligatoria si el miembro es el IP)
 *   - forzarCierreAction               (solo Presidente, cierra antes de tiempo)
 *
 * El cierre real (cálculo de ganador + cambio de estado + notificación al
 * Presidente) está en `cerrarYNotificarSiCorresponde`, llamada por las dos
 * primeras cuando todos los elegibles ya votaron, y por la tercera siempre.
 *
 * Patrón de seguridad: igual que `lib/protocolos/actions.ts` — admin client
 * con filtrado por `usuarios.id` en código (ADR-010 pendiente).
 */
import { revalidatePath } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";
import { obtenerUsuarioActual } from "@/lib/auth/usuario-actual";
import { CATEGORIAS } from "@/lib/checklist";
import { derivarVotoGlobal } from "./derivar-voto-global";
import {
  calcularResultadoFinal,
  recomendacionDesdeVoto,
} from "./calcular-resultado-final";
import {
  evaluacionInputSchema,
  abstencionCoiInputSchema,
  verificacionInputSchema,
  type EvaluacionInput,
  type AbstencionCoiInput,
  type VerificacionInput,
} from "./schemas";
import {
  listarMiembrosElegiblesComite,
  obtenerPresidente,
  listarEvaluacionesProtocolo,
} from "./queries";
import { notificarPresidente } from "@/lib/email/notificar-presidente";
import {
  avisoPresidenciaVigente,
  validarVerificacion,
  type MarcaVerificacion,
} from "@/lib/reevaluacion/reglas";
import { obtenerContextoRonda } from "@/lib/reevaluacion/queries";
import { ETIQUETAS_ESTADO, type EstadoProtocolo } from "@/types/domain";
import type { TipoVoto } from "./types";

export type ActionResult<T = void> =
  | { ok: true; data?: T }
  | { ok: false; error: string };

/**
 * Qué pasó con la votación después de registrar un voto o de forzar el cierre.
 * La interfaz lo usa para confirmar la acción con precisión ("tu voto quedó
 * registrado y con él se completó la votación", "votación cerrada:
 * recomendación X", "ya estaba cerrada"…).
 */
export type ResultadoCierre = {
  /** La votación de la ronda está cerrada (por esta llamada o por una previa). */
  cerrada: boolean;
  motivo: "cerrada" | "ya_cerrada" | "pendiente" | "sin_decisivos";
  estadoNuevo: string;
  /** Sentido ganador del conteo; null si no se cerró en esta llamada. */
  recomendacion: TipoVoto | null;
  conteo: Record<TipoVoto, number> | null;
  votoCalidadAplicado: boolean;
  /** Resultado del correo a Presidencia de "listo para dictamen". */
  avisoPresidencia: "enviado" | "fallido" | "no_aplica";
};

export type VotoRegistrado = {
  evaluacionId: string;
  voto: TipoVoto;
  votadoAt: string;
  cierre: ResultadoCierre;
};

function cierreSinCambio(
  motivo: "ya_cerrada" | "pendiente" | "sin_decisivos",
  estado: string,
): ResultadoCierre {
  return {
    cerrada: motivo === "ya_cerrada",
    motivo,
    estadoNuevo: estado,
    recomendacion: null,
    conteo: null,
    votoCalidadAplicado: false,
    avisoPresidencia: "no_aplica",
  };
}

const ROLES_COMITE = ["presidente", "comite_vocal", "comite_secretario"];
const ESTADO_EN_VOTACION = "en_revision_comite";

type AdminClient = ReturnType<typeof createAdminClient>;

async function obtenerUsuarioComite(): Promise<
  | { ok: true; usuarioId: string; esPresidente: boolean }
  | { ok: false; error: string }
> {
  const usuario = await obtenerUsuarioActual();
  const tieneRol = usuario.roles.some((r) => ROLES_COMITE.includes(r));
  if (!tieneRol) {
    return { ok: false, error: "No tienes permiso para votar en el comité." };
  }
  const admin = createAdminClient();
  const { data: u } = await admin
    .from("usuarios")
    .select("id")
    .eq("email", usuario.email)
    .single();
  if (!u) return { ok: false, error: "No se encontró tu perfil de usuario." };
  return {
    ok: true,
    usuarioId: u.id,
    esPresidente: usuario.roles.includes("presidente"),
  };
}

type ProtocoloEnVotacion = {
  id: string;
  investigador_principal_id: string;
  estado: string;
  clave: string | null;
  titulo: string;
  ronda_actual: number;
};

async function verificarProtocoloVotable(
  admin: AdminClient,
  protocoloId: string,
): Promise<
  { ok: true; protocolo: ProtocoloEnVotacion } | { ok: false; error: string }
> {
  const { data: prot } = await admin
    .from("protocolos")
    .select("id, investigador_principal_id, estado, clave, titulo, ronda_actual")
    .eq("id", protocoloId)
    .single();
  if (!prot) return { ok: false, error: "Protocolo no encontrado." };
  if (prot.estado !== ESTADO_EN_VOTACION) {
    return {
      ok: false,
      error: `El protocolo ya no está abierto para votación (estado actual: ${
        ETIQUETAS_ESTADO[prot.estado as EstadoProtocolo] ?? prot.estado
      }).`,
    };
  }
  return { ok: true, protocolo: prot as ProtocoloEnVotacion };
}

// ============================================================
// registrarEvaluacionAction
// ============================================================

export async function registrarEvaluacionAction(
  input: EvaluacionInput,
): Promise<ActionResult<VotoRegistrado>> {
  const parsed = evaluacionInputSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.errors[0]?.message ?? "Datos inválidos.",
    };
  }
  const { protocoloId, comentarioGlobal, bloques } = parsed.data;

  const user = await obtenerUsuarioComite();
  if (!user.ok) return user;

  const admin = createAdminClient();
  const check = await verificarProtocoloVotable(admin, protocoloId);
  if (!check.ok) return check;

  if (check.protocolo.investigador_principal_id === user.usuarioId) {
    return {
      ok: false,
      error:
        "Eres el Investigador Principal de este protocolo. Debes abstenerte por conflicto de interés.",
    };
  }

  const rondaActual = check.protocolo.ronda_actual ?? 1;
  const { data: yaVoto } = await admin
    .from("evaluaciones")
    .select("id")
    .eq("protocolo_id", protocoloId)
    .eq("miembro_id", user.usuarioId)
    .eq("ronda", rondaActual)
    .maybeSingle();
  if (yaVoto) {
    return { ok: false, error: "Ya emitiste tu voto en esta ronda de revisión." };
  }

  const visto = new Set(bloques.map((b) => b.bloque));
  if (visto.size !== CATEGORIAS.length) {
    return {
      ok: false,
      error:
        "Debes emitir veredicto exactamente sobre los 11 bloques temáticos, sin omitir ni duplicar ninguno.",
    };
  }

  // La evaluación por bloque sugiere un voto, pero el evaluador puede emitir el
  // dictamen final con su propio criterio (libertad del evaluador).
  const votoSugerido = derivarVotoGlobal(bloques);
  const votoGlobal = parsed.data.votoFinal ?? votoSugerido;
  const ajustadoPorEvaluador =
    parsed.data.votoFinal != null && parsed.data.votoFinal !== votoSugerido;

  // Un voto que afirma que existen observaciones/deficiencias debe traer
  // sustento: al menos un bloque señalado como parcial/no_cumple, o un
  // comentario escrito (≥10 caracteres, global o de bloque). Sin sustento, el
  // acta de dictamen no puede redactar sus observaciones obligatorias y la
  // emisión se atora (caso protocolo 2026-032).
  if (votoGlobal === "aprobar_con_observaciones" || votoGlobal === "no_aprobar") {
    const hayBloqueSenalado = bloques.some(
      (b) => b.resultado === "parcial" || b.resultado === "no_cumple",
    );
    const hayComentario =
      (comentarioGlobal ?? "").trim().length >= 10 ||
      bloques.some((b) => (b.comentario ?? "").trim().length >= 10);
    if (!hayBloqueSenalado && !hayComentario) {
      return {
        ok: false,
        error:
          votoGlobal === "aprobar_con_observaciones"
            ? "Tu voto «Aprobar con observaciones» necesita sustento: marca al menos un bloque como 'Parcial' o 'No cumple', o escribe en un comentario cuáles son las observaciones (mínimo 10 caracteres)."
            : "Tu voto «No aprobar» necesita sustento: marca al menos un bloque como 'Parcial' o 'No cumple', o describe en un comentario las deficiencias que motivan el rechazo (mínimo 10 caracteres).",
      };
    }
  }

  // Rondas posteriores: además de los 11 bloques, el miembro indica si cada
  // observación del acta anterior quedó atendida (requiere la migración 028).
  let marcas: MarcaVerificacion[] = [];
  if (rondaActual > 1) {
    const contexto = await obtenerContextoRonda(protocoloId, rondaActual, admin);
    if (contexto.disponible && contexto.tipoRonda === "verificacion_menores") {
      return {
        ok: false,
        error:
          "Esta ronda es de verificación de observaciones menores: usa el formulario de verificación.",
      };
    }
    if (contexto.disponible && contexto.observaciones.length > 0) {
      marcas = parsed.data.verificacion ?? [];
      const validacion = validarVerificacion({
        observaciones: contexto.observaciones,
        marcas,
        voto: votoGlobal,
        modalidad: "reevaluacion",
        comentarioGlobal,
      });
      if (!validacion.ok) return { ok: false, error: validacion.error };
    }
  }

  const { data: cabecera, error: errCab } = await admin
    .from("evaluaciones")
    .insert({
      protocolo_id: protocoloId,
      miembro_id: user.usuarioId,
      voto_global: votoGlobal,
      comentario_global: comentarioGlobal ?? null,
      conflicto_interes: false,
      motivo_abstencion: null,
      ronda: rondaActual,
    })
    .select("id, votado_at")
    .single();
  if (errCab || !cabecera) {
    return {
      ok: false,
      error: errCab?.message ?? "No se pudo guardar la evaluación.",
    };
  }

  const filasBloques = bloques.map((b) => ({
    evaluacion_id: cabecera.id,
    bloque: b.bloque,
    resultado: b.resultado,
    acordado_con_ia: b.acordado_con_ia,
    comentario: b.comentario ?? null,
  }));
  const { error: errBloques } = await admin
    .from("evaluaciones_bloques")
    .insert(filasBloques);
  if (errBloques) {
    const { error: errRollback } = await admin
      .from("evaluaciones")
      .delete()
      .eq("id", cabecera.id);
    if (errRollback) {
      console.error(
        "[registrarEvaluacionAction] rollback de cabecera falló (fila huérfana):",
        errRollback.message,
      );
    }
    return { ok: false, error: errBloques.message };
  }

  const errMarcas = await guardarMarcasVerificacion(admin, cabecera.id, marcas);
  if (errMarcas) return { ok: false, error: errMarcas };

  const { error: errEvtVoto } = await admin.from("protocolo_eventos").insert({
    protocolo_id: protocoloId,
    tipo: "voto_emitido",
    descripcion: ajustadoPorEvaluador
      ? `Voto emitido por miembro del comité: ${votoGlobal} (ajustado por el evaluador; sugerencia: ${votoSugerido})`
      : `Voto emitido por miembro del comité: ${votoGlobal}`,
    actor_id: user.usuarioId,
    datos: {
      voto_global: votoGlobal,
      voto_sugerido: votoSugerido,
      ajustado_por_evaluador: ajustadoPorEvaluador,
      ronda: rondaActual,
    },
  });
  if (errEvtVoto) {
    console.error("[bitácora] voto_emitido:", errEvtVoto.message);
  }

  const cierre = await cerrarTrasVoto(protocoloId, admin);

  revalidatePath(`/comite/protocolo/${protocoloId}`);
  revalidatePath("/comite/bandeja");
  revalidatePath("/presidencia");
  return {
    ok: true,
    data: {
      evaluacionId: cabecera.id,
      voto: votoGlobal,
      votadoAt: (cabecera.votado_at as string | null) ?? new Date().toISOString(),
      cierre,
    },
  };
}

/**
 * Guarda la verificación por observación de un voto. Si falla, deshace el
 * voto completo (la cabecera arrastra bloques y marcas) para que el miembro
 * pueda volver a emitirlo: un voto sin su verificación no es válido.
 * Devuelve el mensaje de error, o null si todo quedó guardado.
 */
async function guardarMarcasVerificacion(
  admin: AdminClient,
  evaluacionId: string,
  marcas: MarcaVerificacion[],
): Promise<string | null> {
  if (marcas.length === 0) return null;
  const { error } = await admin.from("evaluaciones_observaciones").insert(
    marcas.map((m) => ({
      evaluacion_id: evaluacionId,
      numero: m.numero,
      atendida: m.atendida,
      comentario: (m.comentario ?? "").trim() || null,
    })),
  );
  if (!error) return null;
  const { error: errRollback } = await admin
    .from("evaluaciones")
    .delete()
    .eq("id", evaluacionId);
  if (errRollback) {
    console.error(
      "[guardarMarcasVerificacion] no se pudo deshacer el voto (fila huérfana):",
      errRollback.message,
    );
  }
  console.error("[guardarMarcasVerificacion]", error.message);
  return "No se pudo guardar tu verificación de las observaciones. Inténtalo de nuevo.";
}

// ============================================================
// registrarVerificacionAction
// ============================================================

/**
 * Voto ligero de la verificación de observaciones menores: el miembro marca
 * cada observación del acta anterior como atendida o no (con comentario si
 * no) y da su conformidad. Cierra la votación igual que el voto pleno.
 */
export async function registrarVerificacionAction(
  input: VerificacionInput,
): Promise<ActionResult<VotoRegistrado>> {
  const parsed = verificacionInputSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.errors[0]?.message ?? "Datos inválidos.",
    };
  }
  const { protocoloId, voto, comentarioGlobal, marcas } = parsed.data;

  const user = await obtenerUsuarioComite();
  if (!user.ok) return user;

  const admin = createAdminClient();
  const check = await verificarProtocoloVotable(admin, protocoloId);
  if (!check.ok) return check;

  if (check.protocolo.investigador_principal_id === user.usuarioId) {
    return {
      ok: false,
      error:
        "Eres el Investigador Principal de este protocolo. Debes abstenerte por conflicto de interés.",
    };
  }

  const rondaActual = check.protocolo.ronda_actual ?? 1;
  const contexto = await obtenerContextoRonda(protocoloId, rondaActual, admin);
  if (
    !contexto.disponible ||
    contexto.tipoRonda !== "verificacion_menores" ||
    contexto.observaciones.length === 0
  ) {
    return {
      ok: false,
      error:
        "Este protocolo no está en verificación de observaciones menores. Recarga el expediente.",
    };
  }

  const { data: yaVoto } = await admin
    .from("evaluaciones")
    .select("id")
    .eq("protocolo_id", protocoloId)
    .eq("miembro_id", user.usuarioId)
    .eq("ronda", rondaActual)
    .maybeSingle();
  if (yaVoto) {
    return { ok: false, error: "Ya registraste tu verificación en esta ronda." };
  }

  const validacion = validarVerificacion({
    observaciones: contexto.observaciones,
    marcas,
    voto,
    modalidad: "verificacion_menores",
    comentarioGlobal,
  });
  if (!validacion.ok) return { ok: false, error: validacion.error };

  const { data: cabecera, error: errCab } = await admin
    .from("evaluaciones")
    .insert({
      protocolo_id: protocoloId,
      miembro_id: user.usuarioId,
      voto_global: voto,
      comentario_global: (comentarioGlobal ?? "").trim() || null,
      conflicto_interes: false,
      motivo_abstencion: null,
      ronda: rondaActual,
    })
    .select("id, votado_at")
    .single();
  if (errCab || !cabecera) {
    return {
      ok: false,
      error: errCab?.message ?? "No se pudo guardar tu verificación.",
    };
  }

  const errMarcas = await guardarMarcasVerificacion(admin, cabecera.id, marcas);
  if (errMarcas) return { ok: false, error: errMarcas };

  const noAtendidas = marcas.filter((m) => !m.atendida).length;
  const { error: errEvt } = await admin.from("protocolo_eventos").insert({
    protocolo_id: protocoloId,
    tipo: "voto_emitido",
    descripcion:
      voto === "aprobar"
        ? "Verificación de observaciones registrada por miembro del comité: conforme."
        : "Verificación de observaciones registrada por miembro del comité: persisten observaciones.",
    actor_id: user.usuarioId,
    datos: {
      voto_global: voto,
      modalidad: "verificacion_menores",
      observaciones_no_atendidas: noAtendidas,
      ronda: rondaActual,
    },
  });
  if (errEvt) console.error("[bitácora] voto_emitido (verificación):", errEvt.message);

  const cierre = await cerrarTrasVoto(protocoloId, admin);

  revalidatePath(`/comite/protocolo/${protocoloId}`);
  revalidatePath("/comite/bandeja");
  revalidatePath("/presidencia");
  return {
    ok: true,
    data: {
      evaluacionId: cabecera.id,
      voto,
      votadoAt: (cabecera.votado_at as string | null) ?? new Date().toISOString(),
      cierre,
    },
  };
}

// ============================================================
// registrarAbstencionCoiAction
// ============================================================

export async function registrarAbstencionCoiAction(
  input: AbstencionCoiInput,
): Promise<ActionResult<VotoRegistrado>> {
  const parsed = abstencionCoiInputSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.errors[0]?.message ?? "Datos inválidos.",
    };
  }
  const { protocoloId, motivo } = parsed.data;

  const user = await obtenerUsuarioComite();
  if (!user.ok) return user;

  const admin = createAdminClient();
  const check = await verificarProtocoloVotable(admin, protocoloId);
  if (!check.ok) return check;

  if (check.protocolo.investigador_principal_id !== user.usuarioId) {
    return {
      ok: false,
      error:
        "Esta acción es solo para abstención por COI; tú no eres el IP de este protocolo.",
    };
  }

  const rondaActual = check.protocolo.ronda_actual ?? 1;
  const { data: yaVoto } = await admin
    .from("evaluaciones")
    .select("id")
    .eq("protocolo_id", protocoloId)
    .eq("miembro_id", user.usuarioId)
    .eq("ronda", rondaActual)
    .maybeSingle();
  if (yaVoto) {
    return {
      ok: false,
      error: "Ya registraste tu abstención en esta ronda de revisión.",
    };
  }

  const { data: cabecera, error } = await admin
    .from("evaluaciones")
    .insert({
      protocolo_id: protocoloId,
      miembro_id: user.usuarioId,
      voto_global: "abstener",
      comentario_global: null,
      conflicto_interes: true,
      motivo_abstencion:
        motivo ?? "Investigador Principal del protocolo — abstención obligatoria.",
      ronda: rondaActual,
    })
    .select("id, votado_at")
    .single();
  if (error || !cabecera) {
    return {
      ok: false,
      error: error?.message ?? "No se pudo registrar la abstención.",
    };
  }

  const { error: errEvtAbst } = await admin.from("protocolo_eventos").insert({
    protocolo_id: protocoloId,
    tipo: "voto_abstencion_coi",
    descripcion: "Abstención obligatoria por conflicto de interés (IP del protocolo).",
    actor_id: user.usuarioId,
    datos: { ronda: rondaActual },
  });
  if (errEvtAbst) {
    console.error("[bitácora] voto_abstencion_coi:", errEvtAbst.message);
  }

  const cierre = await cerrarTrasVoto(protocoloId, admin);

  revalidatePath(`/comite/protocolo/${protocoloId}`);
  revalidatePath("/comite/bandeja");
  revalidatePath("/presidencia");
  return {
    ok: true,
    data: {
      evaluacionId: cabecera.id,
      voto: "abstener",
      votadoAt: (cabecera.votado_at as string | null) ?? new Date().toISOString(),
      cierre,
    },
  };
}

// ============================================================
// forzarCierreAction
// ============================================================

export async function forzarCierreAction(
  protocoloId: string,
): Promise<ActionResult<ResultadoCierre>> {
  const user = await obtenerUsuarioComite();
  if (!user.ok) return user;
  if (!user.esPresidente) {
    return {
      ok: false,
      error: "Solo el Presidente del CEICS puede forzar el cierre de la votación.",
    };
  }

  const admin = createAdminClient();
  const check = await verificarProtocoloVotable(admin, protocoloId);
  if (!check.ok) {
    // Doble clic o dos pestañas: si ya quedó lista para dictamen no es un
    // error, es la confirmación de que el cierre ya ocurrió.
    const { data: actual } = await admin
      .from("protocolos")
      .select("estado")
      .eq("id", protocoloId)
      .maybeSingle();
    if (actual?.estado === "listo_dictamen") {
      return { ok: true, data: cierreSinCambio("ya_cerrada", actual.estado) };
    }
    return check;
  }

  const evals = await listarEvaluacionesProtocolo(
    protocoloId,
    check.protocolo.ronda_actual ?? 1,
  );
  const decisivos = evals.filter((e) => e.voto_global !== "abstener");
  if (decisivos.length === 0) {
    return {
      ok: false,
      error: "No hay votos decisivos emitidos todavía para forzar el cierre.",
    };
  }

  const res = await cerrarYNotificarSiCorresponde(protocoloId, admin, true);
  if (res.ok) {
    revalidatePath(`/comite/protocolo/${protocoloId}`);
    revalidatePath("/comite/bandeja");
    revalidatePath("/presidencia");
    revalidatePath(`/presidencia/dictamen/${protocoloId}`);
  }
  return res;
}

/**
 * Cierre automático después de un voto. El voto YA quedó guardado: un fallo
 * aquí no debe convertir la respuesta en error (la persona creería que no
 * votó). Se registra y se informa como "pendiente".
 */
async function cerrarTrasVoto(
  protocoloId: string,
  admin: AdminClient,
): Promise<ResultadoCierre> {
  try {
    const res = await cerrarYNotificarSiCorresponde(protocoloId, admin, false);
    if (res.ok && res.data) return res.data;
    if (!res.ok) {
      console.error("[cerrarTrasVoto] cierre automático falló:", res.error);
    }
  } catch (e) {
    console.error("[cerrarTrasVoto] excepción en cierre automático:", e);
  }
  return cierreSinCambio("pendiente", ESTADO_EN_VOTACION);
}

// ============================================================
// cerrarYNotificarSiCorresponde (interno)
// ============================================================

async function cerrarYNotificarSiCorresponde(
  protocoloId: string,
  admin: AdminClient,
  forzado: boolean,
): Promise<ActionResult<ResultadoCierre>> {
  const { data: prot } = await admin
    .from("protocolos")
    .select(
      "estado, clave, titulo, investigador_principal_id, notificacion_presidente_at, ronda_actual, submitted_at",
    )
    .eq("id", protocoloId)
    .single();
  if (!prot) return { ok: false, error: "Protocolo no encontrado." };
  if (prot.estado !== ESTADO_EN_VOTACION) {
    return { ok: true, data: cierreSinCambio("ya_cerrada", prot.estado as string) };
  }

  const rondaActual = (prot.ronda_actual as number | null) ?? 1;
  const miembros = await listarMiembrosElegiblesComite();
  const evals = await listarEvaluacionesProtocolo(protocoloId, rondaActual);
  if (!forzado && evals.length < miembros.length) {
    return { ok: true, data: cierreSinCambio("pendiente", prot.estado as string) };
  }

  const presidente = await obtenerPresidente();
  if (!presidente) {
    return {
      ok: false,
      error: "No hay Presidente designado en el sistema; no se puede cerrar el voto.",
    };
  }

  const resultado = calcularResultadoFinal(evals, presidente.id);

  if (resultado.sin_votos_decisivos) {
    // Todos los miembros que votaron lo hicieron como abstención (COI u otro).
    // No hay base para cerrar automáticamente: el protocolo permanece en
    // revisión y requerirá ampliación del padrón (más miembros con cuenta)
    // o intervención manual del comité.
    return {
      ok: true,
      data: cierreSinCambio("sin_decisivos", prot.estado as string),
    };
  }

  const recomendacion = recomendacionDesdeVoto(resultado.ganador);
  const estadoNuevo = "listo_dictamen";

  // UPDATE atómico con guardia: solo si sigue en votación
  const { data: actualizado, error: errUpd } = await admin
    .from("protocolos")
    .update({ estado: estadoNuevo, recomendacion_comite: recomendacion })
    .eq("id", protocoloId)
    .eq("estado", ESTADO_EN_VOTACION)
    .select("id")
    .maybeSingle();
  if (errUpd) {
    return { ok: false, error: errUpd.message };
  }
  const cierre: ResultadoCierre = {
    cerrada: true,
    motivo: "cerrada",
    estadoNuevo,
    recomendacion: resultado.ganador,
    conteo: resultado.conteo,
    votoCalidadAplicado: resultado.voto_calidad_aplicado,
    avisoPresidencia: "no_aplica",
  };
  if (!actualizado) {
    // Otra petición cerró la votación entre la lectura y el UPDATE.
    return { ok: true, data: { ...cierre, motivo: "ya_cerrada" } };
  }

  const { error: errEvtCierre } = await admin.from("protocolo_eventos").insert({
    protocolo_id: protocoloId,
    tipo: forzado ? "comite_cierre_forzado" : "comite_cierre_automatico",
    descripcion: `Comité cerró votación. Recomendación: ${recomendacion}. Listo para dictamen del Presidente.`,
    actor_id: forzado ? presidente.id : null,
    datos: {
      recomendacion,
      conteo: resultado.conteo,
      voto_calidad_aplicado: resultado.voto_calidad_aplicado,
      desempate_no_resuelto: resultado.desempate_no_resuelto ?? false,
      forzado,
      ronda: rondaActual,
    },
  });
  if (errEvtCierre) {
    console.error("[bitácora] cierre de votación:", errEvtCierre.message);
  }

  // El aviso a Presidencia es POR RONDA. Una marca anterior al envío vigente
  // pertenece a una ronda pasada (el re-sometimiento antes no la limpiaba) y no
  // debe impedir el aviso de esta ronda.
  const marcaPrevia = prot.notificacion_presidente_at as string | null;
  const avisoVigente = avisoPresidenciaVigente(
    marcaPrevia,
    prot.submitted_at as string | null,
  );
  if (!avisoVigente) {
    // Marca atómica: solo una petición concurrente gana el derecho a enviar.
    const marcar = admin
      .from("protocolos")
      .update({ notificacion_presidente_at: new Date().toISOString() })
      .eq("id", protocoloId);
    const { data: marcado } = await (marcaPrevia
      ? marcar.eq("notificacion_presidente_at", marcaPrevia)
      : marcar.is("notificacion_presidente_at", null)
    )
      .select("id")
      .maybeSingle();

    if (marcado) {
      const resumenVoto =
        `Votos: ${resultado.conteo.aprobar} aprobar, ` +
        `${resultado.conteo.aprobar_con_observaciones} con observaciones, ` +
        `${resultado.conteo.no_aprobar} no aprobar, ` +
        `${resultado.conteo.abstener} abstener.` +
        (resultado.voto_calidad_aplicado
          ? " Voto de calidad presidencial aplicado."
          : "") +
        (resultado.desempate_no_resuelto
          ? " ATENCIÓN: empate sin desempate resuelto por Presidencia; se tomó el resultado más conservador."
          : "");

      const { data: ipRow } = await admin
        .from("usuarios")
        .select("nombre, apellido_paterno, apellido_materno")
        .eq("id", prot.investigador_principal_id)
        .maybeSingle();
      const ipNombre = ipRow
        ? `${ipRow.nombre} ${ipRow.apellido_paterno}${
            ipRow.apellido_materno ? " " + ipRow.apellido_materno : ""
          }`
        : "(IP no encontrado)";

      const rNotif = await notificarPresidente({
        protocoloId,
        claveProtocolo: prot.clave ?? "(sin clave)",
        tituloProtocolo: prot.titulo,
        ipNombre,
        resumenVoto,
        ganador: resultado.ganador,
        emailPresidente: presidente.email,
        ronda: rondaActual,
      }).catch((e) => {
        console.error("[notificarPresidente] excepción:", e);
        return { ok: false as const, error: "Excepción al notificar al Presidente." };
      });
      cierre.avisoPresidencia = rNotif.ok ? "enviado" : "fallido";
      if (!rNotif.ok) {
        console.error("[cerrarYNotificar] notificarPresidente falló:", rNotif.error);
        // Revertir el flag: el sistema NO debe creer que el Presidente fue
        // notificado, y un reintento posterior podrá volver a enviar.
        await admin
          .from("protocolos")
          .update({ notificacion_presidente_at: null })
          .eq("id", protocoloId);
        const { error: errEvtNotif } = await admin.from("protocolo_eventos").insert({
          protocolo_id: protocoloId,
          tipo: "notificacion_fallida",
          descripcion:
            "No se pudo enviar por correo el aviso al Presidente de que el protocolo está listo para dictamen.",
          datos: { destino: "presidente", error: rNotif.error, ronda: rondaActual },
        });
        if (errEvtNotif) {
          console.error("[bitácora] notificacion_fallida:", errEvtNotif.message);
        }
      }
    }
  }

  return { ok: true, data: cierre };
}
