"use client";

/**
 * Parte interactiva del expediente para el comité: dispara el análisis de IA
 * de la ronda (si falta), lo muestra y aloja el formulario de voto. Los datos,
 * el equipo y los documentos se dibujan en el servidor (`expediente.tsx`).
 */
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  Check,
  ChevronDown,
  CircleSlash,
  X,
  type LucideIcon,
} from "lucide-react";
import { ETIQUETAS_CATEGORIA, CATEGORIAS, type Categoria } from "@/lib/checklist";
import type { PreDictamen, BloqueEvaluado, ItemEvaluado } from "@/lib/ia/schema-pre-dictamen";
import type { EvaluacionConBloques } from "@/lib/evaluaciones/queries";
import { FormularioVoto } from "./formulario-voto";
import type { VerificacionRonda } from "./verificacion";

type PreInforme = {
  id: string;
  version: number;
  generado_at: string;
  modelo_usado: string | null;
  resumen_ejecutivo: string;
  cumple_global: boolean;
  total_items_evaluados: number;
  items_cumple: number;
  items_no_cumple: number;
  items_parcial: number;
  items_no_aplica: number;
  observaciones_criticas: string[];
  sugerencias: string[];
  duracion_segundos: number | null;
  contenido: PreDictamen;
};

type Props = {
  protocoloId: string;
  /** Estado del protocolo: decide si se dispara el análisis y si se vota. */
  estadoProtocolo: string;
  recomendacionComite: string | null;
  conflictoInteres: boolean;
  esPresidente: boolean;
  /** Quien mira puede emitir el dictamen cuando la votación cierre. */
  puedeEmitirDictamen: boolean;
  /** Ronda en curso; el pre-dictamen que se muestra corresponde a ella. */
  rondaActual: number;
  evaluacionPrevia: EvaluacionConBloques | null;
  progresoVotacion: { emitidos: number; decisivos: number; total: number };
  /** Observaciones del acta anterior por verificar (null si no aplica). */
  verificacion: VerificacionRonda | null;
  /** Pre-dictamen de la ronda en curso (el único válido para votar). */
  preInforme: PreInforme | null;
  /**
   * Pre-dictamen de una ronda anterior, solo como referencia, cuando la ronda
   * en curso no tiene uno propio ni lo va a generar (p. ej. correcciones
   * menores ratificadas por Presidencia).
   */
  preInformeReferencia?: PreInforme | null;
};

export function Revisar(props: Props) {
  const router = useRouter();
  const preMostrado = props.preInforme ?? props.preInformeReferencia ?? null;
  const [generando, setGenerando] = useState(false);
  const [errorGen, setErrorGen] = useState<string | null>(null);
  const dispatchedRef = useRef(false);

  // Si no hay pre_informe y el protocolo está en estado válido → disparar generación
  useEffect(() => {
    if (props.preInforme) return;
    if (
      !["en_evaluacion_ia", "en_revision_comite", "listo_dictamen"].includes(
        props.estadoProtocolo,
      )
    )
      return;
    if (dispatchedRef.current) return;
    dispatchedRef.current = true;
    setGenerando(true);

    fetch("/api/ia/pre-dictamen", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ protocoloId: props.protocoloId }),
    })
      .then(async (r) => {
        // Vercel devuelve 504 con HTML cuando la función excede maxDuration —
        // no es JSON parseable, así que damos un mensaje específico.
        if (r.status === 504) {
          setErrorGen(
            "El análisis tardó más de lo permitido y se interrumpió. Reintentar suele funcionar; si vuelve a fallar, avisa a Presidencia para revisar el protocolo.",
          );
          setGenerando(false);
          return;
        }
        const data = await r.json().catch(() => ({}));
        if (!r.ok && !data.skipped) {
          setErrorGen(
            data.message ?? `Error ${r.status}: ${r.statusText || "respuesta no parseable"}`,
          );
        }
        setGenerando(false);
        router.refresh();
      })
      .catch((e) => {
        dispatchedRef.current = false;
        setGenerando(false);
        setErrorGen(e?.message ?? "Error de red");
      });
  }, [props.preInforme, props.estadoProtocolo, props.protocoloId, router]);

  return (
    <>
      {/* Pre-dictamen IA */}
      <section className="card p-6">
        <div className="flex items-center justify-between">
          <h2 className="text-display-2">
            Pre-dictamen IA
            {preMostrado && (
              <span className="ml-2 text-xs font-normal text-ink-500">
                ronda {preMostrado.version} · {preMostrado.modelo_usado ?? "—"}
              </span>
            )}
          </h2>
          {preMostrado && (
            <span
              className={`inline-flex items-center rounded-full px-3 py-1 text-xs font-medium ${
                preMostrado.cumple_global
                  ? "bg-good-soft text-good"
                  : "bg-warn-soft text-warn"
              }`}
            >
              {preMostrado.cumple_global ? "Cumple global" : "Requiere atención"}
            </span>
          )}
        </div>

        {!props.preInforme && props.preInformeReferencia && (
          <p className="mt-3 text-xs text-ink-500">
            Este análisis corresponde a la ronda{" "}
            {props.preInformeReferencia.version}. La ronda en curso (
            {props.rondaActual}) no tiene pre-dictamen propio.
          </p>
        )}

        {!props.preInforme && generando && (
          <div
            role="status"
            className="mt-6 flex animate-fade-in flex-col items-center gap-3 py-12 text-center"
          >
            <div className="h-12 w-12 rounded-full border-4 border-ink-200 border-t-accent motion-safe:animate-spin" />
            <p className="text-sm text-ink-700">
              Claude está evaluando el protocolo contra los 100 ítems del checklist normativo…
            </p>
            <p className="text-xs text-ink-500">
              Puede tardar de 1 a 5 minutos. Puedes dejar esta página abierta: se
              actualiza sola cuando termine y entonces se abre la votación.
            </p>
          </div>
        )}

        {!props.preInforme && !generando && errorGen && (
          <div className="mt-6 rounded-md border border-bad/30 bg-bad-soft px-4 py-3 text-sm text-bad">
            <strong>Error al generar el pre-dictamen:</strong> {errorGen}
            <button
              onClick={() => {
                dispatchedRef.current = false;
                setErrorGen(null);
                router.refresh();
              }}
              className="ml-2 underline"
            >
              Reintentar
            </button>
          </div>
        )}

        {preMostrado && (
          // La llave hace que el análisis recién generado entre con suavidad.
          <div key={preMostrado.id} className="animate-fade-in">
            <PreDictamenContenido pre={preMostrado} />
          </div>
        )}
      </section>

      <FormularioVoto
        protocoloId={props.protocoloId}
        estadoProtocolo={props.estadoProtocolo}
        recomendacionComite={props.recomendacionComite}
        puedeEmitirDictamen={props.puedeEmitirDictamen}
        preDictamen={props.preInforme?.contenido ?? null}
        conflictoInteres={props.conflictoInteres}
        esPresidente={props.esPresidente}
        evaluacionPrevia={props.evaluacionPrevia}
        progresoVotacion={props.progresoVotacion}
        verificacion={props.verificacion}
      />
    </>
  );
}

function PreDictamenContenido({ pre }: { pre: PreInforme }) {
  return (
    <>
      <p className="mt-4 text-sm leading-relaxed text-ink-800">
        {pre.resumen_ejecutivo}
      </p>

      <dl className="mt-6 grid grid-cols-2 gap-3 md:grid-cols-5">
        <Kpi label="Bloques totales" valor={pre.total_items_evaluados} tono="ink" />
        <Kpi label="Cumple" valor={pre.items_cumple} tono="good" />
        <Kpi label="Parcial" valor={pre.items_parcial} tono="warn" />
        <Kpi label="No cumple" valor={pre.items_no_cumple} tono="bad" />
        <Kpi label="No aplica" valor={pre.items_no_aplica} tono="ink" />
      </dl>
      <BarraCumplimiento pre={pre} />

      {pre.observaciones_criticas.length > 0 && (
        <div className="mt-6 rounded-md border border-bad/30 bg-bad-soft px-4 py-3">
          <div className="mb-2 text-eyebrow text-bad">Observaciones críticas</div>
          <ul className="list-disc space-y-1 pl-5 text-sm text-bad">
            {pre.observaciones_criticas.map((o, i) => (
              <li key={i}>{o}</li>
            ))}
          </ul>
        </div>
      )}

      {pre.sugerencias.length > 0 && (
        <div className="mt-4 rounded-md border border-info/30 bg-info-soft px-4 py-3">
          <div className="mb-2 text-eyebrow text-info">Sugerencias</div>
          <ul className="list-disc space-y-1 pl-5 text-sm text-info">
            {pre.sugerencias.map((s, i) => (
              <li key={i}>{s}</li>
            ))}
          </ul>
        </div>
      )}

      <h3 className="mt-8 text-display-3">Evaluación por bloque</h3>
      <div className="mt-3 space-y-2">
        {CATEGORIAS.map((cat) => {
          const bloque = pre.contenido.bloques[cat];
          if (!bloque) return null;
          return <BloqueCard key={cat} categoria={cat} bloque={bloque} />;
        })}
      </div>
    </>
  );
}

function BloqueCard({
  categoria,
  bloque,
}: {
  categoria: Categoria;
  bloque: BloqueEvaluado;
}) {
  const tono = colorPorResultado(bloque.resultado);
  const Icono = iconoPorResultado(bloque.resultado);
  return (
    <details className={`group rounded-md border ${tono.borde} ${tono.fondo}`}>
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 text-sm hover:bg-white/60 [&::-webkit-details-marker]:hidden">
        <span className="flex items-center gap-2">
          <Icono aria-hidden size={16} className={`shrink-0 ${tono.texto}`} />
          <strong>{ETIQUETAS_CATEGORIA[categoria]}</strong>
          <span className={`text-xs ${tono.texto}`}>
            · {ETIQUETA_RESULTADO[bloque.resultado] ?? bloque.resultado}
          </span>
        </span>
        <span className="flex items-center gap-3">
          {bloque.items_evaluados && bloque.items_evaluados.length > 0 && (
            <span className="text-xs text-ink-500">
              {bloque.items_evaluados.length} ítem
              {bloque.items_evaluados.length === 1 ? "" : "s"} detallado
              {bloque.items_evaluados.length === 1 ? "" : "s"}
            </span>
          )}
          <ChevronDown
            aria-hidden
            size={16}
            className="shrink-0 text-ink-400 transition-transform duration-200 ease-suave group-open:rotate-180"
          />
        </span>
      </summary>
      <div className="border-t border-ink-150 bg-white px-4 py-3 text-sm">
        <p className="mb-3 leading-relaxed text-ink-800">{bloque.justificacion}</p>
        {bloque.items_evaluados && bloque.items_evaluados.length > 0 ? (
          <ul className="space-y-2">
            {bloque.items_evaluados.map((item) => (
              <ItemRow key={item.id} item={item} />
            ))}
          </ul>
        ) : (
          <p className="text-xs italic text-ink-500">
            Este bloque no incluye detalle por ítem.
          </p>
        )}
      </div>
    </details>
  );
}

function ItemRow({ item }: { item: ItemEvaluado }) {
  const tono = colorPorResultado(item.resultado);
  const Icono = iconoPorResultado(item.resultado);
  return (
    <li className="flex gap-2 text-xs">
      <Icono aria-hidden size={13} className={`mt-0.5 shrink-0 ${tono.texto}`} />
      <div className="flex-1">
        <span className="font-mono text-ink-500">{item.id}</span>{" "}
        <span className="text-ink-800">{item.observacion}</span>
        {item.fuente_protocolo && (
          <div className="mt-0.5 text-ink-500 italic">↳ {item.fuente_protocolo}</div>
        )}
      </div>
    </li>
  );
}

function Kpi({
  label,
  valor,
  tono,
}: {
  label: string;
  valor: number;
  tono: "good" | "warn" | "bad" | "ink";
}) {
  const colores = {
    good: "text-good",
    warn: "text-warn",
    bad: "text-bad",
    ink: "text-ink-700",
  };
  return (
    <div className="rounded-md border border-ink-150 bg-white px-3 py-2 text-center">
      <div className={`text-lg font-semibold ${colores[tono]}`}>{valor}</div>
      <div className="text-xs text-ink-500">{label}</div>
    </div>
  );
}

function colorPorResultado(r: string): {
  borde: string;
  fondo: string;
  texto: string;
} {
  switch (r) {
    case "cumple":
      return { borde: "border-good/30", fondo: "bg-good-soft/30", texto: "text-good" };
    case "parcial":
      return { borde: "border-warn/30", fondo: "bg-warn-soft/30", texto: "text-warn" };
    case "no_cumple":
      return { borde: "border-bad/30", fondo: "bg-bad-soft/30", texto: "text-bad" };
    default:
      return { borde: "border-ink-200", fondo: "bg-ink-50", texto: "text-ink-500" };
  }
}

function iconoPorResultado(r: string): LucideIcon {
  switch (r) {
    case "cumple":
      return Check;
    case "parcial":
      return AlertTriangle;
    case "no_cumple":
      return X;
    default:
      return CircleSlash;
  }
}

const ETIQUETA_RESULTADO: Record<string, string> = {
  cumple: "Cumple",
  parcial: "Parcial",
  no_cumple: "No cumple",
  no_aplica: "No aplica",
};

/** Proporción de bloques por veredicto, de un vistazo. */
function BarraCumplimiento({ pre }: { pre: PreInforme }) {
  const total = pre.total_items_evaluados;
  if (!total) return null;
  const tramos = [
    { n: pre.items_cumple, color: "bg-good", nombre: "cumple" },
    { n: pre.items_parcial, color: "bg-warn", nombre: "parcial" },
    { n: pre.items_no_cumple, color: "bg-bad", nombre: "no cumple" },
    { n: pre.items_no_aplica, color: "bg-ink-300", nombre: "no aplica" },
  ].filter((t) => t.n > 0);
  return (
    <div
      className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-ink-150"
      role="img"
      aria-label={`De ${total} bloques: ${tramos.map((t) => `${t.n} ${t.nombre}`).join(", ")}.`}
    >
      <div className="flex h-full w-full origin-left animate-grow-x">
        {tramos.map((t) => (
          <span
            key={t.nombre}
            className={`h-full ${t.color}`}
            style={{ width: `${(t.n / total) * 100}%` }}
          />
        ))}
      </div>
    </div>
  );
}
