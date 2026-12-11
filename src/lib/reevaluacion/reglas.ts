/**
 * Reglas puras del ciclo de observaciones (re-sometimiento → verificación del
 * comité → acta de la nueva ronda).
 *
 * Este módulo NO toca base de datos, red ni sesión: solo decide. Así las
 * reglas se prueban en `scripts/test-reevaluacion.mjs` sin servicios reales,
 * y las acciones de servidor y la interfaz comparten exactamente el mismo
 * criterio (qué ronda se está preparando, qué documento se puede borrar,
 * cuándo procede emitir dictamen, qué falta por responder o verificar).
 *
 * Importante: sin imports de ejecución (solo tipos), para que el cargador de
 * pruebas pueda evaluarlo de forma aislada.
 */

export type ResolucionActaDb =
  | "aprobado"
  | "aprobado_con_observaciones"
  | "condicionado"
  | "no_aprobado";

/**
 * Modalidad de una ronda de evaluación:
 *  - inicial: primera evaluación del protocolo (11 bloques).
 *  - reevaluacion: el acta previa fue CONDICIONADO A MODIFICACIONES MAYORES;
 *    el comité vuelve a evaluar los 11 bloques sobre el documento corregido.
 *  - verificacion_menores: el acta previa fue APROBADO CON OBSERVACIONES
 *    MENORES; el comité solo verifica, observación por observación, si se
 *    atendieron (voto ligero).
 */
export type TipoRonda = "inicial" | "reevaluacion" | "verificacion_menores";

export type ObservacionActa = { numero: number; texto: string };

const NUMERACION = /^\s*\d+\s*[.)]\s+/;

/**
 * Convierte el texto de `actas.observaciones` ("1. …\n2. …") en una lista
 * numerada. El acta se captura con una observación por línea; aun así se
 * toleran saltos `\r\n`, líneas en blanco, texto sin numerar (se numera en
 * secuencia) y líneas de continuación bajo una observación numerada.
 * La numeración devuelta siempre es 1..n, sin huecos ni repetidos.
 */
export function parsearObservacionesActa(
  texto: string | null | undefined,
): ObservacionActa[] {
  if (!texto) return [];
  const lineas = texto
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  if (lineas.length === 0) return [];

  const hayNumeradas = lineas.some((l) => NUMERACION.test(l));
  const textos: string[] = [];
  for (const linea of lineas) {
    if (NUMERACION.test(linea)) {
      // Quita la numeración (también si la persona la escribió dos veces).
      let limpio = linea;
      while (NUMERACION.test(limpio)) limpio = limpio.replace(NUMERACION, "");
      limpio = limpio.trim();
      if (limpio.length > 0) textos.push(limpio);
    } else if (hayNumeradas && textos.length > 0) {
      textos[textos.length - 1] = `${textos[textos.length - 1]} ${linea}`;
    } else {
      textos.push(linea);
    }
  }
  return textos.map((t, i) => ({ numero: i + 1, texto: t }));
}

/**
 * Modalidad de la ronda en curso. Se deriva del acta de la ronda anterior, de
 * modo que funciona aunque la columna `protocolos.tipo_ronda` (migración 028)
 * aún no exista; si existe y trae un valor distinto de 'inicial', ese registro
 * congelado manda.
 */
export function derivarTipoRonda(
  rondaActual: number,
  resolucionActaPrevia: ResolucionActaDb | string | null | undefined,
  persistido?: string | null,
): TipoRonda {
  if (persistido === "reevaluacion" || persistido === "verificacion_menores") {
    return persistido;
  }
  if (!rondaActual || rondaActual <= 1) return "inicial";
  if (resolucionActaPrevia === "aprobado_con_observaciones") {
    return "verificacion_menores";
  }
  return "reevaluacion";
}

const ESTADOS_EN_CORRECCION = ["observaciones", "aprobado_con_observaciones"];
const ESTADOS_EDITABLES = ["borrador", ...ESTADOS_EN_CORRECCION];

/** ¿El investigador está corrigiendo tras un acta con observaciones? */
export function estaEnCorreccion(estado: string): boolean {
  return ESTADOS_EN_CORRECCION.includes(estado);
}

/**
 * Ronda a la que pertenece lo que el investigador sube AHORA. Mientras corrige
 * tras un acta con observaciones, prepara la ronda siguiente; en cualquier
 * otro estado es la ronda en curso.
 */
export function rondaEnPreparacion(estado: string, rondaActual: number): number {
  const ronda = rondaActual && rondaActual > 0 ? rondaActual : 1;
  return estaEnCorreccion(estado) ? ronda + 1 : ronda;
}

/**
 * Un documento solo puede eliminarse si pertenece a la ronda que se está
 * preparando. Lo que el comité ya evaluó (rondas anteriores) forma parte del
 * expediente y no se borra nunca.
 */
export function puedeEliminarDocumento(
  estado: string,
  rondaActual: number,
  rondaDocumento: number | null | undefined,
): boolean {
  if (!ESTADOS_EDITABLES.includes(estado)) return false;
  return (rondaDocumento ?? 1) === rondaEnPreparacion(estado, rondaActual);
}

type DocumentoConRonda = {
  tipo_documento_id: string;
  ronda?: number | null;
};

/**
 * Separa los documentos en vigentes (la versión más reciente de cada tipo, que
 * es la que se evalúa) e historial (versiones de rondas anteriores que fueron
 * sustituidas). Los anexos no se sustituyen entre sí: todos son vigentes.
 * Se asume la lista ordenada de más reciente a más antiguo.
 */
export function clasificarDocumentosPorRonda<T extends DocumentoConRonda>(
  docs: T[],
  tipoAnexo = "anexo",
): { vigentes: T[]; historial: T[] } {
  const vistos = new Set<string>();
  const vigentes: T[] = [];
  const historial: T[] = [];
  for (const d of docs) {
    if (d.tipo_documento_id === tipoAnexo) {
      vigentes.push(d);
      continue;
    }
    if (vistos.has(d.tipo_documento_id)) {
      historial.push(d);
    } else {
      vistos.add(d.tipo_documento_id);
      vigentes.push(d);
    }
  }
  return { vigentes, historial };
}

/** ¿El documento se subió para la ronda indicada (y esta no es la primera)? */
export function esNuevoEnRonda(
  rondaDocumento: number | null | undefined,
  ronda: number,
): boolean {
  return ronda > 1 && (rondaDocumento ?? 1) === ronda;
}

/**
 * Campos que cambian al abrir una ronda nueva. Fija el contrato de reinicios:
 * los avisos y la recomendación pertenecen a UNA ronda, así que se limpian
 * (antes no se limpiaban y Presidencia no recibía el aviso de cierre en la
 * ronda 2).
 */
export function construirActualizacionNuevaRonda(p: {
  rondaPrevia: number;
  ahoraIso: string;
  estadoDestino: string;
}): {
  estado: string;
  submitted_at: string;
  ronda_actual: number;
  notificacion_presidente_at: null;
  recomendacion_comite: null;
} {
  return {
    estado: p.estadoDestino,
    submitted_at: p.ahoraIso,
    ronda_actual: (p.rondaPrevia && p.rondaPrevia > 0 ? p.rondaPrevia : 1) + 1,
    notificacion_presidente_at: null,
    recomendacion_comite: null,
  };
}

/**
 * El aviso a Presidencia de "votación cerrada" corresponde a una ronda. Si la
 * marca guardada es anterior al envío vigente, es de una ronda pasada y no
 * debe impedir el aviso de la ronda en curso.
 */
export function avisoPresidenciaVigente(
  notificacionAt: string | null | undefined,
  submittedAt: string | null | undefined,
): boolean {
  if (!notificacionAt) return false;
  if (!submittedAt) return true;
  const n = Date.parse(notificacionAt);
  const s = Date.parse(submittedAt);
  if (Number.isNaN(n) || Number.isNaN(s)) return true;
  return n >= s;
}

/**
 * El aviso "Emitir dictamen" procede cuando la votación de la ronda en curso
 * cerró y esa ronda aún no tiene acta. (Antes bastaba con que existiera
 * cualquier acta —la de la ronda anterior— para ocultarlo.)
 */
export function debeMostrarBannerEmitir(p: {
  estado: string;
  modoBanner: string | null;
  rondaActual: number;
  rondaUltimaActa: number | null | undefined;
}): boolean {
  if (!p.modoBanner) return false;
  if (p.estado !== "listo_dictamen") return false;
  if (p.rondaUltimaActa == null) return true;
  return p.rondaUltimaActa < (p.rondaActual || 1);
}

/**
 * De dónde debe leer la IA el documento principal del protocolo:
 *  - "documento": el archivo vigente en el expediente (se lee de Storage).
 *  - "extraccion": el texto que guardó la extracción inicial.
 *  - "ninguna": no hay de dónde leer.
 * El texto de la extracción solo vale si el archivo vigente NO es posterior a
 * ella; si el investigador subió una versión más reciente (al corregir tras un
 * acta o al reemplazar el archivo), manda el archivo.
 */
export function elegirFuenteTexto(p: {
  hayDocumento: boolean;
  documentoSubidoAt: string | null | undefined;
  hayTextoExtraccion: boolean;
  extraccionCreadaAt: string | null | undefined;
}): "documento" | "extraccion" | "ninguna" {
  if (!p.hayDocumento) return p.hayTextoExtraccion ? "extraccion" : "ninguna";
  if (!p.hayTextoExtraccion) return "documento";
  const subido = p.documentoSubidoAt ? Date.parse(p.documentoSubidoAt) : NaN;
  const extraido = p.extraccionCreadaAt ? Date.parse(p.extraccionCreadaAt) : NaN;
  // Sin fechas confiables no se puede afirmar que la extracción corresponde
  // al archivo vigente: se lee el archivo.
  if (Number.isNaN(subido) || Number.isNaN(extraido)) return "documento";
  return subido > extraido ? "documento" : "extraccion";
}

/** Texto corto para listas y encabezados: "Re-evaluación · ronda 2". */
export function etiquetaRonda(tipo: TipoRonda, ronda: number): string | null {
  if (tipo === "inicial" || !ronda || ronda <= 1) return null;
  return tipo === "verificacion_menores"
    ? `Verificación de observaciones · ronda ${ronda}`
    : `Re-evaluación · ronda ${ronda}`;
}

/** Asunto del correo que avisa al comité de un sometimiento. */
export function asuntoAvisoComite(p: {
  clave: string;
  ronda: number;
  tipoRonda: TipoRonda;
}): string {
  if (p.tipoRonda === "verificacion_menores") {
    return `Verificación de observaciones (ronda ${p.ronda}) — protocolo ${p.clave}`;
  }
  if (p.tipoRonda === "reevaluacion") {
    return `Re-evaluación (ronda ${p.ronda}) — protocolo corregido ${p.clave}`;
  }
  return `Nuevo protocolo sometido al CEICS: ${p.clave}`;
}

// ============================================================
// Respuestas del investigador y verificación del comité
// ============================================================

export const MIN_CARACTERES_RESPUESTA = 10;
export const MAX_CARACTERES_RESPUESTA = 4000;

export type RespuestaObservacion = { numero: number; respuesta: string };

/**
 * El investigador debe responder TODAS las observaciones del acta (qué cambió
 * y dónde) antes de reenviar. Devuelve los números que faltan o quedaron
 * demasiado cortos.
 */
export function validarRespuestasInvestigador(
  observaciones: ObservacionActa[],
  respuestas: RespuestaObservacion[],
): { ok: true } | { ok: false; faltantes: number[] } {
  const porNumero = new Map<number, string>();
  for (const r of respuestas) porNumero.set(r.numero, (r.respuesta ?? "").trim());
  const faltantes = observaciones
    .filter((o) => (porNumero.get(o.numero) ?? "").length < MIN_CARACTERES_RESPUESTA)
    .map((o) => o.numero);
  return faltantes.length === 0 ? { ok: true } : { ok: false, faltantes };
}

/**
 * Observaciones numeradas con la respuesta del investigador bajo cada una,
 * en texto plano (para el análisis de la IA y los correos).
 */
export function textoObservacionesConRespuestas(
  observaciones: ObservacionActa[],
  respuestas: RespuestaObservacion[],
): string {
  const porNumero = new Map<number, string>();
  for (const r of respuestas) porNumero.set(r.numero, (r.respuesta ?? "").trim());
  return observaciones
    .map((o) => {
      const respuesta = porNumero.get(o.numero) ?? "";
      return `${o.numero}. ${o.texto}\n   Respuesta del investigador: ${
        respuesta.length > 0 ? respuesta : "(sin respuesta)"
      }`;
    })
    .join("\n");
}

/** Lista en español: "2", "2 y 3", "1, 2 y 5". */
function enumerar(numeros: number[]): string {
  const n = [...numeros].sort((a, b) => a - b).map(String);
  if (n.length <= 1) return n.join("");
  return `${n.slice(0, -1).join(", ")} y ${n[n.length - 1]}`;
}

/** Mensaje para el investigador cuando intenta enviar sin responder todo. */
export function mensajeRespuestasFaltantes(faltantes: number[]): string {
  if (faltantes.length === 0) return "";
  const cuales =
    faltantes.length === 1
      ? `la observación ${enumerar(faltantes)}`
      : `las observaciones ${enumerar(faltantes)}`;
  return `Antes de enviar, responde ${cuales} del acta: indica qué cambiaste y en qué documento o sección (mínimo ${MIN_CARACTERES_RESPUESTA} caracteres por respuesta).`;
}

export type MarcaVerificacion = {
  numero: number;
  atendida: boolean;
  comentario?: string | null;
};

export type VotoVerificacion =
  | "aprobar"
  | "aprobar_con_observaciones"
  | "no_aprobar"
  | "abstener";

/** Voto que se sugiere al miembro según lo que marcó por observación. */
export function sugerirVotoVerificacion(
  marcas: MarcaVerificacion[],
): "aprobar" | "aprobar_con_observaciones" {
  return marcas.length > 0 && marcas.every((m) => m.atendida)
    ? "aprobar"
    : "aprobar_con_observaciones";
}

/**
 * Valida la verificación por observación de un miembro.
 *
 * Siempre: cada observación del acta se marca exactamente una vez, y toda
 * "No atendida" lleva un comentario que explique qué falta.
 *
 * Con `modalidad: "verificacion_menores"` (voto ligero) además se exige
 * coherencia entre las marcas y la conformidad: no se puede dar conformidad
 * plena si alguna observación quedó sin atender, y la no conformidad debe
 * señalar al menos una. En re-evaluación completa el voto lo sustentan los 11
 * bloques, así que las marcas solo documentan.
 */
export function validarVerificacion(p: {
  observaciones: ObservacionActa[];
  marcas: MarcaVerificacion[];
  voto: VotoVerificacion;
  modalidad: TipoRonda;
  comentarioGlobal?: string | null;
}): { ok: true } | { ok: false; error: string } {
  const esperados = new Set(p.observaciones.map((o) => o.numero));
  const vistos = new Set<number>();
  for (const m of p.marcas) {
    if (!esperados.has(m.numero)) {
      return {
        ok: false,
        error: `La observación ${m.numero} no corresponde al acta de la ronda anterior.`,
      };
    }
    if (vistos.has(m.numero)) {
      return { ok: false, error: `La observación ${m.numero} está marcada dos veces.` };
    }
    vistos.add(m.numero);
  }

  if (p.voto === "abstener" && p.marcas.length === 0) return { ok: true };

  const sinMarcar = [...esperados].filter((n) => !vistos.has(n)).sort((a, b) => a - b);
  if (sinMarcar.length > 0) {
    return {
      ok: false,
      error: `Falta indicar si se atendió la observación ${sinMarcar.join(", ")}.`,
    };
  }

  for (const m of p.marcas) {
    if (!m.atendida && (m.comentario ?? "").trim().length < MIN_CARACTERES_RESPUESTA) {
      return {
        ok: false,
        error: `Explica qué falta en la observación ${m.numero} (mínimo ${MIN_CARACTERES_RESPUESTA} caracteres).`,
      };
    }
  }

  if (p.modalidad === "verificacion_menores" && p.voto !== "abstener") {
    const pendientes = p.marcas.filter((m) => !m.atendida).length;
    if (p.voto === "no_aprobar") {
      return {
        ok: false,
        error:
          "En la verificación de observaciones menores la conformidad es «Aprobar» o «Persisten observaciones».",
      };
    }
    if (p.voto === "aprobar" && pendientes > 0) {
      return {
        ok: false,
        error:
          "Marcaste observaciones como no atendidas: no puedes dar conformidad plena. Elige «Persisten observaciones».",
      };
    }
    if (p.voto === "aprobar_con_observaciones" && pendientes === 0) {
      const sustento = (p.comentarioGlobal ?? "").trim().length >= MIN_CARACTERES_RESPUESTA;
      if (!sustento) {
        return {
          ok: false,
          error:
            "Indica qué observación persiste (márcala como no atendida) o explícalo en el comentario.",
        };
      }
    }
  }
  return { ok: true };
}

export type FilaVerificacion = {
  numero: number;
  atendida: boolean;
  comentario?: string | null;
};

export type ResumenObservacion = {
  numero: number;
  texto: string;
  atendidas: number;
  noAtendidas: number;
  /** Comentarios de quienes la consideran NO atendida. */
  comentarios: string[];
};

/** Matriz para Presidencia: por observación, cuántos la dan por atendida. */
export function resumirVerificacion(
  observaciones: ObservacionActa[],
  filas: FilaVerificacion[],
): ResumenObservacion[] {
  return observaciones.map((o) => {
    const propias = filas.filter((f) => f.numero === o.numero);
    return {
      numero: o.numero,
      texto: o.texto,
      atendidas: propias.filter((f) => f.atendida).length,
      noAtendidas: propias.filter((f) => !f.atendida).length,
      comentarios: propias
        .filter((f) => !f.atendida)
        .map((f) => (f.comentario ?? "").trim())
        .filter((c) => c.length > 0),
    };
  });
}
