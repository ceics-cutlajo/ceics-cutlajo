/**
 * Expediente del protocolo para el comité: datos, equipo y documentos.
 *
 * Componente de servidor (solo lectura): no viaja al navegador más que como
 * HTML. Lo interactivo de la pantalla — el disparador del análisis de IA y el
 * formulario de voto — vive en `revisar.tsx`.
 */
import { Download } from "lucide-react";
import type {
  ProtocoloCompleto,
  CoInvestigadorRow,
  DocumentoRow,
} from "@/lib/protocolos/queries";
import {
  ETIQUETAS_AREA,
  ETIQUETAS_DOCUMENTO,
  ETIQUETAS_RIESGO,
  ETIQUETAS_TIPO_INV,
  type TipoDocumento,
} from "@/lib/protocolos/schemas";

type DocumentoConUrl = DocumentoRow & { urlDescarga: string | null };

export function ExpedienteProtocolo({
  protocolo,
  coInvestigadores,
  documentos,
  documentosHistorial = [],
  ipNombre,
  rondaActual,
}: {
  protocolo: ProtocoloCompleto;
  coInvestigadores: CoInvestigadorRow[];
  documentos: DocumentoConUrl[];
  /** Versiones de rondas anteriores ya sustituidas (para comparar). */
  documentosHistorial?: DocumentoConUrl[];
  ipNombre: string;
  rondaActual: number;
}) {
  const involucra = [
    protocolo.involucra_humanos && "Seres humanos",
    protocolo.involucra_menores && "Menores de edad",
    protocolo.involucra_datos_geneticos && "Datos genéticos",
    protocolo.involucra_medicamento && "Medicamento o producto de salud",
  ].filter((v): v is string => !!v);

  return (
    <>
      {/* Datos del protocolo */}
      <section className="card p-6">
        <h2 className="text-display-2">Datos del protocolo</h2>
        <dl className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2">
          <DatoCampo
            label="Tipo de investigación"
            valor={
              protocolo.tipo_investigacion_id
                ? (ETIQUETAS_TIPO_INV[
                    protocolo.tipo_investigacion_id as keyof typeof ETIQUETAS_TIPO_INV
                  ] ?? protocolo.tipo_investigacion_id)
                : null
            }
          />
          <DatoCampo
            label="Clasificación de riesgo"
            valor={
              protocolo.clasificacion_riesgo
                ? (ETIQUETAS_RIESGO[protocolo.clasificacion_riesgo] ??
                  protocolo.clasificacion_riesgo)
                : null
            }
          />
          <DatoCampo
            label="Involucra"
            valor={involucra.length > 0 ? involucra.join(", ") : null}
          />
          <DatoCampo
            label="Área de conocimiento (SECIHTI)"
            valor={
              protocolo.area_conocimiento_id
                ? (ETIQUETAS_AREA[protocolo.area_conocimiento_id] ??
                  `Área ${protocolo.area_conocimiento_id}`)
                : null
            }
          />
        </dl>

        {protocolo.solicita_dispensa_consentimiento && (
          <div className="mt-4 rounded-md border border-info/30 bg-info-soft px-4 py-3 text-sm text-info">
            El investigador solicita dispensa de consentimiento informado (estudio
            retrospectivo / datos secundarios).
          </div>
        )}

        {protocolo.resumen && (
          <Apartado titulo="Resumen">
            <p className="text-sm leading-relaxed text-ink-800">{protocolo.resumen}</p>
          </Apartado>
        )}
        {protocolo.objetivo_general && (
          <Apartado titulo="Objetivo general">
            <p className="text-sm leading-relaxed text-ink-800">
              {protocolo.objetivo_general}
            </p>
          </Apartado>
        )}
        {protocolo.objetivos_especificos.length > 0 && (
          <Apartado titulo="Objetivos específicos">
            <ul className="list-disc pl-5 text-sm leading-relaxed text-ink-800">
              {protocolo.objetivos_especificos.map((o, i) => (
                <li key={i}>{o}</li>
              ))}
            </ul>
          </Apartado>
        )}
        {protocolo.metodologia && (
          <Apartado titulo="Metodología">
            <p className="text-sm leading-relaxed text-ink-800">{protocolo.metodologia}</p>
          </Apartado>
        )}
      </section>

      {/* Equipo */}
      <section className="card p-6">
        <h2 className="text-display-2">Equipo de investigación</h2>
        <p className="mt-1 text-sm text-ink-500">
          {coInvestigadores.length} co-investigador
          {coInvestigadores.length === 1 ? "" : "es"}
        </p>
        <div className="mt-4 space-y-2">
          <div className="rounded-md border border-ink-150 px-4 py-3 text-sm">
            <strong>{ipNombre}</strong> — Investigador Principal
          </div>
          {coInvestigadores.map((c) => (
            <div key={c.id} className="rounded-md border border-ink-150 px-4 py-3 text-sm">
              {c.nombre} {c.apellido_paterno}
              {c.apellido_materno ? ` ${c.apellido_materno}` : ""}
              {c.adscripcion && ` · ${c.adscripcion}`}
              {c.email && <span className="text-ink-500"> · {c.email}</span>}
            </div>
          ))}
        </div>
      </section>

      {/* Documentos */}
      <section className="card p-6">
        <h2 className="text-display-2">Documentos ({documentos.length})</h2>
        {rondaActual > 1 && documentos.some((d) => d.ronda === rondaActual) && (
          <p className="mt-1 text-sm text-ink-500">
            Los marcados como <strong>Nuevo en ronda {rondaActual}</strong> son las
            versiones corregidas que envió el investigador; las versiones
            anteriores se conservan abajo para comparar.
          </p>
        )}
        <ul className="mt-4 space-y-2">
          {documentos.map((d) => (
            <li
              key={d.id}
              className="flex items-center justify-between gap-3 rounded-md border border-ink-150 px-4 py-3 text-sm"
            >
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2 font-medium">
                  {d.tipo_documento_id === "anexo"
                    ? `Anexo: ${d.etiqueta || "(sin etiqueta)"}`
                    : (ETIQUETAS_DOCUMENTO[d.tipo_documento_id as TipoDocumento] ??
                      d.tipo_documento_id)}
                  {rondaActual > 1 && d.ronda === rondaActual && (
                    <span className="rounded-full bg-good-soft px-2 py-0.5 text-[11px] font-medium text-good">
                      Nuevo en ronda {d.ronda}
                    </span>
                  )}
                  {d.ronda > rondaActual && (
                    // El investigador ya subió algo para la siguiente ronda,
                    // pero todavía no envía sus correcciones.
                    <span className="rounded-full bg-warn-soft px-2 py-0.5 text-[11px] font-medium text-warn">
                      En preparación · aún no enviado
                    </span>
                  )}
                </div>
                <div className="truncate font-mono text-xs text-ink-500">
                  {d.nombre_original} · {(d.tamano_bytes / 1024 / 1024).toFixed(2)} MB
                </div>
              </div>
              <EnlaceDescarga url={d.urlDescarga} />
            </li>
          ))}
        </ul>
        {documentosHistorial.length > 0 && (
          <details className="mt-4 rounded-md border border-ink-150 bg-ink-50 px-4 py-3">
            <summary className="cursor-pointer text-sm font-medium text-ink-700">
              Versiones anteriores ({documentosHistorial.length})
            </summary>
            <ul className="mt-3 space-y-2">
              {documentosHistorial.map((d) => (
                <li key={d.id} className="flex items-center justify-between gap-3 text-sm">
                  <span className="min-w-0 text-ink-600">
                    {ETIQUETAS_DOCUMENTO[d.tipo_documento_id as TipoDocumento] ??
                      d.tipo_documento_id}{" "}
                    <span className="text-ink-400">· ronda {d.ronda} ·</span>{" "}
                    <span className="font-mono text-xs">{d.nombre_original}</span>
                  </span>
                  {d.urlDescarga && <EnlaceDescarga url={d.urlDescarga} />}
                </li>
              ))}
            </ul>
          </details>
        )}
      </section>
    </>
  );
}

function EnlaceDescarga({ url }: { url: string | null }) {
  if (!url) return <span className="text-xs text-ink-400">No disponible</span>;
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex shrink-0 items-center gap-1 text-sm font-medium text-accent hover:underline"
    >
      Descargar
      <Download aria-hidden size={14} />
    </a>
  );
}

function Apartado({ titulo, children }: { titulo: string; children: React.ReactNode }) {
  return (
    <div className="mt-6">
      <div className="text-eyebrow mb-1 text-ink-500">{titulo}</div>
      {children}
    </div>
  );
}

function DatoCampo({ label, valor }: { label: string; valor: string | number | null }) {
  return (
    <div>
      <dt className="text-eyebrow text-ink-500">{label}</dt>
      <dd className="mt-1 text-sm text-ink-900">{valor ?? "—"}</dd>
    </div>
  );
}
