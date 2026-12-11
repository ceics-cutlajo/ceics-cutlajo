import { AlertTriangle, CheckCircle2, Info, XCircle } from "lucide-react";

/**
 * Constancia / aviso fijo en pantalla (no desaparece solo).
 *
 * Unifica el recuadro de alerta que antes se copiaba a mano en cada página.
 * Es presentacional puro: sirve igual en componentes de servidor y de cliente.
 * Para avisos momentáneos (flotantes) usar `useToast()` de `./toast`.
 */
export type TonoAviso = "exito" | "aviso" | "error" | "info";

const ESTILO: Record<
  TonoAviso,
  { caja: string; icono: string; Icono: React.ElementType }
> = {
  exito: {
    caja: "border-good/30 bg-good-soft",
    icono: "text-good",
    Icono: CheckCircle2,
  },
  aviso: {
    caja: "border-warn/30 bg-warn-soft",
    icono: "text-warn",
    Icono: AlertTriangle,
  },
  error: {
    caja: "border-bad/30 bg-bad-soft",
    icono: "text-bad",
    Icono: XCircle,
  },
  info: {
    caja: "border-info/30 bg-info-soft",
    icono: "text-info",
    Icono: Info,
  },
};

export function Aviso({
  tono = "info",
  titulo,
  children,
  acciones,
  className = "",
  compacto = false,
}: {
  tono?: TonoAviso;
  titulo?: React.ReactNode;
  children?: React.ReactNode;
  /** Botones o enlaces relacionados con el aviso (p. ej. "Emitir dictamen"). */
  acciones?: React.ReactNode;
  className?: string;
  /** Versión reducida para pies de tarjeta y formularios. */
  compacto?: boolean;
}) {
  const e = ESTILO[tono];
  const Icono = e.Icono;
  return (
    <div
      role={tono === "error" ? "alert" : "status"}
      className={`flex gap-3 rounded-md border ${e.caja} ${
        compacto ? "px-3 py-2 text-xs" : "px-4 py-3 text-sm"
      } text-ink-800 ${className}`}
    >
      <Icono
        aria-hidden="true"
        size={compacto ? 16 : 18}
        className={`mt-0.5 shrink-0 ${e.icono}`}
      />
      <div className="min-w-0 flex-1">
        {titulo && <p className="font-semibold text-ink-900">{titulo}</p>}
        {children && (
          <div className={`leading-relaxed ${titulo ? "mt-0.5" : ""}`}>
            {children}
          </div>
        )}
        {acciones && (
          <div className="mt-3 flex flex-wrap items-center gap-2">{acciones}</div>
        )}
      </div>
    </div>
  );
}
