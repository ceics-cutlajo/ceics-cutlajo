import Image from "next/image";

/** Marco de las pantallas que se abren sin sesión (acceso y verificación). */
export default function PublicoLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-ink-50">
      <div className="mx-auto flex min-h-screen max-w-lg flex-col justify-center px-4 py-10">
        <div className="overflow-hidden rounded-xl bg-white shadow-lg">
          <div className="h-1.5 bg-brand-wine" aria-hidden="true" />
          <div className="flex items-center gap-4 border-b border-ink-150 px-6 py-5 sm:px-8">
            <Image
              src="/udeg-logo-color.png"
              alt="Universidad de Guadalajara"
              width={84}
              height={48}
              priority
              className="h-12 w-auto shrink-0 object-contain"
            />
            <div className="min-w-0 leading-tight">
              <p className="text-[11px] uppercase tracking-[0.14em] text-ink-500">
                Centro Universitario de Tlajomulco · División de Salud
              </p>
              <p className="font-display text-lg font-bold text-navy-700">
                Departamento de Clínicas
              </p>
            </div>
          </div>
          <div className="px-6 py-7 sm:px-8">{children}</div>
        </div>
        <p className="mt-4 text-center text-xs text-ink-400">
          Revisión por pares · Sección privada
        </p>
      </div>
    </div>
  );
}
