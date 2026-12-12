"use client";

/**
 * Revisión de un capítulo: observaciones numeradas, comentario general,
 * dictamen y emisión.
 *
 * Lo escrito se guarda solo (al salir de un campo y tras unos segundos sin
 * escribir) y con el botón. Emitir pide confirmación: genera el acta con la
 * firma del revisor y ya no admite cambios.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { EditorFirma } from "../../mis-datos/editor-firma";
import { ConfirmarFirma } from "./confirmar-firma";
import { EvaluacionEditorial } from "./evaluacion-editorial";
import { DECISION_CC, faltaCC } from "@/lib/libro/editorial";
import { useRouter } from "next/navigation";
import { Plus, Trash2 } from "lucide-react";
import {
  emitirRevisionAction,
  guardarBorradorAction,
} from "@/lib/libro/revision-actions";
import {
  COMENTARIO_GENERAL_MAX,
  DICTAMENES,
  DICTAMEN_OPCION,
  OBSERVACIONES_MAX,
  OBSERVACION_MAX,
  UBICACION_MAX,
  type Dictamen,
} from "@/lib/libro/constantes";
import {
  observacionesEscritas,
  validarParaEmitir,
  type BorradorRevision,
} from "@/lib/libro/reglas";
import { RUTA_LIBRO } from "@/lib/libro/rutas";
import { Aviso } from "@/components/ui/aviso";
import { Spinner } from "@/components/ui/spinner";
import { useToast } from "@/components/ui/toast";

const AYUDA_DICTAMEN: Record<Dictamen, string> = {
  no_publicable:
    "No se recomienda publicar el capítulo. Justifica la decisión en el apartado editorial.",
  aprobado: "Puede publicarse como está. No lleva observaciones.",
  aprobado_obs_menores:
    "Recomiendas publicar tras ajustes puntuales que no cambian el fondo. Si solo hay cambios menores, coordinación verificará las correcciones sin pedirte una segunda revisión.",
  aprobado_obs_mayores: "Requiere cambios de fondo antes de publicarse.",
};

/** Espera sin escribir antes de guardar solo. */
const GUARDADO_AUTOMATICO_MS = 4000;

type Guardado = "limpio" | "pendiente" | "guardando" | "guardado" | "error";

export function PanelRevision({
  capituloId,
  numero,
  borradorInicial,
  declaracion,
  firmante,
  hayArchivo,
  versionId,
}: {
  capituloId: string;
  numero: number;
  borradorInicial: BorradorRevision;
  /** Texto que el revisor acepta al emitir; vacío = no se pide. */
  declaracion: string;
  firmante: {
    nombre: string;
    codigoUdg: string;
    firmaActualizadaAt: string | null;
  };
  hayArchivo: boolean;
  /** Versión más reciente del archivo del capítulo (`null` si aún no hay). */
  versionId: string | null;
}) {
  const toast = useToast();
  const router = useRouter();
  const tieneFirma = !!firmante.firmaActualizadaAt;
  const [b, setB] = useState<BorradorRevision>(borradorInicial);
  const [guardado, setGuardado] = useState<Guardado>("limpio");
  const [aviso, setAviso] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmando, setConfirmando] = useState(false);
  const [emitiendo, setEmitiendo] = useState(false);
  // Versión con que se abrió esta pantalla: es la que el revisor tiene a la
  // vista. Si la coordinación carga otra, debe recargar para verla; el acta
  // certifica la versión leída, no la que haya llegado después.
  const [versionAbierta] = useState(versionId);
  const hayVersionNueva = versionId !== versionAbierta;

  // Lo más reciente, a la mano de los guardados diferidos.
  const actual = useRef(b);
  const sucio = useRef(false);
  const enCurso = useRef<Promise<boolean> | null>(null);
  const temporizador = useRef<ReturnType<typeof setTimeout> | null>(null);

  const guardar = useCallback(async (): Promise<boolean> => {
    if (temporizador.current) {
      clearTimeout(temporizador.current);
      temporizador.current = null;
    }
    // Un guardado a la vez: el siguiente espera y envía lo más nuevo.
    while (enCurso.current) await enCurso.current;
    if (!sucio.current) return true;
    sucio.current = false;
    setGuardado("guardando");
    const tarea = (async () => {
      const r = await guardarBorradorAction({
        capituloId,
        borrador: actual.current,
      });
      if (r.ok) {
        setAviso(r.data?.aviso ?? null);
        setError(null);
        setGuardado(sucio.current ? "pendiente" : "guardado");
        return true;
      }
      sucio.current = true;
      setGuardado("error");
      setError(r.error);
      return false;
    })().catch(() => {
      sucio.current = true;
      setGuardado("error");
      setError(
        "No se pudo guardar. Comprueba tu conexión y vuelve a guardar el borrador.",
      );
      return false;
    });
    enCurso.current = tarea;
    const ok = await tarea;
    if (enCurso.current === tarea) enCurso.current = null;
    return ok;
  }, [capituloId]);

  const cambiar = useCallback(
    (siguiente: BorradorRevision) => {
      actual.current = siguiente;
      sucio.current = true;
      setError(null);
      setB(siguiente);
      setGuardado("pendiente");
      setConfirmando(false);
      if (temporizador.current) clearTimeout(temporizador.current);
      temporizador.current = setTimeout(
        () => void guardar(),
        GUARDADO_AUTOMATICO_MS,
      );
    },
    [guardar],
  );

  // Aviso del navegador si se intenta salir con cambios sin guardar.
  useEffect(() => {
    const alSalir = (e: BeforeUnloadEvent) => {
      if (sucio.current || enCurso.current) e.preventDefault();
    };
    window.addEventListener("beforeunload", alSalir);
    return () => {
      window.removeEventListener("beforeunload", alSalir);
      if (temporizador.current) clearTimeout(temporizador.current);
    };
  }, []);

  const alSalirDelCampo = () => {
    if (sucio.current) void guardar();
  };

  const cambiarObservacion = (
    i: number,
    campo: "ubicacion" | "texto",
    valor: string,
  ) =>
    cambiar({
      ...b,
      observaciones: b.observaciones.map((o, j) =>
        j === i ? { ...o, [campo]: valor } : o,
      ),
    });

  const escritas = observacionesEscritas(b);
  const choqueAprobado = b.dictamen === "aprobado" && escritas.length > 0;

  function pedirConfirmacion() {
    setError(null);
    const pendiente = faltaCC(b.editorial);
    if (pendiente) {
      const campo = document.getElementById("cc-" + pendiente.campo);
      const bloque = campo?.closest("details");
      if (bloque) bloque.open = true;
      campo?.focus({ preventScroll: true });
      (campo?.closest("fieldset") ?? campo)?.scrollIntoView({
        block: "center",
      });
      toast.error("Falta completar el dictamen editorial", pendiente.mensaje);
      return;
    }
    const v = validarParaEmitir(b, {
      requiereDeclaracion: declaracion.length > 0,
    });
    if (!v.ok) {
      setError(v.error);
      return;
    }
    setConfirmando(true);
  }

  async function emitir(firmaConfirmada: string) {
    setEmitiendo(true);
    setError(null);
    if (temporizador.current) {
      clearTimeout(temporizador.current);
      temporizador.current = null;
    }
    if (enCurso.current) await enCurso.current;
    const r = await emitirRevisionAction({
      capituloId,
      versionId: versionAbierta ?? "",
      firmaConfirmada,
      borrador: actual.current,
    }).catch(() => ({
      ok: false as const,
      error:
        "Se interrumpió la conexión. Vuelve a intentar la emisión para recuperar los documentos.",
    }));
    setEmitiendo(false);
    if (r.ok) {
      sucio.current = false;
      setGuardado("guardado");
      toast.exito(
        "Revisión emitida",
        r.data
          ? `Se generaron el acta UDG ${r.data.folio} y el dictamen editorial.`
          : undefined,
      );
      router.refresh();
    } else {
      setConfirmando(false);
      setError(r.error);
      toast.error("No se emitió la revisión", r.error);
    }
  }

  const etiqueta = "mb-1 block text-sm font-medium text-ink-700";
  const estadoGuardado: Record<Guardado, string> = {
    limpio: "",
    pendiente: "Cambios sin guardar",
    guardando: "Guardando…",
    guardado: "Borrador guardado",
    error: "No se pudo guardar",
  };

  return (
    <fieldset disabled={emitiendo} className="min-w-0 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-ink-600">
        <a
          href={RUTA_LIBRO + "/bienvenida#estructura"}
          target="_blank"
          rel="noopener"
          className="font-medium text-[var(--accent)] underline"
        >
          Consultar guía de revisión ↗
        </a>
        <span role="status">{estadoGuardado[guardado]}</span>
      </div>
      {/* Observaciones */}
      <div className="card space-y-4 p-5 sm:p-6">
        <div>
          <h2 className="font-display text-lg font-semibold text-ink-900">
            Observaciones
          </h2>
          <p className="mt-0.5 text-sm text-ink-500">
            Una por cada punto que los autores deban atender. Indica dónde está
            (página, sección o párrafo). Para una corrección clínica, incluye el
            PMID, DOI o documento oficial.
          </p>
        </div>

        {b.observaciones.length === 0 && (
          <p className="rounded-md border border-dashed border-ink-200 px-4 py-5 text-center text-sm text-ink-500">
            Aún no has escrito observaciones.
          </p>
        )}

        <ol className="space-y-4">
          {b.observaciones.map((o, i) => (
            <li
              key={i}
              className="rounded-md border border-ink-150 bg-ink-50 p-4"
            >
              <div className="mb-3 flex items-center justify-between gap-3">
                <p className="text-sm font-semibold text-ink-800">
                  Observación {i + 1}
                </p>
                <button
                  type="button"
                  onClick={() => {
                    cambiar({
                      ...b,
                      observaciones: b.observaciones.filter((_, j) => j !== i),
                    });
                    void guardar();
                  }}
                  className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs text-ink-500 transition-colors hover:bg-bad-soft hover:text-bad"
                >
                  <Trash2 aria-hidden="true" size={14} />
                  Quitar
                </button>
              </div>
              <label htmlFor={`ubicacion-${i}`} className={etiqueta}>
                Dónde{" "}
                <span className="font-normal text-ink-400">(opcional)</span>
              </label>
              <input
                id={`ubicacion-${i}`}
                value={o.ubicacion}
                maxLength={UBICACION_MAX}
                placeholder="Ej. Página 12, sección «Tratamiento», tabla 3"
                onChange={(e) =>
                  cambiarObservacion(i, "ubicacion", e.target.value)
                }
                onBlur={alSalirDelCampo}
                className="input-field"
              />
              <label htmlFor={`texto-${i}`} className={`${etiqueta} mt-3`}>
                Observación
              </label>
              <textarea
                id={`texto-${i}`}
                value={o.texto}
                maxLength={OBSERVACION_MAX}
                rows={4}
                placeholder="Describe qué debe corregirse, precisarse o sustentarse."
                onChange={(e) => cambiarObservacion(i, "texto", e.target.value)}
                onBlur={alSalirDelCampo}
                className="input-field resize-y leading-relaxed"
              />
            </li>
          ))}
        </ol>

        <button
          type="button"
          disabled={b.observaciones.length >= OBSERVACIONES_MAX}
          onClick={() =>
            cambiar({
              ...b,
              observaciones: [...b.observaciones, { ubicacion: "", texto: "" }],
            })
          }
          className="btn-secondary"
        >
          <Plus aria-hidden="true" size={16} />
          Agregar observación
        </button>
      </div>

      {/* Comentario general */}
      <div className="card space-y-3 p-5 sm:p-6">
        <div>
          <label
            htmlFor="comentario-general"
            className="font-display text-lg font-semibold text-ink-900"
          >
            Comentario general{" "}
            <span className="text-sm font-normal text-ink-400">(opcional)</span>
          </label>
          <p className="mt-0.5 text-sm text-ink-500">
            Apreciación de conjunto: fortalezas, alcance, pertinencia.
          </p>
        </div>
        <textarea
          id="comentario-general"
          value={b.comentario_general}
          maxLength={COMENTARIO_GENERAL_MAX}
          rows={4}
          onChange={(e) =>
            cambiar({ ...b, comentario_general: e.target.value })
          }
          onBlur={alSalirDelCampo}
          className="input-field resize-y leading-relaxed"
        />
      </div>

      <EvaluacionEditorial
        cc={b.editorial}
        observaciones={escritas
          .map((o) => [o.ubicacion, o.texto].filter(Boolean).join(" — "))
          .join("\n")}
        comentario={b.comentario_general.trim()}
        cambiar={(editorial) => cambiar({ ...b, editorial })}
        guardar={alSalirDelCampo}
      />
      {/* Dictamen */}
      <fieldset className="card space-y-3 p-5 sm:p-6">
        <legend className="float-left mb-3 w-full font-display text-lg font-semibold text-ink-900">
          Dictamen
        </legend>
        <div className="clear-both space-y-2">
          {DICTAMENES.map((opcion) => {
            const elegido = b.dictamen === opcion;
            return (
              <label
                key={opcion}
                className={`flex cursor-pointer items-start gap-3 rounded-md border px-4 py-3 transition-colors ${
                  elegido
                    ? "border-[var(--accent)] bg-accent/5"
                    : "border-ink-200 hover:border-ink-300"
                }`}
              >
                <input
                  type="radio"
                  name="dictamen"
                  value={opcion}
                  checked={elegido}
                  onChange={() => {
                    cambiar({ ...b, dictamen: opcion });
                    void guardar();
                  }}
                  className="mt-1 h-4 w-4 shrink-0 accent-[var(--accent)]"
                />
                <span>
                  <span className="block text-sm font-semibold text-ink-900">
                    {DICTAMEN_OPCION[opcion]}
                  </span>
                  <span className="block text-sm text-ink-500">
                    {AYUDA_DICTAMEN[opcion]}
                  </span>
                </span>
              </label>
            );
          })}
        </div>
        {choqueAprobado && (
          <Aviso tono="aviso" compacto>
            «Aprobado tal como está» no lleva observaciones. Quítalas (lo
            esencial puede ir en el comentario general) o elige un dictamen con
            observaciones.
          </Aviso>
        )}
      </fieldset>

      {/* Emisión */}
      <div className="card space-y-4 p-5 sm:p-6">
        {declaracion && (
          <label className="flex items-start gap-3 text-sm leading-relaxed text-ink-700">
            <input
              type="checkbox"
              checked={b.declaracion}
              onChange={(e) => {
                cambiar({ ...b, declaracion: e.target.checked });
                void guardar();
              }}
              className="mt-1 h-4 w-4 shrink-0 accent-[var(--accent)]"
            />
            <span>{declaracion}</span>
          </label>
        )}

        {aviso && (
          <Aviso tono="aviso" titulo="Hay texto que el acta no puede imprimir">
            {aviso} Tu borrador se guardó. Corrígelo antes de emitir.
          </Aviso>
        )}
        {error && <Aviso tono="error">{error}</Aviso>}
        {hayVersionNueva && (
          <Aviso
            tono="aviso"
            titulo="Hay una versión nueva de este capítulo"
            acciones={
              <button
                type="button"
                onClick={() =>
                  void guardar().then((ok) => {
                    if (ok) window.location.reload();
                  })
                }
                className="btn-secondary"
              >
                Recargar para verla
              </button>
            }
          >
            La coordinación cargó otro archivo mientras revisabas. Tu borrador
            se conserva; recarga la página y revisa la versión nueva antes de
            emitir.
          </Aviso>
        )}
        {!tieneFirma && (
          <div className="space-y-3">
            <Aviso tono="aviso" titulo="Falta tu firma">
              Puedes guardar tu borrador. Para emitir la revisión, sube tu firma
              y comprueba cómo se verá en el acta.
            </Aviso>
            <EditorFirma {...firmante} />
          </div>
        )}

        {confirmando && tieneFirma && hayArchivo && !hayVersionNueva ? (
          <>
            <Aviso
              tono="aviso"
              titulo={`¿Emitir tu revisión del capítulo ${numero}?`}
            >
              Acta UDG ·{" "}
              <strong>{b.dictamen ? DICTAMEN_OPCION[b.dictamen] : "—"}</strong>
              {" · "}
              {escritas.length === 0
                ? "sin observaciones"
                : `${escritas.length} ${escritas.length === 1 ? "observación" : "observaciones"}`}
              .<br />
              Comunicación Científica ·{" "}
              <strong>{b.dictamen && DECISION_CC[b.dictamen]}</strong> · Valor
              académico {b.editorial.valor}/10.
              <br />
              El dictamen editorial se guarda sin datos de identificación. Una
              vez emitidos los documentos, solo la coordinación podrá reabrir tu
              revisión.
            </Aviso>
            <EditorFirma
              {...firmante}
              vistaVigente={(cambiarFoto) => (
                <ConfirmarFirma
                  key={firmante.firmaActualizadaAt}
                  nombre={firmante.nombre}
                  codigoUdg={firmante.codigoUdg}
                  cambiarFoto={cambiarFoto}
                  confirmar={emitir}
                  cancelar={() => setConfirmando(false)}
                  emitiendo={emitiendo}
                />
              )}
            />
          </>
        ) : (
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={pedirConfirmacion}
              disabled={
                !tieneFirma || !hayArchivo || hayVersionNueva || emitiendo
              }
              className="btn-primary"
            >
              Emitir revisión y generar ambos PDF
            </button>
            <button
              type="button"
              onClick={() => void guardar()}
              disabled={
                guardado === "guardando" ||
                guardado === "limpio" ||
                guardado === "guardado"
              }
              className="btn-secondary"
            >
              {guardado === "guardando" && <Spinner />}
              Guardar borrador
            </button>
            <span
              role="status"
              aria-live="polite"
              className={`text-sm ${guardado === "error" ? "text-bad" : "text-ink-500"}`}
            >
              {estadoGuardado[guardado]}
            </span>
          </div>
        )}
      </div>
    </fieldset>
  );
}
