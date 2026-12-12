/**
 * Fechas como se muestran en la sección del libro (hora del centro de
 * México). Módulo puro.
 */
const ZONA = "America/Mexico_City";

/** Día calendario en México (AAAA-MM-DD) de un instante. */
export function diaMexico(iso: string | Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: ZONA,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(typeof iso === "string" ? new Date(iso) : iso);
}

/** «11 dic 2026» */
export function fechaCorta(iso: string): string {
  return new Intl.DateTimeFormat("es-MX", {
    timeZone: ZONA,
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(new Date(iso));
}

/** «11 dic 2026, 6:42 p.m.» */
export function fechaHoraCorta(iso: string): string {
  return new Intl.DateTimeFormat("es-MX", {
    timeZone: ZONA,
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(iso));
}

/** «3.4 MB» */
export function tamanoLegible(bytes: number | null | undefined): string {
  if (!bytes || bytes <= 0) return "";
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
