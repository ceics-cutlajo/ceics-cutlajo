import {
  DICTAMEN_CORTO,
  type Dictamen,
} from "@/lib/libro/constantes";
import {
  ESTADO_ASIGNACION_ETIQUETA,
  type EstadoAsignacion,
} from "@/lib/libro/reglas";

const BASE =
  "inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold";

const TONO_ESTADO: Record<EstadoAsignacion, string> = {
  sin_registro: "bg-ink-100 text-ink-600",
  pendiente: "bg-warn-soft text-warn",
  borrador: "bg-info-soft text-info",
  emitida: "bg-good-soft text-good",
};

/** En qué va un revisor con un capítulo. */
export function ChipEstado({ estado }: { estado: EstadoAsignacion }) {
  return (
    <span className={`${BASE} ${TONO_ESTADO[estado]}`}>
      {ESTADO_ASIGNACION_ETIQUETA[estado]}
    </span>
  );
}

const TONO_DICTAMEN: Record<Dictamen, string> = {
  no_publicable: "border border-bad/40 bg-bad-soft text-bad",
  aprobado: "border border-good/30 bg-white text-good",
  aprobado_obs_menores: "border border-warn/40 bg-white text-warn",
  aprobado_obs_mayores: "border border-bad/30 bg-white text-bad",
};

/** Resultado de una revisión emitida. */
export function ChipDictamen({ dictamen }: { dictamen: Dictamen }) {
  return (
    <span className={`${BASE} ${TONO_DICTAMEN[dictamen]}`}>
      {DICTAMEN_CORTO[dictamen]}
    </span>
  );
}

/** Etiqueta neutra (versión de archivo, «sin archivo»…). */
export function ChipNeutro({
  children,
  alerta = false,
}: {
  children: React.ReactNode;
  alerta?: boolean;
}) {
  return (
    <span
      className={`${BASE} ${alerta ? "bg-bad-soft text-bad" : "bg-ink-100 text-ink-600"}`}
    >
      {children}
    </span>
  );
}
