import Link from "next/link";
import { FileText, Upload } from "lucide-react";
import { Aviso } from "@/components/ui/aviso";
import { PageHeader } from "@/components/layout/PageHeader";
import { DICTAMENES, DICTAMEN_CORTO } from "@/lib/libro/constantes";
import { obtenerTablero, type FilaTablero } from "@/lib/libro/queries";
import { RUTA_LIBRO } from "@/lib/libro/rutas";
import { exigirCoordinador } from "@/lib/libro/sesion";
import { ChipDictamen, ChipEstado, ChipNeutro } from "../../_ui/chips";

const FILTROS = [
  { clave: "todos", texto: "Todos" },
  { clave: "pendientes", texto: "Con revisión pendiente" },
  { clave: "completos", texto: "Completos" },
  { clave: "sin-revisores", texto: "Sin revisor" },
  { clave: "sin-archivo", texto: "Sin archivo" },
] as const;
type Filtro = (typeof FILTROS)[number]["clave"];

function cumple(fila: FilaTablero, filtro: Filtro): boolean {
  const completo =
    fila.revisores.length > 0 && fila.revisores.every((r) => r.estado === "emitida");
  switch (filtro) {
    case "pendientes":
      return fila.revisores.some((r) => r.estado !== "emitida");
    case "completos":
      return completo;
    case "sin-revisores":
      return fila.revisores.length === 0;
    case "sin-archivo":
      return !fila.capitulo.version;
    default:
      return true;
  }
}

function Indicador({
  titulo,
  valor,
  detalle,
  avance,
}: {
  titulo: string;
  valor: React.ReactNode;
  detalle?: React.ReactNode;
  /** 0–1: dibuja una barra de avance. */
  avance?: number;
}) {
  return (
    <div className="card px-5 py-4">
      <p className="text-xs uppercase tracking-wider text-ink-500">{titulo}</p>
      <p className="mt-1 font-display text-3xl font-bold leading-none text-ink-900">
        {valor}
      </p>
      {avance !== undefined && (
        <div className="barra mt-3" aria-hidden="true">
          <div
            className="bg-good"
            style={{ width: `${Math.round(Math.min(1, Math.max(0, avance)) * 100)}%` }}
          />
        </div>
      )}
      {detalle && <p className="mt-2 text-sm text-ink-500">{detalle}</p>}
    </div>
  );
}

/** Tablero de la coordinación: capítulos × revisores. */
export default async function TableroPage({
  searchParams,
}: {
  searchParams: Promise<{ ver?: string }>;
}) {
  await exigirCoordinador();
  const [{ filas, resumen }, sp] = await Promise.all([obtenerTablero(), searchParams]);
  const filtro: Filtro =
    FILTROS.find((f) => f.clave === sp.ver)?.clave ?? "todos";
  const visibles = filas.filter((f) => cumple(f, filtro));
  const porAtender = resumen.pendientes + resumen.enBorrador + resumen.sinRegistro;

  return (
    <div className="space-y-6">
      <PageHeader
        variant="navy"
        eyebrow="Coordinación"
        title="Tablero de revisión por pares"
        description="Avance por capítulo y por revisor. Cada revisión emitida tiene su acta firmada."
        actions={
          <Link
            href={`${RUTA_LIBRO}/coordinacion/cargar`}
            className="btn bg-white text-navy-700 hover:bg-navy-50"
          >
            <Upload aria-hidden="true" size={16} />
            Cargar capítulos
          </Link>
        }
      />

      {resumen.capitulos === 0 ? (
        <div className="card px-6 py-12 text-center">
          <FileText aria-hidden="true" size={32} className="mx-auto text-ink-300" />
          <p className="mt-3 font-medium text-ink-800">Aún no hay capítulos</p>
          <p className="mx-auto mt-1 max-w-md text-sm text-ink-500">
            Empieza por cargar los PDF de los capítulos; después asigna a los
            revisores con su correo institucional.
          </p>
          <Link href={`${RUTA_LIBRO}/coordinacion/cargar`} className="btn-primary mt-5">
            Cargar capítulos
          </Link>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <Indicador
              titulo="Revisiones emitidas"
              valor={
                <>
                  {resumen.emitidas}
                  <span className="text-lg font-semibold text-ink-400">
                    {" "}
                    de {resumen.asignaciones}
                  </span>
                </>
              }
              avance={
                resumen.asignaciones > 0 ? resumen.emitidas / resumen.asignaciones : 0
              }
            />
            <Indicador
              titulo="Capítulos completos"
              valor={
                <>
                  {resumen.capitulosCompletos}
                  <span className="text-lg font-semibold text-ink-400">
                    {" "}
                    de {resumen.capitulos}
                  </span>
                </>
              }
              avance={resumen.capitulosCompletos / resumen.capitulos}
              detalle="Con todas sus revisiones emitidas"
            />
            <Indicador
              titulo="Revisiones por recibir"
              valor={porAtender}
              detalle={`${resumen.enBorrador} en borrador · ${resumen.pendientes} sin empezar · ${resumen.sinRegistro} sin registrarse`}
            />
            <Indicador
              titulo="Dictámenes"
              valor={resumen.emitidas}
              detalle={DICTAMENES.map(
                (d) => `${DICTAMEN_CORTO[d]}: ${resumen.porDictamen[d]}`,
              ).join(" · ")}
            />
          </div>

          {(resumen.sinArchivo > 0 || resumen.sinRevisores > 0) && (
            <div>
              <Aviso tono="aviso" compacto>
                {[
                  resumen.sinArchivo > 0 &&
                    `${resumen.sinArchivo} ${
                      resumen.sinArchivo === 1 ? "capítulo no tiene" : "capítulos no tienen"
                    } archivo`,
                  resumen.sinRevisores > 0 &&
                    `${resumen.sinRevisores} ${
                      resumen.sinRevisores === 1 ? "capítulo no tiene" : "capítulos no tienen"
                    } revisor asignado`,
                ]
                  .filter(Boolean)
                  .join(" · ")}
                .
              </Aviso>
            </div>
          )}

          <div className="space-y-3">
            <nav aria-label="Filtrar capítulos" className="flex flex-wrap gap-2">
              {FILTROS.map((f) => (
                <Link
                  key={f.clave}
                  href={
                    f.clave === "todos"
                      ? `${RUTA_LIBRO}/coordinacion`
                      : `${RUTA_LIBRO}/coordinacion?ver=${f.clave}`
                  }
                  aria-current={filtro === f.clave ? "true" : undefined}
                  className={`rounded-full px-3 py-1 text-sm transition-colors ${
                    filtro === f.clave
                      ? "bg-navy-700 font-semibold text-white"
                      : "bg-white text-ink-600 ring-1 ring-ink-200 hover:text-ink-900"
                  }`}
                >
                  {f.texto}
                </Link>
              ))}
            </nav>

            <div className="card overflow-x-auto">
              <table className="w-full min-w-[44rem] text-left text-sm">
                <thead className="border-b border-ink-150 bg-ink-50 text-xs uppercase tracking-wider text-ink-500">
                  <tr>
                    <th scope="col" className="w-16 px-4 py-3 font-semibold">
                      Cap.
                    </th>
                    <th scope="col" className="w-[38%] px-4 py-3 font-semibold">
                      Capítulo
                    </th>
                    <th scope="col" className="px-4 py-3 font-semibold">
                      Revisores
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-ink-100">
                  {visibles.length === 0 && (
                    <tr>
                      <td colSpan={3} className="px-4 py-8 text-center text-ink-500">
                        Ningún capítulo en este filtro.
                      </td>
                    </tr>
                  )}
                  {visibles.map(({ capitulo, revisores }) => (
                    <tr key={capitulo.id} className="align-top">
                      <td className="px-4 py-3 font-display text-lg font-bold text-ink-700">
                        {capitulo.numero}
                      </td>
                      <td className="px-4 py-3">
                        <Link
                          href={`${RUTA_LIBRO}/coordinacion/capitulo/${capitulo.id}`}
                          className="font-medium text-ink-900 hover:text-[var(--accent)] hover:underline"
                        >
                          {capitulo.titulo || "Sin título"}
                        </Link>
                        <div className="mt-1.5 flex flex-wrap gap-1.5">
                          {capitulo.version ? (
                            <ChipNeutro>Versión {capitulo.version.version}</ChipNeutro>
                          ) : (
                            <ChipNeutro alerta>Sin archivo</ChipNeutro>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        {revisores.length === 0 ? (
                          <span className="text-ink-400">Sin revisor asignado</span>
                        ) : (
                          <ul className="space-y-2">
                            {revisores.map((r) => (
                              <li
                                key={r.asignacionId}
                                className="flex flex-wrap items-center gap-x-2 gap-y-1"
                              >
                                <span className="min-w-0 truncate text-ink-800" title={r.email}>
                                  {r.nombre ?? r.email}
                                </span>
                                <ChipEstado estado={r.estado} />
                                {r.dictamen && <ChipDictamen dictamen={r.dictamen} />}
                                {r.acta && (
                                  <a
                                    href={`${RUTA_LIBRO}/archivo/acta/${r.acta.id}`}
                                    target="_blank"
                                    rel="noopener"
                                    className="inline-flex items-center gap-1 text-xs font-medium text-[var(--accent)] hover:underline"
                                  >
                                    <FileText aria-hidden="true" size={13} />
                                    Acta {r.acta.folio}
                                  </a>
                                )}
                              </li>
                            ))}
                          </ul>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
