import { constanciasEmitidas } from "@/lib/libro/constancias";
import { Documentos } from "../../../_ui/documentos";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft, ExternalLink } from "lucide-react";
import { Aviso } from "@/components/ui/aviso";
import { esUuid } from "@/lib/libro/bitacora";
import { DICTAMEN_OPCION } from "@/lib/libro/constantes";
import { fechaHoraCorta } from "@/lib/libro/fechas";
import {
  listarObservaciones,
  obtenerCapitulo,
  obtenerConfigLibro,
  obtenerRevision,
} from "@/lib/libro/queries";
import { BORRADOR_VACIO } from "@/lib/libro/reglas";
import { RUTA_LIBRO } from "@/lib/libro/rutas";
import {
  asignacionVigente,
  nombrePerfilConGrado,
  obtenerUsuarioLibro,
  tienePerfil,
} from "@/lib/libro/sesion";
import { ChipDictamen } from "../../../_ui/chips";
import { PanelRevision } from "./panel-revision";

// Emitir genera el acta en PDF y la guarda: se le da margen de tiempo.
export const maxDuration = 60;

/** Pantalla del revisor: el capítulo a un lado y su revisión al otro. */
export default async function CapituloPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const u = await obtenerUsuarioLibro();
  if (!esUuid(id)) notFound();

  const asignacion = await asignacionVigente(u.email, id);
  if (!asignacion) {
    // La coordinación ve cualquier capítulo desde su expediente.
    if (u.esCoordinador) redirect(`${RUTA_LIBRO}/coordinacion/capitulo/${id}`);
    notFound();
  }
  if (!tienePerfil(u)) redirect(`${RUTA_LIBRO}/mis-datos`);

  const [config, expediente, actual] = await Promise.all([
    obtenerConfigLibro(),
    obtenerCapitulo(id),
    obtenerRevision(asignacion.id),
  ]);
  if (!config || !expediente) notFound();
  const { capitulo, versiones } = expediente;
  const hayArchivo = versiones.length > 0;
  const emitida = actual?.revision.estado === "emitida";
  const constancias = await constanciasEmitidas(actual?.acta ? [actual.acta.id] : []);
  const urlPdf = `${RUTA_LIBRO}/archivo/capitulo/${capitulo.id}`;

  const observaciones =
    emitida && actual ? await listarObservaciones(actual.revision.id) : [];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <Link
            href={RUTA_LIBRO}
            className="inline-flex items-center gap-1 text-sm text-ink-500 hover:text-ink-800"
          >
            <ArrowLeft aria-hidden="true" size={15} />
            Mis capítulos
          </Link>
          <p className="mt-2 text-eyebrow uppercase text-ink-500">
            Capítulo {capitulo.numero}
          </p>
          <h1 className="font-display text-2xl font-bold leading-tight text-ink-900 sm:text-3xl">
            {capitulo.titulo || "Sin título"}
          </h1>
        </div>
        {hayArchivo && (
          <a href={urlPdf} target="_blank" rel="noopener" className="btn-secondary">
            <ExternalLink aria-hidden="true" size={16} />
            Abrir el capítulo en otra pestaña
          </a>
        )}
      </div>

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
        {/* Visor: en pantallas angostas se usa el botón de arriba. */}
        <section aria-label="Capítulo" className="hidden xl:block">
          {hayArchivo ? (
            <iframe
              src={urlPdf}
              title={`Capítulo ${capitulo.numero}`}
              className="sticky top-4 h-[calc(100vh-2rem)] min-h-[36rem] w-full rounded-md border border-ink-200 bg-white"
            />
          ) : (
            <div className="card px-6 py-16 text-center text-sm text-ink-500">
              El archivo de este capítulo aún no está disponible.
            </div>
          )}
        </section>

        <section aria-label="Mi revisión" className="space-y-5">
          {!hayArchivo && (
            <Aviso tono="aviso" titulo="Archivo aún no disponible" className="xl:hidden">
              La coordinación todavía no carga el PDF de este capítulo.
            </Aviso>
          )}

          {emitida && actual ? (
            <>
              <Aviso
                tono="exito"
                titulo="Revisión emitida"
                acciones={
                  actual.acta && (
                    <Documentos
                      id={actual.acta.id}
                      folio={actual.acta.folio}
                      editorial={!!actual.acta.datos?.editorial}
                      constancia={constancias.has(actual.acta.id)}
                    />
                  )
                }
              >
                {actual.revision.emitida_at
                  ? `Emitida el ${fechaHoraCorta(actual.revision.emitida_at)} · `
                  : ""}
                {actual.acta?.datos?.editorial ? "El acta firmada y el dictamen editorial están disponibles para ti y para la coordinación." : "El acta firmada quedó guardada."} Si necesitas corregir algo, pide a la coordinación
                que reabra tu revisión.
              </Aviso>

              <div className="card space-y-5 p-6">
                <div>
                  <p className="text-xs uppercase tracking-wider text-ink-500">Dictamen</p>
                  <div className="mt-1.5 flex flex-wrap items-center gap-2">
                    <p className="font-display text-lg font-semibold text-ink-900">
                      {actual.revision.dictamen
                        ? DICTAMEN_OPCION[actual.revision.dictamen]
                        : "—"}
                    </p>
                    {actual.revision.dictamen && (
                      <ChipDictamen dictamen={actual.revision.dictamen} />
                    )}
                  </div>
                </div>

                <div>
                  <p className="text-xs uppercase tracking-wider text-ink-500">
                    Observaciones ({observaciones.length})
                  </p>
                  {observaciones.length === 0 ? (
                    <p className="mt-1.5 text-sm text-ink-600">Sin observaciones.</p>
                  ) : (
                    <ol className="mt-2 space-y-3">
                      {observaciones.map((o) => (
                        <li key={o.numero} className="flex gap-3 text-sm leading-relaxed">
                          <span className="font-semibold text-ink-500">{o.numero}.</span>
                          <div className="min-w-0">
                            {o.ubicacion && (
                              <p className="font-semibold text-ink-800">{o.ubicacion}</p>
                            )}
                            <p className="whitespace-pre-wrap text-ink-700">{o.texto}</p>
                          </div>
                        </li>
                      ))}
                    </ol>
                  )}
                </div>

                {actual.revision.comentario_general && (
                  <div>
                    <p className="text-xs uppercase tracking-wider text-ink-500">
                      Comentario general
                    </p>
                    <p className="mt-1.5 whitespace-pre-wrap text-sm leading-relaxed text-ink-700">
                      {actual.revision.comentario_general}
                    </p>
                  </div>
                )}
              </div>
            </>
          ) : (
            <PanelRevision
              capituloId={capitulo.id}
              numero={capitulo.numero}
              borradorInicial={actual?.revision.borrador ?? BORRADOR_VACIO}
              declaracion={config.declaracion_revisor.trim()}
              firmante={{
                nombre: nombrePerfilConGrado(u.perfil),
                codigoUdg: u.perfil.codigo_udg,
                firmaActualizadaAt: u.perfil.firma_storage_path
                  ? u.perfil.firma_actualizada_at
                  : null,
              }}
              hayArchivo={hayArchivo}
              versionId={versiones[0]?.id ?? null}
            />
          )}
        </section>
      </div>
    </div>
  );
}
