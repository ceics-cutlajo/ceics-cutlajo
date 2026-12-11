import Link from "next/link";
import { redirect } from "next/navigation";
import { obtenerUsuarioActual, nombreCompletoDe } from "@/lib/auth/usuario-actual";
import { listarProtocolos } from "@/lib/protocolos/queries";
import { ETIQUETAS_ESTADO, type EstadoProtocolo } from "@/types/domain";
import { PageHeader } from "@/components/layout/PageHeader";
import { Aviso } from "@/components/ui/aviso";
import { BorrarBorradorBoton } from "./BorrarBorradorBoton";

/** Estados en los que la pelota está del lado del investigador. */
const ESTADOS_ACCION_REQUERIDA: EstadoProtocolo[] = [
  "observaciones",
  "aprobado_con_observaciones",
];

export default async function DashboardPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const usuario = await obtenerUsuarioActual();
  const { error } = await searchParams;

  // Routing por rol al dashboard correcto
  if (usuario.rolPrincipal === "presidente") redirect("/presidencia");
  if (usuario.rolPrincipal === "comite_vocal" || usuario.rolPrincipal === "comite_secretario")
    redirect("/comite/bandeja");

  const protocolos = await listarProtocolos();
  const borradores = protocolos.filter((p) => p.estado === "borrador");
  // Con observaciones (menores o mayores): requieren que el investigador
  // actúe. Antes los de observaciones menores se contaban como "Aprobados" y
  // su pendiente no se veía en ningún lado.
  const accionRequerida = protocolos.filter((p) =>
    ESTADOS_ACCION_REQUERIDA.includes(p.estado),
  );
  const enEvaluacion = protocolos.filter((p) =>
    [
      "en_evaluacion_ia",
      "en_revision_comite",
      "listo_dictamen",
      "correcciones_menores",
    ].includes(p.estado),
  );
  const aprobados = protocolos.filter((p) => p.estado === "aprobado");

  return (
    <div className="space-y-8">
      <PageHeader
        eyebrow="Bienvenido/a"
        title={nombreCompletoDe(usuario)}
        description="Aquí podrás someter y dar seguimiento a tus protocolos."
        actions={
          <Link
            href="/protocolo/nuevo"
            className="inline-flex items-center rounded-md bg-white px-4 py-2 text-sm font-medium text-brand-red shadow-sm transition hover:bg-white/90"
          >
            + Nuevo protocolo
          </Link>
        }
      />

      {error && (
        <Aviso tono="error" titulo="No se pudo crear el protocolo">
          {error}
        </Aviso>
      )}

      {accionRequerida.length > 0 && (
        <Aviso
          tono="aviso"
          titulo={
            accionRequerida.length === 1
              ? "Tienes un protocolo con observaciones por atender"
              : `Tienes ${accionRequerida.length} protocolos con observaciones por atender`
          }
          acciones={
            accionRequerida.length === 1 ? (
              <Link href={`/protocolo/${accionRequerida[0].id}`} className="btn-primary">
                Atender observaciones
              </Link>
            ) : undefined
          }
        >
          El CEICS emitió un acta con observaciones. Atiéndelas y envía tu
          versión corregida para que continúe la evaluación.
        </Aviso>
      )}

      <section className="cascada grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-4">
        <KpiCard
          label="Borradores"
          valor={borradores.length.toString()}
          hint={borradores.length === 0 ? "Sin borradores" : "Pendientes de enviar"}
        />
        <KpiCard
          label="Requieren tu acción"
          valor={accionRequerida.length.toString()}
          hint={
            accionRequerida.length === 0
              ? "Nada pendiente de tu parte"
              : "Con observaciones por atender"
          }
          destacado={accionRequerida.length > 0}
        />
        <KpiCard
          label="En evaluación"
          valor={enEvaluacion.length.toString()}
          hint={enEvaluacion.length === 0 ? "Ninguno en revisión" : "En manos del comité"}
        />
        <KpiCard
          label="Aprobados"
          valor={aprobados.length.toString()}
          hint={aprobados.length === 0 ? "Aún ninguno" : "Con acta oficial emitida"}
        />
      </section>

      {protocolos.length === 0 ? (
        <section className="card p-8 text-center">
          <h2 className="text-display-2">Comienza por someter tu primer protocolo</h2>
          <p className="mt-2 text-ink-500">
            Asegúrate de tener listos los documentos requeridos por el CEICS.
          </p>
          <Link href="/protocolo/nuevo" className="btn-primary mt-6 inline-flex">
            Nuevo protocolo
          </Link>
        </section>
      ) : (
        <section className="space-y-3">
          <h2 className="text-display-2">Mis protocolos</h2>
          <div className="overflow-hidden rounded-md border border-ink-200 bg-white">
            <table className="w-full text-sm">
              <thead className="bg-ink-50 text-left text-xs uppercase tracking-wide text-ink-500">
                <tr>
                  <th className="px-4 py-3">Clave</th>
                  <th className="px-4 py-3">Título</th>
                  <th className="px-4 py-3">Estado</th>
                  <th className="px-4 py-3">Creado</th>
                  <th className="px-4 py-3"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-ink-100">
                {protocolos.map((p) => (
                  <tr
                    key={p.id}
                    className={
                      ESTADOS_ACCION_REQUERIDA.includes(p.estado)
                        ? "bg-warn-soft/40 transition-colors duration-150 hover:bg-warn-soft/70"
                        : "transition-colors duration-150 hover:bg-ink-50"
                    }
                  >
                    <td className="px-4 py-3 font-mono text-xs text-ink-600">
                      {p.clave ?? "—"}
                    </td>
                    <td className="px-4 py-3 text-ink-900">
                      <span className="line-clamp-2">{p.titulo}</span>
                    </td>
                    <td className="px-4 py-3">
                      <EstadoBadge estado={p.estado} />
                      {ESTADOS_ACCION_REQUERIDA.includes(p.estado) && (
                        <div className="mt-1 text-xs font-semibold text-warn">
                          Acción requerida
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3 text-xs text-ink-500">
                      {new Date(p.created_at).toLocaleDateString("es-MX", {
                        day: "numeric",
                        month: "short",
                        year: "numeric",
                      })}
                    </td>
                    <td className="px-4 py-3 text-right">
                      {p.estado === "borrador" ? (
                        <div className="flex items-center justify-end gap-4">
                          <Link
                            href={`/protocolo/${p.id}/editar`}
                            className="text-xs font-medium text-accent hover:underline"
                          >
                            Continuar →
                          </Link>
                          <BorrarBorradorBoton protocoloId={p.id} titulo={p.titulo} />
                        </div>
                      ) : ESTADOS_ACCION_REQUERIDA.includes(p.estado) ? (
                        // Al expediente: ahí están las observaciones del acta
                        // y el botón para corregir y enviar.
                        <Link
                          href={`/protocolo/${p.id}`}
                          className="text-xs font-semibold text-accent hover:underline"
                        >
                          Atender observaciones →
                        </Link>
                      ) : (
                        <Link
                          href={`/protocolo/${p.id}`}
                          className="text-xs font-medium text-accent hover:underline"
                        >
                          Ver detalle →
                        </Link>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}

function KpiCard({
  label,
  valor,
  hint,
  destacado = false,
}: {
  label: string;
  valor: string;
  hint: string;
  /** Resalta la tarjeta cuando hay algo que el investigador debe hacer. */
  destacado?: boolean;
}) {
  return (
    <div className={`card p-5 ${destacado ? "border-warn/50 bg-warn-soft/40" : ""}`}>
      <div className={`text-eyebrow ${destacado ? "text-warn" : "text-ink-500"}`}>{label}</div>
      <div className="mt-2 font-display text-3xl font-semibold text-ink-900">{valor}</div>
      <div className={`mt-1 text-xs ${destacado ? "text-ink-600" : "text-ink-400"}`}>{hint}</div>
    </div>
  );
}

function EstadoBadge({ estado }: { estado: EstadoProtocolo }) {
  const colorPorEstado: Record<EstadoProtocolo, string> = {
    borrador: "bg-ink-100 text-ink-700",
    en_evaluacion_ia: "bg-warn-soft text-warn",
    en_revision_comite: "bg-warn-soft text-warn",
    listo_dictamen: "bg-warn-soft text-warn",
    aprobado: "bg-good-soft text-good",
    aprobado_con_observaciones: "bg-good-soft text-good",
    correcciones_menores: "bg-info-soft text-info",
    observaciones: "bg-warn-soft text-warn",
    rechazado: "bg-bad-soft text-bad",
    retirado: "bg-ink-100 text-ink-500",
  };
  return (
    <span
      className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${colorPorEstado[estado]}`}
    >
      {ETIQUETAS_ESTADO[estado]}
    </span>
  );
}
