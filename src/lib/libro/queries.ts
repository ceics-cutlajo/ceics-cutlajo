/**
 * Lecturas del módulo del libro. Todas usan el cliente de servicio: quien
 * llama ya comprobó el permiso con `./sesion`.
 *
 * Se hacen consultas sencillas, una por tabla, y se combinan aquí (pocas
 * filas: decenas de capítulos y de revisores). Los números se ordenan en
 * código, no en la base.
 */
import { cache } from "react";
import { createAdminClient } from "@/lib/supabase/admin";
import { evaluarMenores, leerSeguimiento, type CierreMenores } from "./seguimiento";
import type { Dictamen } from "./constantes";
import {
  borradorTieneContenido,
  estadoAsignacion,
  normalizarBorrador,
  type EstadoAsignacion,
} from "./reglas";
import { nombrePerfilConGrado, type UsuarioLibro } from "./sesion";
import type {
  ActaLibro,
  Asignacion,
  Capitulo,
  ConfigLibro,
  PerfilLibro,
  Revision,
  VersionCapitulo,
} from "./tipos";

const COLUMNAS_CAPITULO = "id, numero, titulo, autores, estado";
const COLUMNAS_VERSION =
  "id, capitulo_id, version, storage_path, nombre_original, tamano_bytes, nota, created_at";
const COLUMNAS_ASIGNACION = "id, capitulo_id, revisor_email, activa, created_at";
const COLUMNAS_REVISION =
  "id, asignacion_id, capitulo_id, revisor_usuario_id, ronda, version_id, estado, borrador, dictamen, comentario_general, emitida_at";
const COLUMNAS_ACTA =
  "id, tipo, revision_id, capitulo_id, anio, consecutivo, folio, fecha_emision, estado, hash_folio, storage_path, datos, emitida_at, anulada_at, motivo_anulacion";
const COLUMNAS_PERFIL =
  "usuario_id, email, grado, nombre, apellido_paterno, apellido_materno, codigo_udg, firma_storage_path, firma_actualizada_at";

/**
 * Configuración del libro. `null` si la base aún no tiene la migración 029
 * (la sección muestra entonces un aviso en lugar de fallar).
 */
export const obtenerConfigLibro = cache(
  async (): Promise<ConfigLibro | null> => {
    const admin = createAdminClient();
    const { data, error } = await admin
      .from("libro_config")
      .select(
        "titulo_obra, encabezado_linea3, adscripcion_revisores, cargo_revisor_linea, prefijo_folio, lema_anual, declaracion_revisor, registro_abierto, tope_correos_dia",
      )
      .eq("id", 1)
      .maybeSingle();
    if (error || !data) return null;
    return data as ConfigLibro;
  },
);

function aRevision(fila: Record<string, unknown>): Revision {
  return {
    ...(fila as unknown as Revision),
    borrador: normalizarBorrador(fila.borrador),
  };
}

export type CapituloConVersion = Capitulo & {
  /** Versión vigente (la más reciente), o `null` si aún no se carga el PDF. */
  version: VersionCapitulo | null;
  totalVersiones: number;
};

function conVersiones(
  capitulos: Capitulo[],
  versiones: VersionCapitulo[],
): CapituloConVersion[] {
  return [...capitulos]
    .sort((a, b) => a.numero - b.numero)
    .map((c) => {
      const propias = versiones
        .filter((v) => v.capitulo_id === c.id)
        .sort((a, b) => b.version - a.version);
      return { ...c, version: propias[0] ?? null, totalVersiones: propias.length };
    });
}

export async function listarCapitulos(): Promise<CapituloConVersion[]> {
  const admin = createAdminClient();
  const [capitulos, versiones] = await Promise.all([
    admin.from("libro_capitulos").select(COLUMNAS_CAPITULO),
    admin.from("libro_capitulo_versiones").select(COLUMNAS_VERSION),
  ]);
  return conVersiones(
    (capitulos.data ?? []) as Capitulo[],
    (versiones.data ?? []) as VersionCapitulo[],
  );
}

export async function obtenerCapitulo(
  capituloId: string,
): Promise<{ capitulo: Capitulo; versiones: VersionCapitulo[] } | null> {
  const admin = createAdminClient();
  const [capitulo, versiones] = await Promise.all([
    admin
      .from("libro_capitulos")
      .select(COLUMNAS_CAPITULO)
      .eq("id", capituloId)
      .maybeSingle(),
    admin
      .from("libro_capitulo_versiones")
      .select(COLUMNAS_VERSION)
      .eq("capitulo_id", capituloId),
  ]);
  if (!capitulo.data) return null;
  return {
    capitulo: capitulo.data as Capitulo,
    versiones: ((versiones.data ?? []) as VersionCapitulo[]).sort(
      (a, b) => b.version - a.version,
    ),
  };
}

/** Acta vigente de cada revisión (por id de revisión). */
async function actasVigentes(
  revisionIds: string[],
): Promise<Map<string, ActaLibro>> {
  const mapa = new Map<string, ActaLibro>();
  if (revisionIds.length === 0) return mapa;
  const admin = createAdminClient();
  const { data } = await admin
    .from("libro_actas")
    .select(COLUMNAS_ACTA)
    .in("revision_id", revisionIds)
    .eq("tipo", "revision")
    .eq("estado", "vigente");
  for (const a of (data ?? []) as ActaLibro[]) {
    if (a.revision_id) mapa.set(a.revision_id, a);
  }
  return mapa;
}

export type MiCapitulo = {
  capitulo: Pick<Capitulo, "id" | "numero" | "titulo"> & { version: boolean };
  estado: EstadoAsignacion;
  dictamen: Dictamen | null;
  acta: { id: string; folio: string; editorial: boolean } | null;
};

/** Capítulos asignados a quien entró, con el estado de su revisión. */
export async function listarMisCapitulos(u: UsuarioLibro): Promise<MiCapitulo[]> {
  const admin = createAdminClient();
  const { data: asignaciones } = await admin
    .from("libro_asignaciones")
    .select(COLUMNAS_ASIGNACION)
    .eq("revisor_email", u.email)
    .eq("activa", true);
  const lista = (asignaciones ?? []) as Asignacion[];
  if (lista.length === 0) return [];

  const capituloIds = lista.map((a) => a.capitulo_id);
  const [capitulos, versiones, revisiones] = await Promise.all([
    admin.from("libro_capitulos").select("id, numero, titulo").in("id", capituloIds),
    admin
      .from("libro_capitulo_versiones")
      .select("capitulo_id")
      .in("capitulo_id", capituloIds),
    admin
      .from("libro_revisiones")
      .select(COLUMNAS_REVISION)
      .in(
        "asignacion_id",
        lista.map((a) => a.id),
      )
      .eq("ronda", 1),
  ]);
  const revs = ((revisiones.data ?? []) as Record<string, unknown>[]).map(aRevision);
  const actas = await actasVigentes(revs.map((r) => r.id));

  const conPdf = new Set((versiones.data ?? []).map(v => v.capitulo_id));
  return (capitulos.data ?? []).sort((a, b) => a.numero - b.numero).map((capitulo) => {
    const asignacion = lista.find((a) => a.capitulo_id === capitulo.id)!;
    const revision = revs.find((r) => r.asignacion_id === asignacion.id) ?? null;
    const acta = revision ? actas.get(revision.id) : undefined;
    return {
      capitulo: { id: capitulo.id, numero: capitulo.numero, titulo: capitulo.titulo, version: conPdf.has(capitulo.id) },
      estado: estadoAsignacion({
        registrado: true,
        revision: revision
          ? {
              estado: revision.estado,
              tieneContenido: borradorTieneContenido(revision.borrador),
            }
          : null,
      }),
      dictamen: revision?.estado === "emitida" ? revision.dictamen : null,
      acta: acta ? { id: acta.id, folio: acta.folio, editorial: !!acta.datos?.editorial } : null,
    };
  });
}

/** Revisión (ronda 1) de una asignación, con su acta vigente si ya se emitió. */
export async function obtenerRevision(
  asignacionId: string,
): Promise<{ revision: Revision; acta: ActaLibro | null } | null> {
  const admin = createAdminClient();
  const { data } = await admin
    .from("libro_revisiones")
    .select(COLUMNAS_REVISION)
    .eq("asignacion_id", asignacionId)
    .eq("ronda", 1)
    .maybeSingle();
  if (!data) return null;
  const revision = aRevision(data);
  const actas = await actasVigentes([revision.id]);
  return { revision, acta: actas.get(revision.id) ?? null };
}

export type RevisorEnTablero = {
  asignacionId: string;
  email: string;
  aceptadaAt: string | null;
  versionId: string | null;
  /** Nombre con grado si ya capturó sus datos. */
  nombre: string | null;
  tieneFirma: boolean;
  estado: EstadoAsignacion;
  revisionId: string | null;
  dictamen: Dictamen | null;
  emitidaAt: string | null;
  acta: { id: string; folio: string; editorial: boolean } | null;
};

export type FilaTablero = {
  capitulo: CapituloConVersion;
  revisores: RevisorEnTablero[];
  menores: CierreMenores;
};

export type Tablero = {
  filas: FilaTablero[];
  resumen: {
    capitulos: number;
    sinArchivo: number;
    sinRevisores: number;
    asignaciones: number;
    emitidas: number;
    enBorrador: number;
    pendientes: number;
    sinRegistro: number;
    porDictamen: Record<Dictamen, number>;
    /** Capítulos con al menos un revisor y todas sus revisiones emitidas. */
    capitulosCompletos: number;
  };
};

/** Todo lo que ve la coordinación: capítulos × revisores. */
export async function obtenerTablero(): Promise<Tablero> {
  const admin = createAdminClient();
  const [capitulos, versiones, asignaciones, revisiones, perfiles, seguimiento] =
    await Promise.all([
      admin.from("libro_capitulos").select(COLUMNAS_CAPITULO),
      admin.from("libro_capitulo_versiones").select(COLUMNAS_VERSION),
      admin.from("libro_asignaciones").select(COLUMNAS_ASIGNACION).eq("activa", true),
      admin.from("libro_revisiones").select(COLUMNAS_REVISION).eq("ronda", 1),
      admin.from("libro_perfiles").select(COLUMNAS_PERFIL),
      leerSeguimiento(admin),
    ]);
  const revs = ((revisiones.data ?? []) as Record<string, unknown>[]).map(aRevision);
  const actas = await actasVigentes(
    revs.filter((r) => r.estado === "emitida").map((r) => r.id),
  );
  const perfilPorCorreo = new Map(
    ((perfiles.data ?? []) as PerfilLibro[]).map((p) => [p.email, p]),
  );
  const lista = (asignaciones.data ?? []) as Asignacion[];

  const resumen: Tablero["resumen"] = {
    capitulos: 0,
    sinArchivo: 0,
    sinRevisores: 0,
    asignaciones: lista.length,
    emitidas: 0,
    enBorrador: 0,
    pendientes: 0,
    sinRegistro: 0,
    porDictamen: {
      aprobado: 0,
      aprobado_obs_menores: 0,
      aprobado_obs_mayores: 0,
      no_publicable: 0,
    },
    capitulosCompletos: 0,
  };

  const filas = conVersiones(
    (capitulos.data ?? []) as Capitulo[],
    (versiones.data ?? []) as VersionCapitulo[],
  ).map((capitulo): FilaTablero => {
    const revisores = lista
      .filter((a) => a.capitulo_id === capitulo.id)
      .sort((a, b) => a.revisor_email.localeCompare(b.revisor_email))
      .map((a): RevisorEnTablero => {
        const perfil = perfilPorCorreo.get(a.revisor_email) ?? null;
        const revision = revs.find((r) => r.asignacion_id === a.id) ?? null;
        const estado = estadoAsignacion({
          registrado: perfil !== null,
          revision: revision
            ? {
                estado: revision.estado,
                tieneContenido: borradorTieneContenido(revision.borrador),
              }
            : null,
        });
        const acta = revision ? actas.get(revision.id) : undefined;
        const emitida = revision?.estado === "emitida";
        if (estado === "emitida") resumen.emitidas++;
        else if (estado === "borrador") resumen.enBorrador++;
        else if (estado === "pendiente") resumen.pendientes++;
        else resumen.sinRegistro++;
        if (emitida && revision?.dictamen && revision.dictamen in resumen.porDictamen) {
          resumen.porDictamen[revision.dictamen]++;
        }
        return {
          asignacionId: a.id,
          email: a.revisor_email,
          aceptadaAt: seguimiento.aceptaciones.get(a.revisor_email) ?? null,
          versionId: revision?.version_id ?? null,
          nombre: perfil ? nombrePerfilConGrado(perfil) : null,
          tieneFirma: !!perfil?.firma_storage_path,
          estado,
          revisionId: revision?.id ?? null,
          dictamen: emitida ? (revision?.dictamen ?? null) : null,
          emitidaAt: emitida ? (revision?.emitida_at ?? null) : null,
          acta: acta ? { id: acta.id, folio: acta.folio, editorial: !!acta.datos?.editorial } : null,
        };
      });
    resumen.capitulos++;
    if (!capitulo.version) resumen.sinArchivo++;
    if (revisores.length === 0) resumen.sinRevisores++;
    else if (revisores.every((r) => r.estado === "emitida")) {
      resumen.capitulosCompletos++;
    }
    const menores = evaluarMenores(capitulo.id, versiones.data ?? [], revisores, seguimiento.cierres);
    return { capitulo, revisores, menores };
  });

  return { filas, resumen };
}

export type DetalleRevision = {
  revisor: RevisorEnTablero;
  revision: Revision | null;
  actasAnuladas: ActaLibro[];
};

/** Un capítulo con todo su expediente, para la coordinación. */
export async function obtenerExpedienteCapitulo(capituloId: string): Promise<{
  capitulo: Capitulo;
  versiones: VersionCapitulo[];
  revisiones: DetalleRevision[];
  menores: CierreMenores;
} | null> {
  const base = await obtenerCapitulo(capituloId);
  if (!base) return null;
  const admin = createAdminClient();
  const [asignaciones, revisiones, actasTodas, seguimiento] = await Promise.all([
    admin
      .from("libro_asignaciones")
      .select(COLUMNAS_ASIGNACION)
      .eq("capitulo_id", capituloId)
      .eq("activa", true),
    admin
      .from("libro_revisiones")
      .select(COLUMNAS_REVISION)
      .eq("capitulo_id", capituloId)
      .eq("ronda", 1),
    admin.from("libro_actas").select(COLUMNAS_ACTA).eq("capitulo_id", capituloId),
    leerSeguimiento(admin),
  ]);
  const lista = (asignaciones.data ?? []) as Asignacion[];
  if (asignaciones.error || revisiones.error || actasTodas.error) {
    throw new Error("No se pudo comprobar el expediente completo.");
  }
  const correos = lista.map((a) => a.revisor_email);
  const perfiles =
    correos.length > 0
      ? (((
          await admin.from("libro_perfiles").select(COLUMNAS_PERFIL).in("email", correos)
        ).data ?? []) as PerfilLibro[])
      : [];
  const revs = ((revisiones.data ?? []) as Record<string, unknown>[]).map(aRevision);
  const actas = (actasTodas.data ?? []) as ActaLibro[];

  const detalle: DetalleRevision[] = lista
    .sort((a, b) => a.revisor_email.localeCompare(b.revisor_email))
    .map((a) => {
      const perfil = perfiles.find((p) => p.email === a.revisor_email) ?? null;
      const revision = revs.find((r) => r.asignacion_id === a.id) ?? null;
      const propias = revision
        ? actas.filter((x) => x.revision_id === revision.id)
        : [];
      const vigente = propias.find(
        (x) => x.estado === "vigente" && x.tipo === "revision",
      );
      const emitida = revision?.estado === "emitida";
      return {
        revisor: {
          asignacionId: a.id,
          email: a.revisor_email,
          aceptadaAt: seguimiento.aceptaciones.get(a.revisor_email) ?? null,
          versionId: revision?.version_id ?? null,
          nombre: perfil ? nombrePerfilConGrado(perfil) : null,
          tieneFirma: !!perfil?.firma_storage_path,
          estado: estadoAsignacion({
            registrado: perfil !== null,
            revision: revision
              ? {
                  estado: revision.estado,
                  tieneContenido: borradorTieneContenido(revision.borrador),
                }
              : null,
          }),
          revisionId: revision?.id ?? null,
          dictamen: emitida ? (revision?.dictamen ?? null) : null,
          emitidaAt: emitida ? (revision?.emitida_at ?? null) : null,
          acta: vigente ? { id: vigente.id, folio: vigente.folio, editorial: !!vigente.datos?.editorial } : null,
        },
        revision,
        actasAnuladas: propias
          .filter((x) => x.estado === "anulada")
          .sort((x, y) => x.consecutivo - y.consecutivo),
      };
    });
  const menores = evaluarMenores(capituloId, base.versiones, detalle.map(d => d.revisor), seguimiento.cierres);
  return { ...base, revisiones: detalle, menores };
}

/** Observaciones emitidas de una revisión, en su orden. */
export async function listarObservaciones(
  revisionId: string,
): Promise<Array<{ numero: number; ubicacion: string; texto: string }>> {
  const admin = createAdminClient();
  const { data } = await admin
    .from("libro_observaciones")
    .select("numero, ubicacion, texto")
    .eq("revision_id", revisionId);
  return ((data ?? []) as Array<{ numero: number; ubicacion: string; texto: string }>).sort(
    (a, b) => a.numero - b.numero,
  );
}

export async function listarEquipo(): Promise<
  Array<{ email: string; nota: string | null; created_at: string }>
> {
  const admin = createAdminClient();
  const { data } = await admin
    .from("libro_equipo")
    .select("email, nota, created_at");
  return (
    (data ?? []) as Array<{ email: string; nota: string | null; created_at: string }>
  ).sort((a, b) => a.email.localeCompare(b.email));
}

/** Acta por su huella pública (página de verificación). */
export async function obtenerActaPorHash(hash: string): Promise<ActaLibro | null> {
  if (!/^[0-9a-f]{16}$/.test(hash)) return null;
  const admin = createAdminClient();
  const { data } = await admin
    .from("libro_actas")
    .select(COLUMNAS_ACTA)
    .eq("hash_folio", hash)
    .maybeSingle();
  return (data as ActaLibro | null) ?? null;
}
