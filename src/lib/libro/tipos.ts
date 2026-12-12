/**
 * Tipos de las tablas `libro_*` (migración 029). Los tipos generales de la
 * base son un comodín (`src/types/database.types.ts`), así que aquí se
 * describe a mano lo que el módulo lee y escribe.
 */
import type { Dictamen, EstadoCapitulo } from "./constantes";
import type { BorradorRevision } from "./reglas";

export type ConfigLibro = {
  titulo_obra: string;
  encabezado_linea3: string;
  adscripcion_revisores: string;
  cargo_revisor_linea: string;
  prefijo_folio: string;
  lema_anual: string;
  declaracion_revisor: string;
  registro_abierto: boolean;
  tope_correos_dia: number;
};

export type Capitulo = {
  id: string;
  numero: number;
  titulo: string;
  autores: string | null;
  estado: EstadoCapitulo;
};

export type VersionCapitulo = {
  id: string;
  capitulo_id: string;
  version: number;
  storage_path: string;
  nombre_original: string | null;
  tamano_bytes: number | null;
  nota: string | null;
  created_at: string;
};

export type PerfilLibro = {
  usuario_id: string;
  email: string;
  grado: string | null;
  nombre: string;
  apellido_paterno: string;
  apellido_materno: string | null;
  codigo_udg: string;
  firma_storage_path: string | null;
  firma_actualizada_at: string | null;
};

export type Asignacion = {
  id: string;
  capitulo_id: string;
  revisor_email: string;
  activa: boolean;
  created_at: string;
};

export type Revision = {
  id: string;
  asignacion_id: string;
  capitulo_id: string;
  revisor_usuario_id: string;
  ronda: number;
  version_id: string | null;
  estado: "borrador" | "emitida";
  borrador: BorradorRevision;
  dictamen: Dictamen | null;
  comentario_general: string | null;
  emitida_at: string | null;
};

/** Copia de lo impreso en el acta (columna `datos`). */
export type DatosImpresosActa = {
  declaracion_aceptada?: boolean;
  editorial?: { respuestas: BorradorRevision["editorial"]; storage_path: string; sha256: string };
  obra_titulo: string;
  /** `version_id`: la versión del archivo que el revisor tuvo a la vista. */
  capitulo: { numero: number; titulo: string; version: string; version_id?: string };
  revisor: { nombre: string; grado?: string | null; codigo_udg: string; email: string };
  dictamen: Dictamen;
  observaciones: Array<{ ubicacion: string; texto: string }>;
  comentario_general: string;
};

export type ActaLibro = {
  id: string;
  tipo: "revision" | "verificacion" | "aprobacion_final" | "formato_editorial";
  revision_id: string | null;
  capitulo_id: string;
  anio: number;
  consecutivo: number;
  folio: string;
  fecha_emision: string;
  estado: "en_proceso" | "vigente" | "anulada";
  hash_folio: string | null;
  storage_path: string | null;
  datos: DatosImpresosActa | null;
  emitida_at: string | null;
  anulada_at: string | null;
  motivo_anulacion: string | null;
};

export type ResultadoAccion<T = undefined> =
  | { ok: true; data?: T }
  | { ok: false; error: string };
