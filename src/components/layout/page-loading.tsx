/**
 * Esqueletos de carga. Sin consultas ni efectos: pueden precargarse con el
 * layout. Cada variante imita la silueta de la pantalla que sustituye, para
 * que el contenido no "brinque" al llegar.
 *
 * La clase `esqueleto` retrasa un instante su aparición (ver globals.css):
 * si la página responde rápido, nunca llega a verse.
 */
type Variante = "tablero" | "lista" | "expediente" | "formulario" | "tarjetas";

function Banda() {
  return <div className="h-28 rounded-md bg-navy-700/10" />;
}

function Renglones({ n = 4 }: { n?: number }) {
  return (
    <div className="card divide-y divide-ink-100 px-6">
      {Array.from({ length: n }, (_, i) => (
        <div key={i} className="flex items-center justify-between gap-6 py-4">
          <div className="h-4 w-2/3 rounded bg-ink-100" />
          <div className="h-6 w-24 rounded-full bg-ink-100" />
        </div>
      ))}
    </div>
  );
}

function Bloque({ alto = "h-40" }: { alto?: string }) {
  return (
    <div className="card space-y-3 p-6">
      <div className="h-5 w-1/3 rounded bg-ink-100" />
      <div className={`${alto} rounded bg-ink-50`} />
    </div>
  );
}

export function PageLoading({
  title = "Cargando sección",
  variante = "tablero",
}: {
  title?: string;
  variante?: Variante;
}) {
  return (
    <div role="status" aria-live="polite" className="esqueleto space-y-6">
      <span className="sr-only">{title}…</span>
      <div aria-hidden="true" className="space-y-6 motion-safe:animate-pulse">
        {variante === "tablero" && (
          <>
            <Banda />
            <div className="grid grid-cols-3 gap-4">
              {[0, 1, 2].map((n) => (
                <div key={n} className="h-20 rounded-md border border-ink-150 bg-white" />
              ))}
            </div>
            <Renglones />
          </>
        )}
        {variante === "lista" && (
          <>
            <Banda />
            <Renglones n={3} />
            <Renglones n={3} />
          </>
        )}
        {variante === "expediente" && (
          <>
            <div className="h-4 w-48 rounded bg-ink-100" />
            {/* Línea de tiempo + ficha */}
            <div className="card overflow-hidden">
              <div className="flex items-center justify-between gap-4 border-b border-ink-150 bg-ink-50 px-6 py-7">
                {Array.from({ length: 7 }, (_, i) => (
                  <div key={i} className="h-8 w-8 shrink-0 rounded-full bg-ink-150" />
                ))}
              </div>
              <div className="space-y-3 p-6">
                <div className="h-5 w-1/2 rounded bg-ink-100" />
                <div className="h-4 w-3/4 rounded bg-ink-100" />
                <div className="h-4 w-2/3 rounded bg-ink-100" />
              </div>
            </div>
            <Bloque alto="h-24" />
            <Bloque />
          </>
        )}
        {variante === "formulario" && (
          <>
            <Banda />
            <Bloque alto="h-28" />
            <div className="card space-y-4 p-6">
              <div className="h-5 w-1/4 rounded bg-ink-100" />
              <div className="grid grid-cols-2 gap-4">
                <div className="h-10 rounded bg-ink-50" />
                <div className="h-10 rounded bg-ink-50" />
              </div>
              <div className="h-32 rounded bg-ink-50" />
              <div className="h-10 w-40 rounded bg-ink-100" />
            </div>
          </>
        )}
        {variante === "tarjetas" && (
          <>
            <Banda />
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {Array.from({ length: 6 }, (_, i) => (
                <div key={i} className="card space-y-3 p-5">
                  <div className="h-12 w-12 rounded-full bg-ink-100" />
                  <div className="h-4 w-2/3 rounded bg-ink-100" />
                  <div className="h-3 w-1/2 rounded bg-ink-100" />
                </div>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
