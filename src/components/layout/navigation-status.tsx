"use client";
import { useLinkStatus } from "next/link";

/** Se monta dentro de Link: el indicador corresponde solo al enlace pulsado. */
export function NavigationStatus() {
  const { pending } = useLinkStatus();
  return pending ? (
    <span role="status" className="ml-auto shrink-0">
      <span className="sr-only">Cargando sección…</span>
      <span
        aria-hidden="true"
        className="block h-3 w-3 rounded-full border-2 border-current border-r-transparent motion-safe:animate-spin"
      />
    </span>
  ) : null;
}
