/** Silueta del tablero público mientras llegan los datos de la votación. */
export default function Loading() {
  return (
    <main
      role="status"
      aria-live="polite"
      className="mx-auto max-w-3xl px-4 py-10 sm:py-14"
    >
      <span className="sr-only">Cargando la votación…</span>
      <div aria-hidden="true" className="space-y-4 motion-safe:animate-pulse">
        <div className="h-3 w-40 rounded bg-ink-100" />
        <div className="h-8 w-2/3 rounded bg-ink-100" />
        <div className="h-4 w-full rounded bg-ink-100" />
        <div className="mb-8 h-4 w-5/6 rounded bg-ink-100" />
        {[0, 1].map((n) => (
          <div key={n} className="card space-y-3 p-6">
            <div className="h-3 w-24 rounded bg-ink-100" />
            <div className="h-4 w-3/4 rounded bg-ink-100" />
            <div className="h-1.5 w-full rounded-full bg-ink-100" />
            <div className="h-16 rounded bg-ink-50" />
          </div>
        ))}
      </div>
    </main>
  );
}
