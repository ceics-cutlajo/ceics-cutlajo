/** Hora del voto en Jalisco, idéntica durante SSR y en el navegador. */
const formatoFechaVoto = new Intl.DateTimeFormat("es-MX", {
  dateStyle: "long",
  timeStyle: "short",
  timeZone: "America/Mexico_City",
});

export function formatearFechaVoto(iso: string): string {
  return formatoFechaVoto.format(new Date(iso));
}
