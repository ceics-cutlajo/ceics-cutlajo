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

export const dynamic = "force-dynamic";

export default async function ComiteProtocoloPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ advertencia?: string }>;
}) {
  const { id } = await params;
  const { advertencia } = await searchParams;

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
          .select("numero_oficio, observaciones")
          .eq("protocolo_id", id)
          .lt("ronda", rondaActualProt)
          .order("ronda", { ascending: false })
          .limit(1)
          .maybeSingle()
      : Promise.resolve({ data: null }),
  ]);
  const preInformeRow = preResp.data;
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
  const timeline = derivarTimeline({
    estado: datos.protocolo.estado,
    submitted_at: datos.protocolo.submitted_at,
    versionMaxPreInforme: preInformeRow?.version ?? 0,
  });
  const docxUrl = acta?.docx_storage_path
    ? `/api/actas/${acta.id}?f=docx`
    : null;
  const pdfUrl = acta?.pdf_storage_path ? `/api/actas/${acta.id}?f=pdf` : null;
  const actaPrev = actaPrevResp.data;
  const observacionesPrevias = actaPrev?.observaciones
    ? {
        numero_oficio: actaPrev.numero_oficio,
        observaciones: actaPrev.observaciones,
      }
    : null;
  const votosComite = await resumenVotacionProtocolo(id, miembrosElegibles, {
    id,
    ronda_actual: rondaActualProt,
    estado: datos.protocolo.estado,
    emailsConflicto: [
      ipUsuario?.email,
      ...datos.coInvestigadores.map((c) => c.email),
    ].filter((v): v is string => !!v),
  });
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
  const mostrarBannerEmitir =
    modoBanner !== null &&
    datos.protocolo.estado === "listo_dictamen" &&
    acta === null;

  return (
    <div className="space-y-6">
      <Link
        href="/comite/bandeja"
        className="block text-sm text-ink-500 hover:underline"
      >
        ← Volver a la bandeja
      </Link>
      {advertencia && (
        <div className="rounded-md border border-warn/30 bg-warn-soft/40 px-4 py-3 text-sm text-ink-800">
          ⚠ {advertencia}
        </div>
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
      {acta && (
        <CardActa
          actaId={acta.id}
          puedeReenviar={esPresidente || esSecretario}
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
          docxUrl={docxUrl}
          pdfUrl={pdfUrl}
          enviadaAt={acta.enviada_a_investigador_at}
        />
      )}
      <section className="card p-6">
        <PanelVotacionComite votos={votosComite} />
      </section>
      {observacionesPrevias && (
        <section className="card border border-info/40 bg-info-soft/40 p-6">
          <p className="text-eyebrow text-info">Re-evaluación dirigida</p>
          <h2 className="mt-1 text-display-2">
            Observaciones de la ronda anterior
          </h2>
          <p className="mt-2 text-sm leading-relaxed text-ink-700">
            El comité solicitó estas correcciones en el oficio{" "}
            <strong>{observacionesPrevias.numero_oficio}</strong>. La IA
            verificó si se atendieron en esta nueva versión; las que sigan
            pendientes aparecen marcadas como «Observación previa NO atendida»
            en las observaciones críticas del pre-dictamen.
          </p>
          <pre className="mt-3 whitespace-pre-wrap rounded-md bg-bg-1 p-4 font-sans text-sm leading-relaxed text-ink-800">
            {observacionesPrevias.observaciones}
          </pre>
        </section>
      )}
      <Revisar
        protocoloId={id}
        protocolo={datos.protocolo}
        coInvestigadores={datos.coInvestigadores}
        documentos={documentosConUrl}
        ipNombre={ipNombre}
        conflictoInteres={conflictoInteres}
        esPresidente={esPresidente}
        evaluacionPrevia={evaluacionPrevia}
        progresoVotacion={progresoVotacion}
        preInforme={
          preInformeRow
            ? {
                id: preInformeRow.id,
                version: preInformeRow.version,
                generado_at: preInformeRow.generado_at,
                modelo_usado: preInformeRow.modelo_usado,
                resumen_ejecutivo: preInformeRow.resumen_ejecutivo,
                cumple_global: preInformeRow.cumple_global,
                total_items_evaluados: preInformeRow.total_items_evaluados,
                items_cumple: preInformeRow.items_cumple,
                items_no_cumple: preInformeRow.items_no_cumple,
                items_parcial: preInformeRow.items_parcial,
                items_no_aplica: preInformeRow.items_no_aplica,
                observaciones_criticas:
                  preInformeRow.observaciones_criticas ?? [],
                sugerencias: preInformeRow.sugerencias ?? [],
                duracion_segundos: preInformeRow.duracion_segundos,
                contenido: preInformeRow.contenido as PreDictamen,
              }
            : null
        }
      />
    </div>
  );
}
