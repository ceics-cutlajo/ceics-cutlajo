import Link from "next/link";
import { PageHeader } from "@/components/layout/PageHeader";
import { obtenerTablero } from "@/lib/libro/queries";
import type { EstadoAsignacion } from "@/lib/libro/reglas";
import { RUTA_LIBRO } from "@/lib/libro/rutas";
import { exigirCoordinador } from "@/lib/libro/sesion";
import { FormularioAsignar } from "./formulario-asignar";

const TONO: Record<EstadoAsignacion, string> = {
  sin_registro: "bg-ink-100 text-ink-600",
  pendiente: "bg-warn-soft text-warn",
  borrador: "bg-info-soft text-info",
  emitida: "bg-good-soft text-good",
};

/** Asignación de capítulos a revisores, y el reparto vigente por revisor. */
export default async function AsignarPage() {
  await exigirCoordinador();
  const { filas } = await obtenerTablero();

  type Reparto = {
    email: string;
    nombre: string | null;
    capitulos: Array<{ id: string; numero: number; estado: EstadoAsignacion }>;
  };
  const porRevisor = new Map<string, Reparto>();
  for (const { capitulo, revisores } of filas) {
    for (const r of revisores) {
      const actual =
        porRevisor.get(r.email) ??
        ({ email: r.email, nombre: r.nombre, capitulos: [] } satisfies Reparto);
      actual.capitulos.push({ id: capitulo.id, numero: capitulo.numero, estado: r.estado });
      porRevisor.set(r.email, actual);
    }
  }
  const reparto = [...porRevisor.values()].sort((a, b) =>
    (a.nombre ?? a.email).localeCompare(b.nombre ?? b.email, "es"),
  );

  return (
    <div className="space-y-6">
      <PageHeader
        variant="navy"
        eyebrow="Coordinación"
        title="Asignar revisores"
        description="Cada revisor ve únicamente los capítulos que se le asignen con su correo institucional. Se puede asignar antes de que se registre."
      />

      <FormularioAsignar numeros={filas.map((f) => f.capitulo.numero)} />

      <section className="card divide-y divide-ink-100">
        <div className="px-5 py-4 sm:px-6">
          <h2 className="font-display text-lg font-semibold text-ink-900">
            Reparto vigente ({reparto.length}{" "}
            {reparto.length === 1 ? "revisor" : "revisores"})
          </h2>
          <p className="mt-0.5 text-sm text-ink-500">
            Para retirar a alguien de un capítulo, abre el capítulo.
          </p>
        </div>
        {reparto.length === 0 && (
          <p className="px-5 py-6 text-sm text-ink-500 sm:px-6">
            Aún no hay asignaciones.
          </p>
        )}
        {reparto.map((r) => (
          <div
            key={r.email}
            className="flex flex-col gap-2 px-5 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6"
          >
            <div className="min-w-0">
              <p className="font-medium text-ink-900">{r.nombre ?? r.email}</p>
              <p className="text-sm text-ink-500">
                {r.nombre ? r.email : "Aún no se registra"}
              </p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {r.capitulos.map((c) => (
                <Link
                  key={c.id}
                  href={`${RUTA_LIBRO}/coordinacion/capitulo/${c.id}`}
                  title={`Capítulo ${c.numero}`}
                  className={`rounded-full px-2.5 py-0.5 text-xs font-semibold hover:underline ${TONO[c.estado]}`}
                >
                  Cap. {c.numero}
                </Link>
              ))}
            </div>
          </div>
        ))}
      </section>
    </div>
  );
}
