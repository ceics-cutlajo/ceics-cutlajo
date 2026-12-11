import { notFound, redirect } from "next/navigation";
import Link from "next/link";
import { obtenerProtocolo } from "@/lib/protocolos/queries";
import { createAdminClient } from "@/lib/supabase/admin";
import { obtenerUsuarioActual } from "@/lib/auth/usuario-actual";
import { Revisar } from "./revisar";
import type { PreDictamen } from "@/lib/ia/schema-pre-dictamen";
import {
  obtenerEvaluacionUsuario,
  listarEvaluacionesProtocolo,
  listarMiembrosElegiblesComite,
} from "@/lib/evaluaciones/queries";
import { derivarTimeline } from "@/lib/timeline/derivar-etapa";
import { TimelineProtocolo } from "@/components/timeline/timeline-protocolo";
import { obtenerActaPorProtocolo } from "@/lib/actas/queries";
import { CardActa } from "@/components/actas/card-acta";
import { BannerEmitirDictamen } from "@/components/actas/banner-emitir-dictamen";
import { resumenVotacionProtocolo } from "@/lib/evaluaciones/transparencia";
import { PanelVotacionComite } from "@/components/evaluaciones/panel-votacion-comite";
import { Aviso } from "@/components/ui/aviso";
import {
  debeMostrarBannerEmitir,
  derivarTipoRonda,
  etiquetaRonda,
  parsearObservacionesActa,
} from "@/lib/reevaluacion/reglas";
import {
  obtenerContextoRonda,
  obtenerMarcasEvaluacion,
} from "@/lib/reevaluacion/queries";
import type { VerificacionRonda } from "./verificacion";
import { ExpedienteProtocolo } from "./expediente";

export const dynamic = "force-dynamic";

export default async function ComiteProtocoloPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ emitida?: string }>;
}) {
  const { id } = await params;
  const { emitida } = await searchParams;

  const usuario = await obtenerUsuarioActual();
  const esComite = usuario.roles.some((r) =>
    [
      "presidente",
      "comite_vocal",
      "comite_secretario",
      "admin_sistema",
    ].includes(r),
  );
  if (!esComite) {
    redirect("/dashboard");
  }

  const datos = await obtenerProtocolo(id, {
    incluirEventos: false,
    incluirExtraccion: false,
  });
  if (!datos) notFound();

  // El comité solo abre protocolos enviados (no borradores ajenos)
  if (datos.protocolo.estado === "borrador") {
    redirect("/comite/bandeja");
  }

  // La autorización y el expediente se resuelven antes de leer datos privados.
  // Después, estas lecturas son independientes y pueden ejecutarse juntas.
  const admin = createAdminClient();
  const usuarioActualId = usuario.usuarioId;
  const rondaActualProt = datos.protocolo.ronda_actual ?? 1;
  const [
    preResp,
    ipResp,
    evaluacionPrevia,
    miembrosElegibles,
    evaluacionesEmitidas,
    acta,
    actaPrevResp,
    contextoRonda,
  ] = await Promise.all([
    admin
      .from("pre_informes")
      .select(
        "id, version, generado_at, modelo_usado, contenido, resumen_ejecutivo, cumple_global, total_items_evaluados, items_cumple, items_no_cumple, items_parcial, items_no_aplica, observaciones_criticas, sugerencias, duracion_segundos",
      )
      .eq("protocolo_id", id)
      .order("version", { ascending: false })
      .limit(1)
      .maybeSingle(),
    admin
      .from("usuarios")
      .select("nombre, apellido_paterno, apellido_materno, email")
      .eq("id", datos.protocolo.investigador_principal_id)
      .single(),
    obtenerEvaluacionUsuario(id, usuarioActualId, rondaActualProt),
    listarMiembrosElegiblesComite(),
    listarEvaluacionesProtocolo(id, rondaActualProt),
    obtenerActaPorProtocolo(id),
    rondaActualProt > 1
      ? admin
          .from("actas")
          .select("numero_oficio, observaciones, resolucion")
          .eq("protocolo_id", id)
          .lt("ronda", rondaActualProt)
          .order("ronda", { ascending: false })
          .limit(1)
          .maybeSingle()
      : Promise.resolve({ data: null }),
    // Respuestas del investigador y disponibilidad de la verificación por
    // observación (migración 028).
    rondaActualProt > 1 ? obtenerContextoRonda(id, rondaActualProt, admin) : null,
  ]);
  // El pre-dictamen es POR RONDA (version = ronda). Antes se usaba el más
  // reciente de cualquier ronda: en la ronda 2 aparecía el de la ronda 1, la
  // página creía que ya estaba listo, nunca pedía el nuevo y el protocolo se
  // quedaba para siempre en "En evaluación IA". Ahora solo cuenta como vigente
  // el de la ronda en curso; uno anterior se muestra, si acaso, como referencia.
  const preInformeUltimo = preResp.data;
  const preInformeRow =
    preInformeUltimo && preInformeUltimo.version === rondaActualProt
      ? preInformeUltimo
      : null;
  const rondaEsperaPreDictamen = [
    "en_evaluacion_ia",
    "en_revision_comite",
    "listo_dictamen",
  ].includes(datos.protocolo.estado);
  const preInformeReferencia =
    !preInformeRow && preInformeUltimo && !rondaEsperaPreDictamen
      ? preInformeUltimo
      : null;
  const ipUsuario = ipResp.data;
  const ipNombre = ipUsuario
    ? `${ipUsuario.nombre} ${ipUsuario.apellido_paterno}${ipUsuario.apellido_materno ? " " + ipUsuario.apellido_materno : ""}`
    : "(IP no encontrado)";
  const conflictoInteres =
    datos.protocolo.investigador_principal_id === usuarioActualId;
  const progresoVotacion = {
    emitidos: evaluacionesEmitidas.length,
    decisivos: evaluacionesEmitidas.filter((e) => e.voto_global !== "abstener")
      .length,
    total: miembrosElegibles.length,
  };
  const esPresidente = usuario.roles.includes("presidente");
  const esSecretario = usuario.roles.includes("comite_secretario");
  const presidenteTitularId =
    miembrosElegibles.find((m) => m.esPresidente)?.id ?? null;
  const presidenteEsIP =
    !!presidenteTitularId &&
    presidenteTitularId === datos.protocolo.investigador_principal_id;
  // Las descargas se siguen firmando al clic, nunca durante la precarga.
  const documentosConUrl = datos.documentos.map((d) => ({
    ...d,
    urlDescarga: `/api/documentos/${d.id}`,
  }));
  const historialConUrl = datos.documentosHistorial.map((d) => ({
    ...d,
    urlDescarga: `/api/documentos/${d.id}`,
  }));
  const pdfUrl = acta?.pdf_storage_path ? `/api/actas/${acta.id}` : null;
  const actaPrev = actaPrevResp.data;
  const observacionesPrevias = actaPrev?.observaciones
    ? {
        numero_oficio: actaPrev.numero_oficio as string,
        lista: parsearObservacionesActa(actaPrev.observaciones as string),
      }
    : null;
  const tipoRonda = derivarTipoRonda(
    rondaActualProt,
    (actaPrev?.resolucion as string | null) ?? null,
    // Con la migración 028 la modalidad queda registrada al abrir la ronda.
    (datos.protocolo as { tipo_ronda?: string | null }).tipo_ronda ?? null,
  );
  const timeline = derivarTimeline({
    estado: datos.protocolo.estado,
    submitted_at: datos.protocolo.submitted_at,
    versionMaxPreInforme: preInformeUltimo?.version ?? 0,
    rondaActual: rondaActualProt,
    tipoRonda,
  });
  // Carril heredado de observaciones menores: no hay votación ni pre-dictamen
  // nuevos; Presidencia (o Secretaría por delegación) ratifica.
  const esperaRatificacion = datos.protocolo.estado === "correcciones_menores";
  const rotuloRonda = esperaRatificacion
    ? `Correcciones menores · ronda ${rondaActualProt} · ratifica Presidencia`
    : etiquetaRonda(tipoRonda, rondaActualProt);
  // Verificación por observación: solo si hay dónde guardarla (028) y el acta
  // anterior enlistó observaciones. En el carril heredado no hay votación.
  const respuestasInvestigador = new Map(
    (contextoRonda?.respuestas ?? [])
      .filter((r) => r.respuesta.trim().length > 0)
      .map((r) => [r.numero, r.respuesta]),
  );
  const marcasPropias =
    contextoRonda?.disponible && evaluacionPrevia
      ? await obtenerMarcasEvaluacion(evaluacionPrevia.id, admin)
      : [];
  const verificacion: VerificacionRonda | null =
    contextoRonda?.disponible &&
    contextoRonda.observaciones.length > 0 &&
    !esperaRatificacion
      ? {
          tipoRonda,
          oficio: contextoRonda.actaPrevia?.numero_oficio ?? null,
          observaciones: contextoRonda.observaciones,
          respuestas: Object.fromEntries(respuestasInvestigador),
          marcasPropias,
        }
      : null;
  const esVerificacionLigera =
    verificacion != null && tipoRonda === "verificacion_menores";

  // El acta más reciente puede ser de la ronda anterior (el investigador ya
  // reenvió correcciones y la ronda en curso aún no tiene dictamen).
  const actaEsDeRondaPrevia = acta != null && acta.ronda < rondaActualProt;
  const actaRecienEmitida =
    acta != null && !actaEsDeRondaPrevia && emitida === acta.numero_oficio;
  const rondasMostradas = new Map<string, number>();
  const votosComite = await resumenVotacionProtocolo(id, miembrosElegibles, {
    id,
    ronda_actual: rondaActualProt,
    estado: datos.protocolo.estado,
    emailsConflicto: [
      ipUsuario?.email,
      ...datos.coInvestigadores.map((c) => c.email),
    ].filter((v): v is string => !!v),
  }, rondasMostradas);
  // El panel puede heredar los votos de la ronda anterior (ratificación sin
  // votación): solo se rotula la modalidad si los votos son de la ronda en curso.
  const panelDeRondaActual =
    rondaActualProt > 1 && rondasMostradas.get(id) === rondaActualProt;
  // El banner se muestra cuando:
  //  - es Presidente y NO es IP del protocolo, o
  //  - es Secretario(a) y el Presidente titular SÍ es IP (delegación por COI).
  const puedeEmitirComoPresidente = esPresidente && !presidenteEsIP;
  const puedeEmitirComoSecretaria = esSecretario && presidenteEsIP;
  const modoBanner: "presidente" | "delegacion_secretaria" | null =
    puedeEmitirComoPresidente
      ? "presidente"
      : puedeEmitirComoSecretaria
        ? "delegacion_secretaria"
        : null;
  const mostrarBannerEmitir = debeMostrarBannerEmitir({
    estado: datos.protocolo.estado,
    modoBanner,
    rondaActual: rondaActualProt,
    rondaUltimaActa: acta?.ronda ?? null,
  });

  return (
    <div className="space-y-6">
      <Link
        href="/comite/bandeja"
        className="block text-sm text-ink-500 hover:underline"
      >
        ← Volver a protocolos en evaluación
      </Link>
      {actaRecienEmitida && acta && (
        <Aviso
          tono={acta.enviada_a_investigador_at ? "exito" : "aviso"}
          titulo={`Acta emitida — Oficio ${acta.numero_oficio}`}
        >
          {acta.enviada_a_investigador_at
            ? "El acta quedó registrada y se envió por correo al investigador con el PDF adjunto. Puedes descargarla en la tarjeta de abajo."
            : "El acta quedó registrada, pero el correo al investigador no se envió. Reenvíalo con el botón de la tarjeta de abajo."}
        </Aviso>
      )}
      {rotuloRonda && (
        <p className="text-eyebrow text-info">{rotuloRonda}</p>
      )}
      <TimelineProtocolo
        protocolo={datos.protocolo}
        ipNombre={ipNombre}
        coInvestigadores={datos.coInvestigadores}
        timeline={timeline}
        progresoVotacion={progresoVotacion}
        firmaPorDelegacion={presidenteEsIP}
      />
      {mostrarBannerEmitir && modoBanner && (
        <BannerEmitirDictamen
          protocoloId={id}
          recomendacion={datos.protocolo.recomendacion_comite}
          modo={modoBanner}
        />
      )}
      {esperaRatificacion && modoBanner && (
        <BannerEmitirDictamen
          protocoloId={id}
          recomendacion={null}
          modo={modoBanner}
          variante="ratificar_menores"
          oficioPrevio={(actaPrev?.numero_oficio as string | undefined) ?? null}
        />
      )}
      {acta && (
        <CardActa
          actaId={acta.id}
          esDeRondaPrevia={actaEsDeRondaPrevia}
          destacar={actaRecienEmitida}
          puedeReenviar={(esPresidente || esSecretario) && !actaEsDeRondaPrevia}
          numeroOficio={acta.numero_oficio}
          resolucion={
            acta.resolucion as
              | "aprobado"
              | "aprobado_con_observaciones"
              | "condicionado"
              | "no_aprobado"
          }
          fechaEmisionIso={acta.fecha_emision}
          vigenciaMeses={acta.vigencia_meses}
          fechaVencimientoIso={acta.fecha_vencimiento}
          hashFolio={acta.hash_folio}
          pdfUrl={pdfUrl}
          enviadaAt={acta.enviada_a_investigador_at}
        />
      )}
      <section className="card p-6">
        <PanelVotacionComite
          votos={votosComite}
          rotulo={panelDeRondaActual ? etiquetaRonda(tipoRonda, rondaActualProt) : null}
          verificacionLigera={panelDeRondaActual && tipoRonda === "verificacion_menores"}
        />
      </section>
      {observacionesPrevias && observacionesPrevias.lista.length > 0 && (
        <section className="card border border-info/40 bg-info-soft/40 p-6">
          <p className="text-eyebrow text-info">
            {tipoRonda === "verificacion_menores"
              ? "Verificación de observaciones"
              : "Re-evaluación dirigida"}
          </p>
          <h2 className="mt-1 text-display-2">
            Observaciones de la ronda anterior
          </h2>
          <p className="mt-2 text-sm leading-relaxed text-ink-700">
            El comité solicitó estas correcciones en el oficio{" "}
            <strong>{observacionesPrevias.numero_oficio}</strong>.{" "}
            {esVerificacionLigera
              ? "Verifica en la versión corregida de los documentos si cada una quedó atendida y registra tu conformidad al final de esta página; no hace falta repetir la evaluación completa."
              : "Revisa en la versión corregida de los documentos si cada una quedó atendida."}
            {preInformeRow
              ? " El pre-dictamen de esta ronda marca como «Observación previa NO atendida» las que la IA considera pendientes; es un apoyo, la valoración es tuya."
              : rondaEsperaPreDictamen
                ? esVerificacionLigera
                  ? " El análisis de apoyo de la IA aún se está generando; no necesitas esperarlo para verificar."
                  : " El pre-dictamen de esta ronda aún se está generando."
                : ""}
          </p>
          <ol className="mt-3 space-y-2">
            {observacionesPrevias.lista.map((o) => (
              <li
                key={o.numero}
                className="flex gap-3 rounded-md border border-ink-150 bg-white px-4 py-3 text-sm leading-relaxed text-ink-800"
              >
                <span className="font-semibold text-info">{o.numero}.</span>
                <span>
                  {o.texto}
                  {verificacion && (
                    <span className="mt-2 block whitespace-pre-line rounded-md bg-bg-1 px-3 py-2 text-ink-700">
                      <span className="font-medium text-ink-900">
                        Respuesta del investigador:
                      </span>{" "}
                      {respuestasInvestigador.get(o.numero) ?? "Sin respuesta registrada."}
                    </span>
                  )}
                </span>
              </li>
            ))}
          </ol>
        </section>
      )}
      {conflictoInteres && !evaluacionPrevia && (
        <Aviso tono="error" titulo="Conflicto de interés">
          Eres el Investigador Principal de este protocolo. Debes confirmar tu
          abstención por conflicto de interés al final de esta página.
        </Aviso>
      )}
      <ExpedienteProtocolo
        protocolo={datos.protocolo}
        coInvestigadores={datos.coInvestigadores}
        documentos={documentosConUrl}
        documentosHistorial={historialConUrl}
        ipNombre={ipNombre}
        rondaActual={rondaActualProt}
      />
      <Revisar
        protocoloId={id}
        estadoProtocolo={datos.protocolo.estado}
        recomendacionComite={datos.protocolo.recomendacion_comite ?? null}
        conflictoInteres={conflictoInteres}
        esPresidente={esPresidente}
        puedeEmitirDictamen={modoBanner !== null}
        rondaActual={rondaActualProt}
        evaluacionPrevia={evaluacionPrevia}
        progresoVotacion={progresoVotacion}
        verificacion={verificacion}
        preInforme={preInformeRow ? aPreInforme(preInformeRow) : null}
        preInformeReferencia={
          preInformeReferencia ? aPreInforme(preInformeReferencia) : null
        }
      />
    </div>
  );
}

type FilaPreInforme = {
  id: string;
  version: number;
  generado_at: string;
  modelo_usado: string | null;
  contenido: unknown;
  resumen_ejecutivo: string;
  cumple_global: boolean;
  total_items_evaluados: number;
  items_cumple: number;
  items_no_cumple: number;
  items_parcial: number;
  items_no_aplica: number;
  observaciones_criticas: string[] | null;
  sugerencias: string[] | null;
  duracion_segundos: number | null;
};

function aPreInforme(fila: FilaPreInforme) {
  return {
    id: fila.id,
    version: fila.version,
    generado_at: fila.generado_at,
    modelo_usado: fila.modelo_usado,
    resumen_ejecutivo: fila.resumen_ejecutivo,
    cumple_global: fila.cumple_global,
    total_items_evaluados: fila.total_items_evaluados,
    items_cumple: fila.items_cumple,
    items_no_cumple: fila.items_no_cumple,
    items_parcial: fila.items_parcial,
    items_no_aplica: fila.items_no_aplica,
    observaciones_criticas: fila.observaciones_criticas ?? [],
    sugerencias: fila.sugerencias ?? [],
    duracion_segundos: fila.duracion_segundos,
    contenido: fila.contenido as PreDictamen,
  };
}
