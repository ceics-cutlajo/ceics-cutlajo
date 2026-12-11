import { fechaLargaDesdeIsoOFallback } from "@/lib/actas/formatos";
import { BotonReenviarActa } from "./boton-reenviar-acta";
import { Aviso } from "@/components/ui/aviso";

export type CardActaProps = {
  actaId: string;
  numeroOficio: string;
  resolucion:
    | "aprobado"
    | "aprobado_con_observaciones"
    | "condicionado"
    | "no_aprobado";
  fechaEmisionIso: string;
  vigenciaMeses: number;
  fechaVencimientoIso: string | null;
  hashFolio: string;
  pdfUrl: string | null;
  enviadaAt: string | null;
  /** Muestra el aviso de "correo no enviado" + botón de reenvío
   * (solo para Presidencia/Secretaría). */
  puedeReenviar?: boolean;
  /**
   * El protocolo ya está en una ronda posterior a la de esta acta (el
   * investigador reenvió correcciones): se rotula como dictamen previo para
   * que nadie lo confunda con el resultado de la ronda en curso.
   */
  esDeRondaPrevia?: boolean;
  /** Recién emitida en esta visita: realce momentáneo. */
  destacar?: boolean;
};

const ETIQUETA_RES: Record<CardActaProps["resolucion"], string> = {
  aprobado: "APROBADO",
  aprobado_con_observaciones: "APROBADO CON OBSERVACIONES MENORES",
  condicionado: "CONDICIONADO A MODIFICACIONES MAYORES",
  no_aprobado: "NO APROBADO",
};

const COLOR_RES: Record<CardActaProps["resolucion"], string> = {
  aprobado: "text-good",
  aprobado_con_observaciones: "text-warn",
  condicionado: "text-warn",
  no_aprobado: "text-bad",
};

/** Marco de la tarjeta según el sentido del dictamen (antes siempre verde). */
const MARCO_RES: Record<CardActaProps["resolucion"], string> = {
  aprobado: "border-good/30 bg-good-soft/30",
  aprobado_con_observaciones: "border-warn/30 bg-warn-soft/30",
  condicionado: "border-warn/30 bg-warn-soft/30",
  no_aprobado: "border-bad/30 bg-bad-soft/30",
};

const TITULO_RES: Record<CardActaProps["resolucion"], string> = {
  aprobado: "Acta de aprobación emitida",
  aprobado_con_observaciones: "Acta emitida · aprobado con observaciones",
  condicionado: "Acta emitida · condicionado a modificaciones",
  no_aprobado: "Acta emitida · no aprobado",
};

export function CardActa(props: CardActaProps) {
  const marco = props.esDeRondaPrevia
    ? "border-ink-200 bg-ink-50"
    : MARCO_RES[props.resolucion];
  return (
    <section
      className={`card border p-6 ${marco} ${
        props.destacar ? "animate-resaltar" : ""
      }`}
    >
      <header className="flex items-start justify-between">
        <div>
          <p className="text-eyebrow text-ink-500">
            {props.esDeRondaPrevia
              ? "Dictamen de la ronda anterior"
              : TITULO_RES[props.resolucion]}
          </p>
          <h2 className="mt-1 text-display-2">
            Oficio{" "}
            <span className="font-mono text-base">{props.numeroOficio}</span>
          </h2>
        </div>
        <div className="text-right">
          <p className="text-eyebrow text-ink-500">Resolución</p>
          <p className={`mt-1 text-sm font-semibold ${COLOR_RES[props.resolucion]}`}>
            {ETIQUETA_RES[props.resolucion]}
          </p>
        </div>
      </header>

      <dl className="mt-5 grid grid-cols-2 gap-4 sm:grid-cols-4">
        <div>
          <dt className="text-eyebrow text-ink-500">Fecha de emisión</dt>
          <dd className="mt-1 text-sm">{fechaLargaDesdeIsoOFallback(props.fechaEmisionIso)}</dd>
        </div>
        <div>
          <dt className="text-eyebrow text-ink-500">Vigencia</dt>
          <dd className="mt-1 text-sm">{props.vigenciaMeses} meses</dd>
        </div>
        <div>
          <dt className="text-eyebrow text-ink-500">Vence</dt>
          <dd className="mt-1 text-sm">
            {fechaLargaDesdeIsoOFallback(props.fechaVencimientoIso)}
          </dd>
        </div>
        <div>
          <dt className="text-eyebrow text-ink-500">Folio digital</dt>
          <dd className="mt-1 font-mono text-xs">{props.hashFolio}</dd>
        </div>
      </dl>

      <div className="mt-5 flex flex-wrap gap-3">
        {props.pdfUrl && (
          <a
            href={props.pdfUrl}
            className={
              props.esDeRondaPrevia ? "btn-secondary text-sm" : "btn-primary text-sm"
            }
            target="_blank"
            rel="noopener noreferrer"
          >
            Descargar PDF
          </a>
        )}
      </div>

      {props.enviadaAt && (
        <p className="mt-4 text-xs text-ink-500">
          Acta enviada por correo al investigador el{" "}
          {fechaLargaDesdeIsoOFallback(props.enviadaAt)}.
        </p>
      )}

      {!props.enviadaAt && props.puedeReenviar && (
        <Aviso
          tono="aviso"
          compacto
          className="mt-4"
          titulo="El correo con el acta al investigador no se ha enviado."
          acciones={<BotonReenviarActa actaId={props.actaId} />}
        />
      )}
    </section>
  );
}
