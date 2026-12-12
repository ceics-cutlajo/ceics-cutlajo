/**
 * Reglas del módulo de revisión por pares del libro. Módulo puro: no toca la
 * base de datos ni la red, para poder probarse solo (scripts/test-libro.mjs).
 */
import {
  COMENTARIO_GENERAL_MAX,
  OBSERVACIONES_MAX,
  OBSERVACION_MAX,
  OBSERVACION_MIN,
  UBICACION_MAX,
  esDictamen,
  type Dictamen,
} from "./constantes";

import { normalizarCC, faltaCC, tieneContenidoCC, type EvaluacionCC } from "./editorial";

export type ObservacionBorrador = { ubicacion: string; texto: string };

export type BorradorRevision = {
  editorial: EvaluacionCC;
  dictamen: Dictamen | null;
  observaciones: ObservacionBorrador[];
  comentario_general: string;
  declaracion: boolean;
};

export const BORRADOR_VACIO: BorradorRevision = {
  editorial: normalizarCC(null),
  dictamen: null,
  observaciones: [],
  comentario_general: "",
  declaracion: false,
};

const texto = (v: unknown): string => (typeof v === "string" ? v : "");

/**
 * Deja un borrador (lo que haya llegado del navegador o de la base) en su
 * forma válida: tipos correctos, sin campos de más, textos recortados al
 * máximo. No juzga si está completo: eso es `validarParaEmitir`.
 */
export function normalizarBorrador(valor: unknown): BorradorRevision {
  const v = (valor && typeof valor === "object" ? valor : {}) as Record<
    string,
    unknown
  >;
  const lista = Array.isArray(v.observaciones) ? v.observaciones : [];
  return {
    editorial: normalizarCC(v.editorial),
    dictamen: esDictamen(v.dictamen) ? v.dictamen : null,
    observaciones: lista.slice(0, OBSERVACIONES_MAX).map((o) => {
      const fila = (o && typeof o === "object" ? o : {}) as Record<
        string,
        unknown
      >;
      return {
        ubicacion: texto(fila.ubicacion).slice(0, UBICACION_MAX),
        texto: texto(fila.texto).slice(0, OBSERVACION_MAX),
      };
    }),
    comentario_general: texto(v.comentario_general).slice(
      0,
      COMENTARIO_GENERAL_MAX,
    ),
    declaracion: v.declaracion === true,
  };
}

/** Observaciones con texto (las filas vacías que dejó el revisor no cuentan). */
export function observacionesEscritas(
  b: BorradorRevision,
): ObservacionBorrador[] {
  return b.observaciones
    .map((o) => ({ ubicacion: o.ubicacion.trim(), texto: o.texto.trim() }))
    .filter((o) => o.texto.length > 0 || o.ubicacion.length > 0);
}

export type ResultadoValidacion = { ok: true } | { ok: false; error: string };

/**
 * ¿Se puede emitir la revisión?
 *   - Debe haber dictamen.
 *   - «Aprobado tal como está» no lleva observaciones (lo que se quiera decir
 *     va en el comentario general).
 *   - Los dictámenes con cambios exigen al menos una observación.
 *   - Cada observación debe decir algo (mínimo de caracteres).
 *   - Si la coordinación configuró una declaración, debe estar aceptada.
 */
export function validarParaEmitir(
  b: BorradorRevision,
  o: { requiereDeclaracion: boolean },
): ResultadoValidacion {
  if (!b.dictamen) {
    return { ok: false, error: "Elige el dictamen antes de emitir la revisión." };
  }
  const obs = observacionesEscritas(b);
  if (b.dictamen === "aprobado" && obs.length > 0) {
    return {
      ok: false,
      error:
        "«Aprobado tal como está» no lleva observaciones. Quítalas (puedes pasar lo esencial al comentario general) o elige un dictamen con observaciones.",
    };
  }
  if (b.dictamen !== "aprobado" && b.dictamen !== "no_publicable" && obs.length === 0) {
    return {
      ok: false,
      error:
        "Un dictamen con observaciones necesita al menos una observación escrita.",
    };
  }
  for (let i = 0; i < obs.length; i++) {
    if (obs[i].texto.length < OBSERVACION_MIN) {
      return {
        ok: false,
        error: `La observación ${i + 1} es demasiado breve: descríbela con al menos ${OBSERVACION_MIN} caracteres.`,
      };
    }
  }
  const falta = faltaCC(normalizarCC(b.editorial));
  if (falta) return { ok: false, error: falta.mensaje };
  if (o.requiereDeclaracion && !b.declaracion) {
    return {
      ok: false,
      error: "Falta marcar la declaración del revisor antes de emitir.",
    };
  }
  return { ok: true };
}

/** Correo en la forma en que se guarda y se compara. */
export function normalizarCorreo(correo: string): string {
  return correo.trim().toLowerCase();
}

/**
 * Un solo «@» y sin «+etiqueta». Las variantes `nombre+algo@…` llegan al
 * mismo buzón: aceptarlas daría varias cuentas a una persona y dejaría
 * esquivar el tope de enlaces por correo.
 */
export function correoSinAlias(correo: string): boolean {
  const partes = correo.split("@");
  return (
    partes.length === 2 &&
    partes[0].length > 0 &&
    partes[1].length > 0 &&
    !partes[0].includes("+")
  );
}

export type CapituloEnNombre = { numero: number; titulo: string };

/**
 * Número y título de un capítulo a partir del nombre de su archivo:
 * «Cap 04 - Neumonías.pdf», «Capítulo 12_Sepsis.pdf», «07 Dengue.pdf»…
 * Devuelve `null` si el nombre no empieza por un número de capítulo.
 */
export function parsearNumeroCapitulo(nombre: string): CapituloEnNombre | null {
  const base = nombre
    .normalize("NFC")
    .replace(/\.pdf$/i, "")
    // Algunos archivos llegan con la extensión repetida («….pdf.pdf»).
    .replace(/\.pdf$/i, "")
    .replace(/_/g, " ")
    .trim();
  const m = /^(?:cap(?:[ií]tulo)?\.?\s*)?(\d{1,3})(?!\d)\s*[-.:)–—]*\s*(.*)$/i.exec(
    base,
  );
  if (!m) return null;
  const numero = parseInt(m[1], 10);
  const titulo = m[2].replace(/\s+/g, " ").trim();
  return { numero, titulo };
}

export type AsignacionPegada = { correo: string; capitulos: number[] };
export type ErrorAsignacion = { linea: number; texto: string; motivo: string };

/**
 * Lista pegada por la coordinación, un revisor por renglón:
 *   «correo@academicos.udg.mx: 4, 5, 20-22»
 * También acepta coma, punto y coma o tabulador entre el correo y los
 * números. Los rangos «5-7» se expanden. Renglones vacíos se ignoran.
 */
export function parsearAsignaciones(
  entrada: string,
  o: {
    esCorreoValido: (correo: string) => boolean;
    numerosExistentes: ReadonlySet<number>;
  },
): { asignaciones: AsignacionPegada[]; errores: ErrorAsignacion[] } {
  const porCorreo = new Map<string, Set<number>>();
  const errores: ErrorAsignacion[] = [];
  const renglones = entrada.split(/\r?\n/);
  renglones.forEach((crudo, i) => {
    const renglon = crudo.trim();
    if (!renglon) return;
    const err = (motivo: string) =>
      errores.push({ linea: i + 1, texto: renglon, motivo });
    const m = /^([^\s:;,]+@[^\s:;,]+)\s*[:;,\t ]\s*(.+)$/.exec(renglon);
    if (!m) {
      err("No se reconoce «correo: capítulos».");
      return;
    }
    const correo = normalizarCorreo(m[1]);
    if (!o.esCorreoValido(correo)) {
      err("Revisa el correo institucional UDG completo, sin alias. Ejemplo: nombre@cualtos.udg.mx.");
      return;
    }
    const numeros = new Set<number>();
    for (const parte of m[2].split(/[,;\s]+/).filter(Boolean)) {
      const rango = /^(\d{1,3})\s*[-–]\s*(\d{1,3})$/.exec(parte);
      if (rango) {
        const a = parseInt(rango[1], 10);
        const b = parseInt(rango[2], 10);
        if (a > b || b - a > 100) {
          err(`El rango «${parte}» no es válido.`);
          return;
        }
        for (let n = a; n <= b; n++) numeros.add(n);
      } else if (/^\d{1,3}$/.test(parte)) {
        numeros.add(parseInt(parte, 10));
      } else {
        err(`«${parte}» no es un número de capítulo.`);
        return;
      }
    }
    const inexistentes = [...numeros].filter(
      (n) => !o.numerosExistentes.has(n),
    );
    if (inexistentes.length > 0) {
      err(`No hay capítulo cargado con el número ${inexistentes.join(", ")}.`);
      return;
    }
    if (numeros.size === 0) {
      err("Falta al menos un número de capítulo.");
      return;
    }
    const previo = porCorreo.get(correo) ?? new Set<number>();
    numeros.forEach((n) => previo.add(n));
    porCorreo.set(correo, previo);
  });
  const asignaciones = [...porCorreo.entries()].map(([correo, set]) => ({
    correo,
    capitulos: [...set].sort((a, b) => a - b),
  }));
  return { asignaciones, errores };
}

export type EstadoAsignacion =
  | "sin_registro"
  | "pendiente"
  | "borrador"
  | "emitida";

export const ESTADO_ASIGNACION_ETIQUETA: Record<EstadoAsignacion, string> = {
  sin_registro: "Sin registrarse",
  pendiente: "Pendiente",
  borrador: "En borrador",
  emitida: "Emitida",
};

/** En qué va un revisor con un capítulo, para el tablero. */
export function estadoAsignacion(o: {
  registrado: boolean;
  revision: { estado: string; tieneContenido: boolean } | null;
}): EstadoAsignacion {
  if (o.revision?.estado === "emitida") return "emitida";
  if (!o.registrado) return "sin_registro";
  if (o.revision && o.revision.tieneContenido) return "borrador";
  return "pendiente";
}

/** ¿El borrador ya tiene algo escrito? */
export function borradorTieneContenido(b: BorradorRevision): boolean {
  return (
    tieneContenidoCC(normalizarCC(b.editorial)) ||
    b.dictamen !== null ||
    b.comentario_general.trim().length > 0 ||
    observacionesEscritas(b).length > 0
  );
}

/** Mayor tamaño con la misma proporción que cabe en la caja. */
export function ajustarEnCaja(
  ancho: number,
  alto: number,
  maxAncho: number,
  maxAlto: number,
): { ancho: number; alto: number } {
  if (ancho <= 0 || alto <= 0) return { ancho: 0, alto: 0 };
  const escala = Math.min(maxAncho / ancho, maxAlto / alto);
  return { ancho: ancho * escala, alto: alto * escala };
}

/** «Dr. Nombre Apellido» (sin grado si no lo indicó). */
export function nombreConGrado(grado: string | null, nombre: string): string {
  return [grado?.trim(), nombre.trim()].filter(Boolean).join(" ");
}

/** Nombre para el acta a partir de los campos del formulario. */
export function componerNombre(
  nombre: string,
  apellidoPaterno: string,
  apellidoMaterno: string | null,
): string {
  return [nombre, apellidoPaterno, apellidoMaterno ?? ""]
    .map((p) => p.trim().replace(/\s+/g, " "))
    .filter(Boolean)
    .join(" ");
}
