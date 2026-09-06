/** Esqueleto sin consultas ni efectos; puede precargarse con el layout. */
export function PageLoading({
  title = "Cargando sección",
}: {
  title?: string;
}) {
  return (
    <div role="status" aria-live="polite" className="space-y-6">
      <span className="sr-only">{title}…</span>
      <div aria-hidden="true" className="space-y-6 motion-safe:animate-pulse">
        <div className="h-24 rounded-md bg-navy-700/10" />
        <div className="grid grid-cols-3 gap-4">
          {[0, 1, 2].map((n) => (
            <div
              key={n}
              className="h-20 rounded-md border border-ink-150 bg-white"
            />
          ))}
        </div>
        <div className="card divide-y divide-ink-100 p-6">
          {[0, 1, 2, 3].map((n) => (
            <div key={n} className="py-4">
              <div className="h-4 w-3/4 rounded bg-ink-100" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
