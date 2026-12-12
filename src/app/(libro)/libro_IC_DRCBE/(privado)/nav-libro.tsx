"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { RUTA_LIBRO } from "@/lib/libro/rutas";

type Enlace = { href: string; texto: string; exacto?: boolean };

const REVISOR: Enlace[] = [
  { href: `${RUTA_LIBRO}/bienvenida`, texto: "Guía de revisión" },
  { href: RUTA_LIBRO, texto: "Mis capítulos", exacto: true },
  { href: `${RUTA_LIBRO}/mis-datos`, texto: "Mis datos y firma" },
];

const COORDINACION: Enlace[] = [
  { href: `${RUTA_LIBRO}/coordinacion`, texto: "Tablero", exacto: true },
  { href: `${RUTA_LIBRO}/coordinacion/cargar`, texto: "Cargar capítulos" },
  { href: `${RUTA_LIBRO}/coordinacion/asignar`, texto: "Asignar revisores" },
  { href: `${RUTA_LIBRO}/coordinacion/equipo`, texto: "Equipo y ajustes" },
];

export function NavLibro({ esCoordinador }: { esCoordinador: boolean }) {
  const pathname = usePathname();
  const activo = (e: Enlace) =>
    e.exacto
      ? pathname === e.href ||
        // El expediente de un capítulo pertenece al tablero.
        (e.href.endsWith("/coordinacion") &&
          pathname.startsWith(`${e.href}/capitulo/`)) ||
        (e.href === RUTA_LIBRO &&
          pathname.startsWith(`${RUTA_LIBRO}/capitulo/`))
      : pathname.startsWith(e.href);

  const pintar = (e: Enlace) => (
    <Link
      key={e.href}
      href={e.href}
      target={
        e.href.endsWith("/bienvenida") &&
        pathname.startsWith(RUTA_LIBRO + "/capitulo/")
          ? "_blank"
          : undefined
      }
      aria-current={activo(e) ? "page" : undefined}
      className={`whitespace-nowrap border-b-2 px-3 py-2 text-sm transition-colors ${
        activo(e)
          ? "border-white font-semibold text-white"
          : "border-transparent text-navy-100 hover:text-white"
      }`}
    >
      {e.texto}
    </Link>
  );

  return (
    <nav
      aria-label="Secciones"
      className="mx-auto flex max-w-7xl items-center gap-1 overflow-x-auto px-1 sm:px-3"
    >
      {esCoordinador && (
        <>
          {COORDINACION.map(pintar)}
          <span
            aria-hidden="true"
            className="mx-2 h-4 w-px shrink-0 bg-white/25"
          />
        </>
      )}
      {REVISOR.map(pintar)}
    </nav>
  );
}
