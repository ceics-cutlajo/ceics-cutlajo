"use client";

import { Analytics } from "@vercel/analytics/next";
import { useSelectedLayoutSegment } from "next/navigation";

/** Medir solo las páginas del comité, incluidos sus dos apartados públicos. */
export function AnaliticaComite() {
  const seccion = useSelectedLayoutSegment();
  if (!seccion || !["(app)", "(auth)", "transparencia", "v"].includes(seccion)) {
    return null;
  }
  return <Analytics />;
}
