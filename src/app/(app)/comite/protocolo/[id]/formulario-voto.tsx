"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { CATEGORIAS, ETIQUETAS_CATEGORIA, type Categoria } from "@/lib/checklist";
import type { PreDictamen } from "@/lib/ia/schema-pre-dictamen";
import { derivarVotoGlobal } from "@/lib/evaluaciones/derivar-voto-global";
import { formatearFechaVoto } from "@/lib/evaluaciones/formato-fecha";
import type {
  ResultadoCumplimiento,
  TipoVoto,
  BloqueVoto,
} from "@/lib/evaluaciones/types";
import type { EvaluacionConBloques } from "@/lib/evaluaciones/queries";
import {
  registrarEvaluacionAction,
  registrarAbstencionCoiAction,
  forzarCierreAction,
  type VotoRegistrado,
} from "@/lib/evaluaciones/actions";
import {
  ETIQUETA_VOTO,
  TONO_VOTO,
  resumenConteo,
} from "@/lib/evaluaciones/etiquetas";
import { useToast, type ToastApi } from "@/components/ui/toast";
import {
  CamposVerificacion,
  FormularioVerificacion,
  MarcasRegistradas,
  aMarcas,
  errorMarcas,
  marcasIniciales,
  type EstadoMarcas,
  type VerificacionRonda,
} from "./verificacion";
import { Aviso } from "@/components/ui/aviso";
import { Spinner } from "@/components/ui/spinner";

type Progreso = { emitidos: number; decisivos: number; total: number };

type Props = {
  protocoloId: string;
  /** Estado del protocolo: decide si la votación está abierta, en espera o cerrada. */
  estadoProtocolo: string;
  /** Recomendación del comité al cierre (solo cuando ya cerró la votación). */
  recomendacionComite: string | null;
  /** Quien mira puede emitir el dictamen (Presidencia, o Secretaría por delegación). */
  puedeEmitirDictamen: boolean;
  preDictamen: PreDictamen | null;
  conflictoInteres: boolean;
  esPresidente: boolean;
  evaluacionPrevia: EvaluacionConBloques | null;
  progresoVotacion: Progreso;
  /**
   * Observaciones del acta anterior por verificar en esta ronda. Null en la
   * ronda 1, si el acta no enlistó observaciones o si la migración 028 aún no
   * está aplicada.
   */
  verificacion?: VerificacionRonda | null;
};

const ESTADO_VOTACION_ABIERTA = "en_revision_comite";
const ESTADO_ANALISIS_PREVIO = "en_evaluacion_ia";

/**
 * Confirma con un aviso flotante que el voto quedó guardado. El detalle dice
 * además si con ese voto se completó la votación.
 */
function avisarVotoRegistrado(toast: ToastApi, v: VotoRegistrado) {
  // La hora en español termina en «p.m.»: no se le añade otro punto.
  const fecha = formatearFechaVoto(v.votadoAt);
  const base = `${ETIQUETA_VOTO[v.voto]} · ${fecha}${fecha.endsWith(".") ? "" : "."}`;
  if (v.cierre.motivo === "cerrada") {
    toast.exito(
      "Tu voto quedó registrado",
      `${base} Con tu voto se completó la votación: el protocolo pasó a dictamen de Presidencia.`,
    );
    if (v.cierre.avisoPresidencia === "fallido") {
      toast.aviso(
        "No se pudo avisar por correo a Presidencia",
        "La votación sí quedó cerrada. Conviene avisarle por otro medio que el protocolo está listo para dictamen.",
      );
    }
    return;
  }
  toast.exito("Tu voto quedó registrado", base);
}

const ETIQUETA_RESULTADO: Record<ResultadoCumplimiento, string> = {
  cumple: "Cumple",
  parcial: "Cumple parcialmente",
  no_cumple: "No cumple",
  no_aplica: "No aplica",
};

const TONO_RESULTADO: Record<ResultadoCumplimiento, string> = {
  cumple: "bg-good-soft text-good",
  parcial: "bg-warn-soft text-warn",
  no_cumple: "bg-bad-soft text-bad",
  no_aplica: "bg-ink-100 text-ink-700",
};

const RESULTADO_DEFAULT: ResultadoCumplimiento = "no_aplica";

// Baraja de opciones de dictamen final que puede elegir el evaluador.
const VOTOS_FINALES: TipoVoto[] = [
  "aprobar",
  "aprobar_con_observaciones",
  "no_aprobar",
  "abstener",
];

export function FormularioVoto(props: Props) {
  const toast = useToast();
  const verificacion = props.verificacion ?? null;
  // Vive en este envoltorio (que no se desmonta al refrescarse los datos) para
  // que la constancia siga visible cuando el formulario es sustituido por el
  // resumen del voto.
  const [recienEmitido, setRecienEmitido] = useState<VotoRegistrado | null>(null);

  const pie = (
    <PieCierreVotacion
      protocoloId={props.protocoloId}
      estadoProtocolo={props.estadoProtocolo}
      recomendacionComite={props.recomendacionComite}
      puedeEmitirDictamen={props.puedeEmitirDictamen}
      esPresidente={props.esPresidente}
      progreso={props.progresoVotacion}
    />
  );

  if (props.evaluacionPrevia) {
    return (
      <ResumenVotoEmitido
        evaluacion={props.evaluacionPrevia}
        progreso={props.progresoVotacion}
        recienEmitido={recienEmitido}
        verificacion={verificacion}
        pie={pie}
      />
    );
  }

  // Sin voto propio y la votación ya no está abierta: nada que emitir.
  if (
    props.estadoProtocolo !== ESTADO_VOTACION_ABIERTA &&
    props.estadoProtocolo !== ESTADO_ANALISIS_PREVIO
  ) {
    // Una ronda cerrada sin un solo voto es el carril de observaciones
    // menores: la ratifica Presidencia, sin votación del comité.
    if (props.progresoVotacion.emitidos === 0) {
      const porRatificar = props.estadoProtocolo === "correcciones_menores";
      return (
        <section className="card p-6">
          <h2 className="text-display-2">
            {porRatificar
              ? "Esta ronda no lleva votación"
              : "Esta ronda no llevó votación"}
          </h2>
          <p className="mt-3 text-sm leading-relaxed text-ink-600">
            {porRatificar
              ? "El investigador envió correcciones a observaciones menores. Presidencia las revisa y, si proceden, ratifica la aprobación; no se requiere una nueva votación del comité."
              : "El investigador envió correcciones a observaciones menores y Presidencia las ratificó; no se requirió una nueva votación del comité."}{" "}
            Los votos de la ronda anterior están en «Votación del comité»,
            arriba.
          </p>
        </section>
      );
    }
    return (
      <section className="card p-6">
        <h2 className="text-display-2">Votación cerrada</h2>
        <p className="mt-3 text-sm leading-relaxed text-ink-600">
          La votación de esta ronda ya cerró con {props.progresoVotacion.emitidos}{" "}
          de {props.progresoVotacion.total} votos y no registraste voto en ella.
          El detalle por integrante está en «Votación del comité», arriba.
        </p>
        {pie}
      </section>
    );
  }

  const enEspera = (
    <section className="card p-6">
      <h2 className="text-display-2">Emitir voto</h2>
      <p className="mt-3 text-sm leading-relaxed text-ink-600">
        La votación se abre cuando termine el análisis previo (pre-dictamen) de
        esta ronda. Esta página se actualiza sola en cuanto esté listo.
      </p>
    </section>
  );
  if (props.estadoProtocolo === ESTADO_ANALISIS_PREVIO) return enEspera;
  if (props.conflictoInteres) {
    return (
      <FormularioAbstencionCoi
        protocoloId={props.protocoloId}
        onEmitido={setRecienEmitido}
      />
    );
  }
  // Observaciones menores: voto ligero. No espera al pre-dictamen (que en
  // esta modalidad es solo un apoyo) ni repite los 11 bloques.
  if (verificacion?.tipoRonda === "verificacion_menores") {
    return (
      <FormularioVerificacion
        protocoloId={props.protocoloId}
        verificacion={verificacion}
        progreso={props.progresoVotacion}
        onRegistrado={(v) => {
          setRecienEmitido(v);
          avisarVotoRegistrado(toast, v);
        }}
        pie={pie}
      />
    );
  }
  if (!props.preDictamen) return enEspera;
  return (
    <FormularioVotoCompleto
      protocoloId={props.protocoloId}
      preDictamen={props.preDictamen}
      progreso={props.progresoVotacion}
      verificacion={verificacion}
      onEmitido={setRecienEmitido}
      pie={pie}
    />
  );
}

// ============================================================
// FormularioVotoCompleto — voto pleno por bloque
// ============================================================

type EstadoBloque = {
  resultadoIA: ResultadoCumplimiento;
  acordado: boolean;
  resultadoMiembro: ResultadoCumplimiento;
  comentario: string;
};

function FormularioVotoCompleto({
  protocoloId,
  preDictamen,
  progreso,
  verificacion,
  onEmitido,
  pie,
}: {
  protocoloId: string;
  preDictamen: PreDictamen;
  progreso: Progreso;
  /** Re-evaluación: observaciones del acta anterior que hay que verificar. */
  verificacion: VerificacionRonda | null;
  onEmitido: (v: VotoRegistrado) => void;
  pie: React.ReactNode;
}) {
  const toast = useToast();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [comentarioGlobal, setComentarioGlobal] = useState("");
  const [confirmando, setConfirmando] = useState(false);
  const [marcas, setMarcas] = useState<EstadoMarcas>(() =>
    marcasIniciales(verificacion?.observaciones ?? []),
  );
  const errorVerificacion = verificacion
    ? errorMarcas(marcas, verificacion.observaciones)
    : null;

  const [bloques, setBloques] = useState<Record<Categoria, EstadoBloque>>(() => {
    const inicial = {} as Record<Categoria, EstadoBloque>;
    for (const cat of CATEGORIAS) {
      const bloqueIA = preDictamen.bloques[cat];
      const resultadoIA = bloqueIA?.resultado ?? RESULTADO_DEFAULT;
      inicial[cat] = {
        resultadoIA,
        acordado: true,
        resultadoMiembro: resultadoIA,
        comentario: "",
      };
    }
    return inicial;
  });

  const bloquesArray = useMemo(
    () =>
      CATEGORIAS.map((cat) => ({
        bloque: cat,
        acordado_con_ia: bloques[cat].acordado,
        resultado: bloques[cat].acordado
          ? bloques[cat].resultadoIA
          : bloques[cat].resultadoMiembro,
        comentario:
          bloques[cat].comentario.trim().length > 0
            ? bloques[cat].comentario.trim()
            : null,
      })),
    [bloques],
  );

  const votoGlobal = useMemo(() => derivarVotoGlobal(bloquesArray), [bloquesArray]);

  // El evaluador puede sobrescribir el dictamen sugerido. Mientras no elija nada,
  // se usa la sugerencia (que sigue actualizándose con los bloques).
  const [votoFinalManual, setVotoFinalManual] = useState<TipoVoto | null>(null);
  const votoEfectivo: TipoVoto = votoFinalManual ?? votoGlobal;

  // Un voto que afirma observaciones/deficiencias sin ningún bloque señalado
  // (parcial/no cumple) ni comentario escrito no puede sustentarse en el acta:
  // el formulario de dictamen exige observaciones y no habría de dónde
  // redactarlas. Espeja la validación del servidor.
  const avisoVotoSinSustento = useMemo<string | null>(() => {
    if (
      votoEfectivo !== "aprobar_con_observaciones" &&
      votoEfectivo !== "no_aprobar"
    ) {
      return null;
    }
    const hayBloqueSenalado = bloquesArray.some(
      (b) => b.resultado === "parcial" || b.resultado === "no_cumple",
    );
    const hayComentario =
      comentarioGlobal.trim().length >= 10 ||
      bloquesArray.some((b) => (b.comentario ?? "").length >= 10);
    if (hayBloqueSenalado || hayComentario) return null;
    return votoEfectivo === "aprobar_con_observaciones"
      ? "Tu dictamen «Aprobar con observaciones» necesita sustento: marca al menos un bloque como 'Parcial' o 'No cumple', o escribe cuáles son las observaciones en un comentario (mínimo 10 caracteres)."
      : "Tu dictamen «No aprobar» necesita sustento: marca al menos un bloque como 'Parcial' o 'No cumple', o describe las deficiencias que motivan el rechazo en un comentario (mínimo 10 caracteres).";
  }, [votoEfectivo, bloquesArray, comentarioGlobal]);

  const erroresValidacion = useMemo(() => {
    const errs: string[] = [];
    for (const cat of CATEGORIAS) {
      const b = bloques[cat];
      if (!b.acordado && b.comentario.trim().length < 10) {
        errs.push(
          `${ETIQUETAS_CATEGORIA[cat]}: si discrepas, el comentario debe tener al menos 10 caracteres.`,
        );
      }
    }
    return errs;
  }, [bloques]);

  function handleAcordadoChange(cat: Categoria, acordado: boolean) {
    setBloques((prev) => ({
      ...prev,
      [cat]: {
        ...prev[cat],
        acordado,
        resultadoMiembro: acordado ? prev[cat].resultadoIA : prev[cat].resultadoMiembro,
      },
    }));
  }

  function handleResultadoChange(cat: Categoria, resultado: ResultadoCumplimiento) {
    setBloques((prev) => ({
      ...prev,
      [cat]: { ...prev[cat], resultadoMiembro: resultado },
    }));
  }

  function handleComentarioChange(cat: Categoria, comentario: string) {
    setBloques((prev) => ({
      ...prev,
      [cat]: { ...prev[cat], comentario },
    }));
  }

  function emitir() {
    if (erroresValidacion.length > 0) {
      setError(erroresValidacion[0]);
      setConfirmando(false);
      return;
    }
    if (avisoVotoSinSustento) {
      setError(avisoVotoSinSustento);
      setConfirmando(false);
      return;
    }
    if (errorVerificacion) {
      setError(errorVerificacion);
      setConfirmando(false);
      return;
    }
    setError(null);
    startTransition(async () => {
      const res = await registrarEvaluacionAction({
        protocoloId,
        comentarioGlobal: comentarioGlobal.trim() || null,
        bloques: bloquesArray,
        votoFinal: votoEfectivo,
        verificacion: verificacion
          ? aMarcas(marcas, verificacion.observaciones)
          : undefined,
      });
      if (!res.ok) {
        setError(res.error);
        setConfirmando(false);
        toast.error("No se registró tu voto", res.error);
        return;
      }
      // La acción ya refrescó los datos de esta página (revalidatePath): el
      // formulario se sustituye por «Tu voto registrado» sin recarga extra.
      if (res.data) {
        onEmitido(res.data);
        avisarVotoRegistrado(toast, res.data);
      }
    });
  }

  return (
    <section className="card p-6">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-display-2">Emitir tu voto</h2>
        <span className="text-xs text-ink-500">
          {progreso.emitidos} de {progreso.total} miembros han votado
        </span>
      </div>
      <p className="mt-2 text-sm text-ink-700">
        Por cada uno de los 11 bloques temáticos del checklist puedes confirmar el
        veredicto de la IA o discrepar indicando tu propio veredicto y la razón.
        Con base en eso el sistema <strong>sugiere</strong> un dictamen, pero el
        dictamen final lo decides tú: puedes ajustarlo libremente antes de emitir.
      </p>

      <div className="mt-5 rounded-md border border-ink-150 bg-ink-50 px-4 py-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-eyebrow text-ink-500">
            Dictamen final — tu decisión
          </span>
          <span className="text-xs text-ink-500">
            Sugerencia:{" "}
            <span
              className={`inline-flex items-center rounded-full px-2 py-0.5 font-medium ${TONO_VOTO[votoGlobal]}`}
            >
              {ETIQUETA_VOTO[votoGlobal]}
            </span>
          </span>
        </div>
        <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
          {VOTOS_FINALES.map((opt) => {
            const activo = votoEfectivo === opt;
            return (
              <button
                key={opt}
                type="button"
                onClick={() => setVotoFinalManual(opt)}
                className={`rounded-md border px-3 py-2 text-xs font-medium transition ${
                  activo
                    ? `${TONO_VOTO[opt]} border-transparent ring-2 ring-[var(--accent)]`
                    : "border-ink-200 bg-white text-ink-600 hover:border-ink-300"
                }`}
              >
                {ETIQUETA_VOTO[opt]}
              </button>
            );
          })}
        </div>
        {votoEfectivo !== votoGlobal && (
          <p className="mt-2 text-xs text-warn">
            Estás emitiendo un dictamen distinto al sugerido por la evaluación. Tu
            criterio como evaluador prevalece.
          </p>
        )}
        {avisoVotoSinSustento && (
          <p className="mt-2 text-xs text-warn">{avisoVotoSinSustento}</p>
        )}
        <p className="mt-2 text-xs text-ink-500">
          La sugerencia se calcula del peor bloque evaluado (no cumple → no
          aprobar; cumple parcialmente → con observaciones). Puedes cambiarla con
          tu criterio.
        </p>
      </div>

      {verificacion && (
        <div className="mt-5 rounded-md border border-info/30 bg-info-soft/30 px-4 py-4">
          <span className="text-eyebrow text-info">
            Verificación de observaciones
          </span>
          <p className="mt-1 text-sm leading-relaxed text-ink-700">
            Además de los 11 bloques, indica si cada observación
            {verificacion.oficio ? ` del oficio ${verificacion.oficio}` : ""} quedó
            atendida en la versión corregida.
          </p>
          <CamposVerificacion
            verificacion={verificacion}
            estado={marcas}
            onCambio={setMarcas}
            deshabilitado={pending}
          />
        </div>
      )}

      <div className="mt-5 space-y-3">
        {CATEGORIAS.map((cat) => (
          <BloqueVotoCard
            key={cat}
            categoria={cat}
            estado={bloques[cat]}
            iaJustificacion={preDictamen.bloques[cat]?.justificacion ?? null}
            onAcordadoChange={(v) => handleAcordadoChange(cat, v)}
            onResultadoChange={(r) => handleResultadoChange(cat, r)}
            onComentarioChange={(c) => handleComentarioChange(cat, c)}
          />
        ))}
      </div>

      <div className="mt-6">
        <label className="block text-sm font-medium text-ink-800">
          Comentario global (opcional)
        </label>
        <textarea
          value={comentarioGlobal}
          onChange={(e) => setComentarioGlobal(e.target.value)}
          rows={3}
          maxLength={2000}
          placeholder="Observaciones generales que no encajan en un bloque concreto…"
          className="mt-2 block w-full rounded-md border border-ink-200 bg-white px-3 py-2 text-sm"
        />
        <p className="mt-1 text-xs text-ink-500">
          {comentarioGlobal.length}/2000 caracteres
        </p>
      </div>

      {error && (
        <div className="mt-4 rounded-md border border-bad/30 bg-bad-soft px-4 py-3 text-sm text-bad">
          {error}
        </div>
      )}

      {erroresValidacion.length > 0 && (
        <div className="mt-4 rounded-md border border-warn/30 bg-warn-soft px-4 py-3 text-xs text-warn">
          <strong>Faltan comentarios:</strong>
          <ul className="ml-4 mt-1 list-disc">
            {erroresValidacion.map((e, i) => (
              <li key={i}>{e}</li>
            ))}
          </ul>
        </div>
      )}

      {avisoVotoSinSustento && (
        <div className="mt-4 rounded-md border border-warn/30 bg-warn-soft px-4 py-3 text-xs text-warn">
          {avisoVotoSinSustento}
        </div>
      )}

      {errorVerificacion && (
        <div className="mt-4 rounded-md border border-warn/30 bg-warn-soft px-4 py-3 text-xs text-warn">
          {errorVerificacion}
        </div>
      )}

      <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-ink-150 pt-5">
        <p className="max-w-md text-xs text-ink-500">
          Tu voto será <strong>inmutable</strong> una vez emitido. Revísalo bien
          antes de confirmar.
        </p>
        {!confirmando ? (
          <button
            type="button"
            onClick={() => setConfirmando(true)}
            disabled={
              erroresValidacion.length > 0 ||
              avisoVotoSinSustento != null ||
              errorVerificacion != null
            }
            className="btn-primary px-5 disabled:cursor-not-allowed"
          >
            Emitir voto
          </button>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm text-ink-700">
              ¿Confirmas emitir como <strong>{ETIQUETA_VOTO[votoEfectivo]}</strong>?
            </span>
            <button
              type="button"
              onClick={() => setConfirmando(false)}
              disabled={pending}
              className="btn-secondary"
            >
              Cancelar
            </button>
            <button
              type="button"
              onClick={emitir}
              disabled={pending}
              aria-busy={pending}
              className="btn-primary"
            >
              {pending && <Spinner />}
              {pending ? "Registrando tu voto…" : "Sí, confirmar"}
            </button>
          </div>
        )}
      </div>

      {pie}
    </section>
  );
}

// ============================================================
// BloqueVotoCard — un bloque del formulario
// ============================================================

function BloqueVotoCard({
  categoria,
  estado,
  iaJustificacion,
  onAcordadoChange,
  onResultadoChange,
  onComentarioChange,
}: {
  categoria: Categoria;
  estado: EstadoBloque;
  iaJustificacion: string | null;
  onAcordadoChange: (v: boolean) => void;
  onResultadoChange: (r: ResultadoCumplimiento) => void;
  onComentarioChange: (c: string) => void;
}) {
  return (
    <details className="rounded-md border border-ink-200 bg-white" open>
      <summary className="flex cursor-pointer flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm">
        <span className="flex items-center gap-2">
          <strong>{ETIQUETAS_CATEGORIA[categoria]}</strong>
          <span
            className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs ${TONO_RESULTADO[estado.resultadoIA]}`}
          >
            IA: {ETIQUETA_RESULTADO[estado.resultadoIA]}
          </span>
        </span>
        <span
          className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs ${
            estado.acordado
              ? "bg-info-soft text-info"
              : TONO_RESULTADO[estado.resultadoMiembro]
          }`}
        >
          {estado.acordado
            ? "De acuerdo con IA"
            : `Tu voto: ${ETIQUETA_RESULTADO[estado.resultadoMiembro]}`}
        </span>
      </summary>
      <div className="border-t border-ink-150 px-4 py-3 text-sm">
        {iaJustificacion && (
          <p className="mb-3 rounded-md bg-ink-50 px-3 py-2 text-xs leading-relaxed text-ink-700">
            <span className="font-medium">IA: </span>
            {iaJustificacion}
          </p>
        )}

        <fieldset className="space-y-1">
          <label className="flex items-center gap-2">
            <input
              type="radio"
              name={`acordado-${categoria}`}
              checked={estado.acordado}
              onChange={() => onAcordadoChange(true)}
            />
            <span>Estoy de acuerdo con la evaluación de la IA</span>
          </label>
          <label className="flex items-center gap-2">
            <input
              type="radio"
              name={`acordado-${categoria}`}
              checked={!estado.acordado}
              onChange={() => onAcordadoChange(false)}
            />
            <span>Discrepo, mi veredicto es distinto</span>
          </label>
        </fieldset>

        {!estado.acordado && (
          <div className="mt-3 space-y-3 rounded-md border border-warn/30 bg-warn-soft/30 px-3 py-3">
            <div>
              <label className="block text-xs font-medium text-ink-700">
                Mi veredicto:
              </label>
              <select
                value={estado.resultadoMiembro}
                onChange={(e) =>
                  onResultadoChange(e.target.value as ResultadoCumplimiento)
                }
                className="mt-1 block w-full rounded-md border border-ink-200 bg-white px-3 py-1.5 text-sm"
              >
                <option value="cumple">Cumple</option>
                <option value="parcial">Cumple parcialmente</option>
                <option value="no_cumple">No cumple</option>
                <option value="no_aplica">No aplica</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-ink-700">
                Razón de la discrepancia (mínimo 10 caracteres, obligatorio):
              </label>
              <textarea
                value={estado.comentario}
                onChange={(e) => onComentarioChange(e.target.value)}
                rows={2}
                maxLength={2000}
                className="mt-1 block w-full rounded-md border border-ink-200 bg-white px-3 py-2 text-sm"
              />
              <p className="mt-1 text-xs text-ink-500">
                {estado.comentario.length}/2000
              </p>
            </div>
          </div>
        )}
      </div>
    </details>
  );
}

// ============================================================
// FormularioAbstencionCoi
// ============================================================

function FormularioAbstencionCoi({
  protocoloId,
  onEmitido,
}: {
  protocoloId: string;
  onEmitido: (v: VotoRegistrado) => void;
}) {
  const toast = useToast();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [motivo, setMotivo] = useState("");

  function confirmar() {
    setError(null);
    startTransition(async () => {
      const res = await registrarAbstencionCoiAction({
        protocoloId,
        motivo: motivo.trim() || null,
      });
      if (!res.ok) {
        setError(res.error);
        toast.error("No se registró la abstención", res.error);
        return;
      }
      if (res.data) {
        onEmitido(res.data);
        avisarVotoRegistrado(toast, res.data);
      }
    });
  }

  return (
    <section className="card p-6">
      <h2 className="text-display-2">Abstención obligatoria</h2>
      <p className="mt-2 text-sm text-ink-700">
        Como Investigador Principal de este protocolo, debes abstenerte por
        conflicto de interés. No puedes evaluar tu propio trabajo.
      </p>
      <div className="mt-4">
        <label className="block text-sm font-medium text-ink-800">
          Motivo (opcional)
        </label>
        <textarea
          value={motivo}
          onChange={(e) => setMotivo(e.target.value)}
          rows={2}
          maxLength={500}
          placeholder="Si quieres añadir un motivo personalizado; si lo dejas vacío, se registrará el motivo estándar."
          className="mt-1 block w-full rounded-md border border-ink-200 bg-white px-3 py-2 text-sm"
        />
      </div>
      {error && (
        <div className="mt-4 rounded-md border border-bad/30 bg-bad-soft px-4 py-3 text-sm text-bad">
          {error}
        </div>
      )}
      <div className="mt-5 flex items-center justify-end">
        <button
          type="button"
          onClick={confirmar}
          disabled={pending}
          aria-busy={pending}
          className="btn-primary px-5"
        >
          {pending && <Spinner />}
          {pending ? "Registrando…" : "Confirmar abstención por COI"}
        </button>
      </div>
    </section>
  );
}

// ============================================================
// ResumenVotoEmitido — vista de "ya votaste"
// ============================================================

function ResumenVotoEmitido({
  evaluacion,
  progreso,
  recienEmitido,
  verificacion,
  pie,
}: {
  evaluacion: EvaluacionConBloques;
  progreso: Progreso;
  /** Presente solo justo después de votar en esta misma visita. */
  recienEmitido: VotoRegistrado | null;
  verificacion: VerificacionRonda | null;
  pie: React.ReactNode;
}) {
  const ref = useRef<HTMLElement>(null);
  const esReciente = recienEmitido != null;

  // Tras votar, la persona estaba al final de un formulario largo que acaba de
  // desaparecer: se le lleva a la constancia para que no quede duda.
  useEffect(() => {
    if (!esReciente) return;
    ref.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [esReciente]);

  return (
    <section
      ref={ref}
      className={`card scroll-mt-6 p-6 ${
        esReciente ? "animate-resaltar border-good/40" : ""
      }`}
    >
      {esReciente && (
        <Aviso tono="exito" titulo="Tu voto quedó registrado" className="mb-5">
          {recienEmitido.cierre.motivo === "cerrada"
            ? "Con tu voto se completó la votación de esta ronda: el protocolo pasó a dictamen de Presidencia."
            : "El voto es definitivo y ya cuenta en la votación de esta ronda. No necesitas hacer nada más."}
        </Aviso>
      )}
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-display-2">Tu voto registrado</h2>
        <span className="text-xs text-ink-500">
          {progreso.emitidos} de {progreso.total} miembros han votado
        </span>
      </div>
      <p className="mt-1 text-sm text-ink-500">
        Emitido el{" "}
        {formatearFechaVoto(evaluacion.votado_at)}{" "}
        · No editable.
      </p>

      <div className="mt-4 flex flex-wrap items-center gap-3">
        <span
          className={`inline-flex items-center rounded-full px-3 py-1 text-sm font-semibold ${TONO_VOTO[evaluacion.voto_global]}`}
        >
          {ETIQUETA_VOTO[evaluacion.voto_global]}
        </span>
        {evaluacion.conflicto_interes && (
          <span className="text-xs text-ink-500">
            (Abstención por conflicto de interés)
          </span>
        )}
      </div>

      {evaluacion.conflicto_interes && evaluacion.motivo_abstencion && (
        <p className="mt-3 rounded-md bg-ink-50 px-3 py-2 text-sm text-ink-700">
          <span className="font-medium">Motivo: </span>
          {evaluacion.motivo_abstencion}
        </p>
      )}

      {!evaluacion.conflicto_interes && verificacion && (
        <MarcasRegistradas verificacion={verificacion} />
      )}

      {!evaluacion.conflicto_interes && evaluacion.bloques.length > 0 && (
        <>
          <h3 className="text-display-3 mt-6">Tu veredicto por bloque</h3>
          <div className="mt-3 space-y-2">
            {evaluacion.bloques.map((b) => (
              <ResumenBloqueRow key={b.bloque} bloque={b} />
            ))}
          </div>
        </>
      )}

      {evaluacion.comentario_global && (
        <div className="mt-5">
          <div className="text-eyebrow mb-1 text-ink-500">Comentario global</div>
          <p className="rounded-md bg-ink-50 px-3 py-2 text-sm leading-relaxed text-ink-800">
            {evaluacion.comentario_global}
          </p>
        </div>
      )}

      {pie}
    </section>
  );
}

function ResumenBloqueRow({ bloque }: { bloque: BloqueVoto }) {
  return (
    <div className="rounded-md border border-ink-150 bg-white px-4 py-3 text-sm">
      <div className="flex items-center justify-between">
        <strong>{ETIQUETAS_CATEGORIA[bloque.bloque as Categoria]}</strong>
        <span className="flex items-center gap-2">
          <span
            className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs ${TONO_RESULTADO[bloque.resultado]}`}
          >
            {ETIQUETA_RESULTADO[bloque.resultado]}
          </span>
          <span className="text-xs text-ink-500">
            {bloque.acordado_con_ia ? "(acuerdo con IA)" : "(discrepancia)"}
          </span>
        </span>
      </div>
      {!bloque.acordado_con_ia && bloque.comentario && (
        <p className="mt-2 rounded-md bg-warn-soft/30 px-3 py-2 text-xs italic text-ink-700">
          {bloque.comentario}
        </p>
      )}
    </div>
  );
}

// ============================================================
// PieCierreVotacion — cierre anticipado (solo Presidencia) y constancia
// ============================================================

function PieCierreVotacion({
  protocoloId,
  estadoProtocolo,
  recomendacionComite,
  puedeEmitirDictamen,
  esPresidente,
  progreso,
}: {
  protocoloId: string;
  estadoProtocolo: string;
  recomendacionComite: string | null;
  puedeEmitirDictamen: boolean;
  esPresidente: boolean;
  progreso: Progreso;
}) {
  const toast = useToast();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [confirmando, setConfirmando] = useState(false);
  // Cierre hecho en esta misma visita (`undefined` = no se ha cerrado aquí).
  // Permite mostrar la constancia en el acto, sin esperar a que lleguen los
  // datos nuevos de la página.
  const [cierreLocal, setCierreLocal] = useState<TipoVoto | null | undefined>(
    undefined,
  );

  // Votación cerrada, en espera de dictamen: constancia en lugar del botón.
  if (estadoProtocolo === "listo_dictamen" || cierreLocal !== undefined) {
    const rec = (cierreLocal ?? recomendacionComite) as TipoVoto | null;
    // Solo Presidencia puede forzar el cierre, así que tras un cierre local
    // quien mira es quien dictamina.
    const puedeEmitir =
      puedeEmitirDictamen || (cierreLocal !== undefined && esPresidente);
    return (
      <div className="mt-8 border-t border-ink-150 pt-5">
        <Aviso
          tono="exito"
          titulo="Votación cerrada"
          acciones={
            puedeEmitir ? (
              <Link
                href={`/presidencia/dictamen/${protocoloId}`}
                className="btn-primary"
              >
                Emitir dictamen
              </Link>
            ) : undefined
          }
        >
          La votación de esta ronda cerró con {progreso.emitidos} de{" "}
          {progreso.total} votos.
          {rec && ETIQUETA_VOTO[rec] && (
            <>
              {" "}
              Recomendación del comité: <strong>{ETIQUETA_VOTO[rec]}</strong>.
            </>
          )}{" "}
          {puedeEmitir
            ? "Ya puedes emitir el dictamen."
            : "El protocolo está en espera del dictamen de Presidencia."}
        </Aviso>
      </div>
    );
  }

  // El cierre anticipado solo existe mientras la votación está abierta, para
  // Presidencia, y con al menos un voto decisivo (cerrar solo con abstenciones
  // no produce una recomendación).
  if (
    !esPresidente ||
    estadoProtocolo !== ESTADO_VOTACION_ABIERTA ||
    progreso.decisivos === 0
  ) {
    return null;
  }

  function forzar() {
    setError(null);
    startTransition(async () => {
      const res = await forzarCierreAction(protocoloId);
      setConfirmando(false);
      if (!res.ok) {
        setError(res.error);
        toast.error("No se cerró la votación", res.error);
        return;
      }
      const c = res.data;
      if (!c || c.motivo === "ya_cerrada") {
        toast.aviso(
          "La votación ya estaba cerrada",
          "El protocolo ya está listo para dictamen.",
        );
        return;
      }
      if (c.motivo === "sin_decisivos" || c.motivo === "pendiente") {
        const msg =
          "Todos los votos emitidos son abstenciones: no hay base para una recomendación. La votación sigue abierta.";
        setError(msg);
        toast.aviso("La votación no se cerró", msg);
        return;
      }
      const conteo = resumenConteo(c.conteo);
      setCierreLocal(c.recomendacion ?? null);
      toast.exito(
        "Votación cerrada",
        `Recomendación del comité: ${
          c.recomendacion ? ETIQUETA_VOTO[c.recomendacion] : "—"
        }${conteo ? ` (${conteo})` : ""}. El protocolo quedó listo para dictamen.`,
      );
    });
  }

  return (
    <div className="mt-8 border-t border-ink-150 pt-5">
      <div className="text-eyebrow mb-1 text-ink-500">Acciones de Presidencia</div>
      <p className="text-xs text-ink-500">
        Como Presidente, puedes cerrar la votación antes de que voten los{" "}
        {progreso.total} miembros si consideras que la mayoría es clara.
      </p>
      {error && (
        <Aviso tono="error" compacto className="mt-3">
          {error}
        </Aviso>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {!confirmando ? (
          <button
            type="button"
            onClick={() => setConfirmando(true)}
            className="btn border border-warn/40 bg-warn-soft text-warn hover:bg-warn-soft/70"
          >
            Forzar cierre de votación
          </button>
        ) : (
          <>
            <span className="text-sm text-ink-700">
              ¿Cerrar con {progreso.emitidos} de {progreso.total} votos emitidos?
              No se podrá reabrir.
            </span>
            <button
              type="button"
              onClick={() => setConfirmando(false)}
              disabled={pending}
              className="btn-secondary"
            >
              Cancelar
            </button>
            <button
              type="button"
              onClick={forzar}
              disabled={pending}
              aria-busy={pending}
              className="btn bg-warn text-white hover:bg-warn/90"
            >
              {pending && <Spinner />}
              {pending ? "Cerrando votación…" : "Sí, forzar cierre"}
            </button>
          </>
        )}
      </div>
    </div>
  );
}
