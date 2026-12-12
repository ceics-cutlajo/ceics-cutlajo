import Link from "next/link";
import { LogOut } from "lucide-react";
import { Aviso } from "@/components/ui/aviso";
import { salirLibroAction } from "@/lib/libro/acceso-actions";
import { obtenerConfigLibro } from "@/lib/libro/queries";
import { RUTA_LIBRO } from "@/lib/libro/rutas";
import { nombreVisible, obtenerUsuarioLibro } from "@/lib/libro/sesion";
import { NavLibro } from "./nav-libro";

export const dynamic = "force-dynamic";

/** Marco de la zona con sesión: encabezado propio, sin el menú del comité. */
export default async function PrivadoLayout({ children }: { children: React.ReactNode }) {
  const [u, config] = await Promise.all([
    obtenerUsuarioLibro(),
    obtenerConfigLibro(),
  ]);

  return (
    <div className="min-h-screen bg-ink-50">
      <header className="bg-navy-700 text-white">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-x-6 gap-y-2 px-4 pb-2 pt-4 sm:px-6">
          <Link href={RUTA_LIBRO} className="min-w-0">
            <p className="text-[11px] uppercase tracking-[0.16em] text-navy-100">
              Revisión por pares · Departamento de Clínicas
            </p>
            <p className="truncate font-display text-xl font-bold leading-tight">
              {config?.titulo_obra ?? "Revisión por pares"}
            </p>
          </Link>
          <div className="flex items-center gap-3 text-sm">
            <span className="hidden max-w-[16rem] truncate text-navy-100 md:inline">
              {nombreVisible(u)}
            </span>
            <form action={salirLibroAction}>
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-sm text-navy-100 transition-colors hover:bg-side-hover hover:text-white"
              >
                <LogOut aria-hidden="true" size={15} />
                Salir
              </button>
            </form>
          </div>
        </div>
        <NavLibro esCoordinador={u.esCoordinador} />
      </header>
      <div className="h-1 bg-brand-wine" aria-hidden="true" />
      <main className="pagina mx-auto max-w-7xl px-4 py-8 sm:px-6">
        {config ? (
          children
        ) : (
          <div>
            <Aviso tono="aviso" titulo="La sección aún no está habilitada">
              Falta un paso de instalación en la base de datos. En cuanto se
              complete, esta pantalla mostrará tus capítulos.
            </Aviso>
          </div>
        )}
      </main>
    </div>
  );
}
