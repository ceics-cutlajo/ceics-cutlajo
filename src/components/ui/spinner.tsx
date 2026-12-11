/**
 * Indicador de "procesando" para colocar dentro de un botón o junto a un
 * texto. Hereda el color del texto (currentColor). Decorativo: el estado se
 * comunica con el texto que lo acompaña ("Enviando…").
 */
export function Spinner({ className = "h-4 w-4" }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={`inline-block shrink-0 animate-spin rounded-full border-2 border-current border-r-transparent ${className}`}
    />
  );
}
