import { EmitirConstancia } from "./emitir-constancia";
import { constanciasEmitidas, emisionHabilitada } from "@/lib/libro/constancias";
import { Documentos } from "../../../../_ui/documentos";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, ExternalLink } from "lucide-react";
import { esUuid } from "@/lib/libro/bitacora";
import { DICTAMEN_OPCION, NUMERO_CAPITULO_PRUEBA } from "@/lib/libro/constantes";
import { fechaCorta, fechaHoraCorta, tamanoLegible } from "@/lib/libro/fechas";
import {
  listarObservaciones,
  obtenerExpedienteCapitulo,
} from "@/lib/libro/queries";
import { RUTA_LIBRO } from "@/lib/libro/rutas";
import { Aviso } from "@/components/ui/aviso";
import { exigirCoordinador } from "@/lib/libro/sesion";
import { ChipDictamen, ChipEstado, ChipNeutro } from "../../../../_ui/chips";
import {
  AccionesRevisor,
  AprobarMenores,
  AgregarRevisor,
  BotonEliminarCapitulo,
  BotonQuitarVersion,
  FormularioCapitulo,
  SubirVersion,
} from "./acciones-capitulo";

/** Expediente de un capítulo para la coordinación. */
export default async function ExpedienteCapituloPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  await exigirCoordinador();
  if (!esUuid(id)) notFound();
  const expediente = await obtenerExpedienteCapitulo(id);
  if (!expediente) notFound();
  const { capitulo, versiones, revisiones, menores } = expediente;

  const observacionesPorRevision = new Map(
    await Promise.all(
      revisiones
        .filter((r) => r.revision?.estado === "emitida")
        .map(
          async (r) =>
            [r.revision!.id, await listarObservaciones(r.revision!.id)] as const,
        ),
    ),
  );
  // Solo se ofrece eliminar un capítulo que no tiene revisores (el servidor
  // comprueba además que no tenga actas ni asignaciones retiradas).
  const sinMovimientos = revisiones.length === 0;
  const constancias = await constanciasEmitidas(
    revisiones.flatMap(({ revisor }) => revisor.acta ? [revisor.acta.id] : []),
  );
  const esPrueba = capitulo.numero === NUMERO_CAPITULO_PRUEBA;

  return (
    <div className="space-y-6">
      <div>
        <Link
          href={`${RUTA_LIBRO}/coordinacion`}
          className="inline-flex items-center gap-1 text-sm text-ink-500 hover:text-ink-800"
        >
          <ArrowLeft aria-hidden="true" size={15} />
          Tablero
        </Link>
        <p className="mt-2 text-eyebrow uppercase text-ink-500">
          Capítulo {capitulo.numero}
        </p>
        <h1 className="font-display text-2xl font-bold leading-tight text-ink-900 sm:text-3xl">
          {capitulo.titulo || "Sin título"}
        </h1>
        {capitulo.autores && (
          <p className="mt-1 text-sm text-ink-600">{capitulo.autores}</p>
        )}
      </div>

      {esPrueba && (
        <Aviso tono="info" titulo="Capítulo de prueba">
          El número {NUMERO_CAPITULO_PRUEBA} está reservado para ensayar el
          flujo completo (asignar, revisar, firmar y emitir el acta). Al
          terminar puedes eliminarlo aquí abajo, con todo y sus revisiones y
          actas.
        </Aviso>
      )}

      {menores && (
        <section className="card space-y-3 p-5 sm:p-6">
          <h2 className="font-display text-lg font-semibold text-ink-900">
            {menores.aprobado ? "Aprobado para publicación" : "Correcciones menores"}
          </h2>
          {menores.aprobado ? (
            <p className="text-sm text-ink-700">
              {menores.aprobado.correo} validó la versión {menores.corregida} el{" "}
              {fechaHoraCorta(menores.aprobado.fecha)}. Se conservan las actas originales.
            </p>
          ) : (
            <>
              <p className="text-sm leading-relaxed text-ink-700">
                Los dictámenes de la versión {menores.revisada} permiten que coordinación
                verifique los ajustes sin pedir una segunda revisión.{" "}
                {menores.corregida
                  ? `Comprueba los cambios en la versión ${menores.corregida}.`
                  : "Carga la versión corregida en «Archivo del capítulo» para poder validarla."}
              </p>
              {menores.corregida && (
                <AprobarMenores key={menores.id} capituloId={id} cierreId={menores.id} />
              )}
            </>
          )}
        </section>
      )}

      {/* Revisores */}
      <section className="card divide-y divide-ink-100">
        <div className="px-5 py-4 sm:px-6">
          <h2 className="font-display text-lg font-semibold text-ink-900">
            Revisores ({revisiones.length})
          </h2>
        </div>

        {revisiones.length === 0 && (
          <p className="px-5 py-6 text-sm text-ink-500 sm:px-6">
            Este capítulo aún no tiene revisor asignado.
          </p>
        )}

        {revisiones.map(({ revisor, revision, actasAnuladas }) => {
          const observaciones = revision
            ? (observacionesPorRevision.get(revision.id) ?? [])
            : [];
          return (
            <article key={revisor.asignacionId} className="space-y-4 px-5 py-5 sm:px-6">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-semibold text-ink-900">
                    {revisor.nombre ?? revisor.email}
                  </p>
                  {revisor.nombre && (
                    <p className="text-sm text-ink-500">{revisor.email}</p>
                  )}
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <ChipEstado estado={revisor.estado} />
                    <span className="text-xs text-ink-600">
                      {revisor.aceptadaAt
                        ? `Invitación aceptada el ${fechaHoraCorta(revisor.aceptadaAt)}`
                        : "Sin aceptación registrada"}
                    </span>
                    {revisor.dictamen && <ChipDictamen dictamen={revisor.dictamen} />}
                    {revisor.nombre && !revisor.tieneFirma && (
                      <ChipNeutro alerta>Sin firma</ChipNeutro>
                    )}
                    {revisor.emitidaAt && (
                      <span className="text-xs text-ink-500">
                        Emitida el {fechaHoraCorta(revisor.emitidaAt)}
                      </span>
                    )}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {revisor.acta && (
                    <Documentos
                      id={revisor.acta.id}
                      folio={revisor.acta.folio}
                      editorial={revisor.acta.editorial}
                      constancia={constancias.has(revisor.acta.id)}
                    />
                  )}
                  {revisor.acta && revisor.estado === "emitida" && !esPrueba &&
                    !constancias.has(revisor.acta.id) && emisionHabilitada() && (
                      <EmitirConstancia
                        actaId={revisor.acta.id}
                        numero={capitulo.numero}
                        nombre={revisor.nombre ?? revisor.email}
                      />
                    )}
                  <AccionesRevisor
                    asignacionId={revisor.asignacionId}
                    revisionId={revisor.estado === "emitida" ? revisor.revisionId : null}
                    quien={revisor.nombre ?? revisor.email}
                  />
                </div>
              </div>

              {revisor.estado === "emitida" && revision && (
                <div className="space-y-4 rounded-md border border-ink-150 bg-ink-50 px-4 py-4">
                  <p className="text-sm font-semibold text-ink-900">
                    {revision.dictamen ? DICTAMEN_OPCION[revision.dictamen] : "—"}
                  </p>
                  {observaciones.length > 0 ? (
                    <ol className="space-y-3">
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
                  ) : (
                    <p className="text-sm text-ink-600">Sin observaciones.</p>
                  )}
                  {revision.comentario_general && (
                    <div>
                      <p className="text-xs uppercase tracking-wider text-ink-500">
                        Comentario general
                      </p>
                      <p className="mt-1 whitespace-pre-wrap text-sm leading-relaxed text-ink-700">
                        {revision.comentario_general}
                      </p>
                    </div>
                  )}
                </div>
              )}

              {actasAnuladas.length > 0 && (
                <p className="text-xs text-ink-500">
                  Actas anuladas:{" "}
                  {actasAnuladas.map((a, i) => (
                    <span key={a.id}>
                      {i > 0 && " · "}
                      {a.storage_path ? (
                        <a
                          href={`${RUTA_LIBRO}/archivo/acta/${a.id}`}
                          target="_blank"
                          rel="noopener"
                          className="underline hover:text-ink-800"
                        >
                          {a.folio}
                        </a>
                      ) : (
                        a.folio
                      )}
                      {a.datos?.editorial && <a className="ml-1 underline" target="_blank" rel="noopener" href={RUTA_LIBRO+"/archivo/acta/"+a.id+"?tipo=editorial"}>Dictamen CC anulado</a>}
                      {a.motivo_anulacion ? ` (${a.motivo_anulacion})` : ""}
                    </span>
                  ))}
                </p>
              )}
            </article>
          );
        })}

        <div className="px-5 py-5 sm:px-6">
          <AgregarRevisor numero={capitulo.numero} />
        </div>
      </section>

      {/* Archivo */}
      <section className="card divide-y divide-ink-100">
        <div className="px-5 py-4 sm:px-6">
          <h2 className="font-display text-lg font-semibold text-ink-900">
            Archivo del capítulo
          </h2>
          <p className="mt-0.5 text-sm text-ink-500">
            Los revisores leen siempre la versión más reciente.
          </p>
        </div>
        {versiones.length === 0 && (
          <p className="px-5 py-6 text-sm text-ink-500 sm:px-6">
            Aún no se ha cargado el PDF de este capítulo.
          </p>
        )}
        {versiones.map((v, i) => (
          <div
            key={v.id}
            className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 sm:px-6"
          >
            <div className="min-w-0">
              <p className="font-medium text-ink-900">
                Versión {v.version}
                {i === 0 && (
                  <span className="ml-2 rounded-full bg-good-soft px-2 py-0.5 text-xs font-semibold text-good">
                    Vigente
                  </span>
                )}
              </p>
              <p className="truncate text-sm text-ink-500">
                {[v.nombre_original, tamanoLegible(v.tamano_bytes), fechaCorta(v.created_at)]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <a
                href={`${RUTA_LIBRO}/archivo/capitulo/${capitulo.id}?v=${v.id}`}
                target="_blank"
                rel="noopener"
                className="btn-secondary"
              >
                <ExternalLink aria-hidden="true" size={16} />
                Abrir
              </a>
              {i === 0 && !menores?.aprobado && <BotonQuitarVersion versionId={v.id} version={v.version} />}
            </div>
          </div>
        ))}
        <div className="px-5 py-5 sm:px-6">
          <SubirVersion
            numero={capitulo.numero}
            titulo={capitulo.titulo}
            hayVersiones={versiones.length > 0}
          />
        </div>
      </section>

      {/* Datos */}
      <section className="card space-y-4 px-5 py-5 sm:px-6">
        <h2 className="font-display text-lg font-semibold text-ink-900">
          Datos del capítulo
        </h2>
        <FormularioCapitulo
          capituloId={capitulo.id}
          numero={capitulo.numero}
          titulo={capitulo.titulo}
          autores={capitulo.autores ?? ""}
        />
        {(sinMovimientos || esPrueba) && (
          <div className="border-t border-ink-100 pt-4">
            <BotonEliminarCapitulo
              capituloId={capitulo.id}
              numero={capitulo.numero}
              conTodo={esPrueba && !sinMovimientos}
            />
          </div>
        )}
      </section>
    </div>
  );
}
