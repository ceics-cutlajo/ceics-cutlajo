"use client";

/**
 * Verificación de las observaciones del acta anterior, observación por
 * observación (rondas 2 en adelante; requiere la migración 028).
 *
 *  - `CamposVerificacion`: los recuadros «Atendida / No atendida». Se usan
 *    dentro del voto completo (re-evaluación) y en el voto ligero.
 *  - `FormularioVerificacion`: el voto ligero de las observaciones MENORES;
 *    no repite los 11 bloques.
 *  - `MarcasRegistradas`: lo que marcó quien mira, ya emitido su voto.
 */
import { useMemo, useState, useTransition } from "react";
import {
  registrarVerificacionAction,
  type VotoRegistrado,
} from "@/lib/evaluaciones/actions";
import {
  MIN_CARACTERES_RESPUESTA,
  sugerirVotoVerificacion,
  type MarcaVerificacion,
  type ObservacionActa,
  type TipoRonda,
} from "@/lib/reevaluacion/reglas";
import { useToast } from "@/components/ui/toast";
import { Spinner } from "@/components/ui/spinner";

/** Lo que la página entrega al formulario de voto sobre la ronda en curso. */
export type VerificacionRonda = {
  tipoRonda: TipoRonda;
  oficio: string | null;
  observaciones: ObservacionActa[];
  /** Respuesta del investigador por número de observación. */
  respuestas: Record<number, string>;
  /** Lo que marcó quien mira (vacío si aún no vota). */
  marcasPropias: MarcaVerificacion[];
};

type Progreso = { emitidos: number; decisivos: number; total: number };

export type EstadoMarcas = Record<
  number,
  { atendida: boolean | null; comentario: string }
>;

export function marcasIniciales(observaciones: ObservacionActa[]): EstadoMarcas {
  const estado: EstadoMarcas = {};
  for (const o of observaciones) estado[o.numero] = { atendida: null, comentario: "" };
  return estado;
}

/** Las marcas ya decididas, en el formato que espera el servidor. */
export function aMarcas(
  estado: EstadoMarcas,
  observaciones: ObservacionActa[],
): MarcaVerificacion[] {
  const marcas: MarcaVerificacion[] = [];
  for (const o of observaciones) {
    const m = estado[o.numero];
    if (!m || m.atendida === null) continue;
    marcas.push({
      numero: o.numero,
      atendida: m.atendida,
      comentario: m.comentario.trim() || null,
    });
  }
  return marcas;
}

/** Primer pendiente que impide registrar la verificación (null si no hay). */
export function errorMarcas(
  estado: EstadoMarcas,
  observaciones: ObservacionActa[],
): string | null {
  const sinMarcar = observaciones
    .filter((o) => estado[o.numero]?.atendida == null)
    .map((o) => o.numero);
  if (sinMarcar.length > 0) {
    return `Indica si se atendió la observación ${sinMarcar.join(", ")}.`;
  }
  for (const o of observaciones) {
    const m = estado[o.numero];
    if (m.atendida === false && m.comentario.trim().length < MIN_CARACTERES_RESPUESTA) {
      return `Explica qué falta en la observación ${o.numero} (mínimo ${MIN_CARACTERES_RESPUESTA} caracteres).`;
    }
  }
  return null;
}

export function CamposVerificacion({
  verificacion,
  estado,
  onCambio,
  deshabilitado = false,
}: {
  verificacion: VerificacionRonda;
  estado: EstadoMarcas;
  onCambio: (estado: EstadoMarcas) => void;
  deshabilitado?: boolean;
}) {
  function cambiar(
    numero: number,
    cambio: Partial<{ atendida: boolean | null; comentario: string }>,
  ) {
    onCambio({ ...estado, [numero]: { ...estado[numero], ...cambio } });
  }

  return (
    <ol className="mt-3 space-y-3">
      {verificacion.observaciones.map((o) => {
        const marca = estado[o.numero] ?? { atendida: null, comentario: "" };
        const respuesta = (verificacion.respuestas[o.numero] ?? "").trim();
        const grupo = `verificacion-observacion-${o.numero}`;
        return (
          <li key={o.numero} className="rounded-md border border-ink-150 bg-white p-4">
            <p className="text-sm leading-relaxed text-ink-800">
              <span className="font-semibold text-ink-900">
                Observación {o.numero}.
              </span>{" "}
              {o.texto}
            </p>
            <p className="mt-2 whitespace-pre-line rounded-md bg-bg-1 px-3 py-2 text-sm leading-relaxed text-ink-700">
              <span className="font-medium text-ink-900">
                Respuesta del investigador:
              </span>{" "}
              {respuesta || "Sin respuesta registrada."}
            </p>
            <fieldset className="mt-3" disabled={deshabilitado}>
              <legend className="sr-only">
                ¿Quedó atendida la observación {o.numero}?
              </legend>
              <div className="flex flex-wrap gap-2">
                <OpcionMarca
                  nombre={grupo}
                  etiqueta="Atendida"
                  activa={marca.atendida === true}
                  tono="bg-good-soft text-good"
                  onElegir={() => cambiar(o.numero, { atendida: true })}
                />
                <OpcionMarca
                  nombre={grupo}
                  etiqueta="No atendida"
                  activa={marca.atendida === false}
                  tono="bg-warn-soft text-warn"
                  onElegir={() => cambiar(o.numero, { atendida: false })}
                />
              </div>
            </fieldset>
            {marca.atendida === false && (
              <div className="mt-3">
                <label
                  htmlFor={`${grupo}-comentario`}
                  className="block text-xs font-medium text-ink-700"
                >
                  ¿Qué falta? (obligatorio)
                </label>
                <textarea
                  id={`${grupo}-comentario`}
                  value={marca.comentario}
                  onChange={(e) => cambiar(o.numero, { comentario: e.target.value })}
                  disabled={deshabilitado}
                  rows={2}
                  maxLength={2000}
                  placeholder="Describe qué sigue pendiente para que el investigador pueda atenderlo."
                  className="mt-1 block w-full rounded-md border border-ink-200 bg-white px-3 py-2 text-sm"
                />
              </div>
            )}
          </li>
        );
      })}
    </ol>
  );
}

function OpcionMarca({
  nombre,
  etiqueta,
  activa,
  tono,
  onElegir,
}: {
  nombre: string;
  etiqueta: string;
  activa: boolean;
  tono: string;
  onElegir: () => void;
}) {
  return (
    <label
      className={`inline-flex cursor-pointer items-center gap-2 rounded-md border px-3 py-2 text-xs font-medium transition ${
        activa
          ? `${tono} border-transparent ring-2 ring-[var(--accent)]`
          : "border-ink-200 bg-white text-ink-600 hover:border-ink-300"
      }`}
    >
      <input
        type="radio"
        name={nombre}
        checked={activa}
        onChange={onElegir}
        className="sr-only"
      />
      {etiqueta}
    </label>
  );
}

const ETIQUETA_CONFORMIDAD = {
  aprobar: "Conforme: las observaciones quedaron atendidas",
  aprobar_con_observaciones: "Persisten observaciones",
} as const;

type Conformidad = keyof typeof ETIQUETA_CONFORMIDAD;

export function FormularioVerificacion({
  protocoloId,
  verificacion,
  progreso,
  onRegistrado,
  pie,
}: {
  protocoloId: string;
  verificacion: VerificacionRonda;
  progreso: Progreso;
  /** Se llama con el voto ya guardado (constancia y aviso los da quien llama). */
  onRegistrado: (v: VotoRegistrado) => void;
  pie: React.ReactNode;
}) {
  const toast = useToast();
  const [pending, startTransition] = useTransition();
  const [estado, setEstado] = useState<EstadoMarcas>(() =>
    marcasIniciales(verificacion.observaciones),
  );
  const [conformidadManual, setConformidadManual] = useState<Conformidad | null>(null);
  const [comentario, setComentario] = useState("");
  const [confirmando, setConfirmando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const marcas = useMemo(
    () => aMarcas(estado, verificacion.observaciones),
    [estado, verificacion.observaciones],
  );
  const pendientes = marcas.filter((m) => !m.atendida).length;
  const todasMarcadas = marcas.length === verificacion.observaciones.length;
  // Con alguna observación sin atender no cabe la conformidad plena.
  const conformidad: Conformidad =
    pendientes > 0
      ? "aprobar_con_observaciones"
      : (conformidadManual ?? sugerirVotoVerificacion(marcas));

  const problema = useMemo<string | null>(() => {
    const faltaMarca = errorMarcas(estado, verificacion.observaciones);
    if (faltaMarca) return faltaMarca;
    if (
      conformidad === "aprobar_con_observaciones" &&
      pendientes === 0 &&
      comentario.trim().length < MIN_CARACTERES_RESPUESTA
    ) {
      return "Indica qué observación persiste (márcala como «No atendida») o explícalo en el comentario.";
    }
    return null;
  }, [estado, verificacion.observaciones, conformidad, pendientes, comentario]);

  function registrar() {
    if (problema) {
      setError(problema);
      setConfirmando(false);
      return;
    }
    setError(null);
    startTransition(async () => {
      const res = await registrarVerificacionAction({
        protocoloId,
        voto: conformidad,
        comentarioGlobal: comentario.trim() || null,
        marcas,
      });
      if (!res.ok) {
        setError(res.error);
        setConfirmando(false);
        toast.error("No se registró tu verificación", res.error);
        return;
      }
      if (res.data) onRegistrado(res.data);
    });
  }

  return (
    <section className="card p-6">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-display-2">Verificar observaciones</h2>
        <span className="text-xs text-ink-500">
          {progreso.emitidos} de {progreso.total} miembros han votado
        </span>
      </div>
      <p className="mt-2 text-sm leading-relaxed text-ink-700">
        El investigador envió sus correcciones a las observaciones menores
        {verificacion.oficio ? (
          <>
            {" "}
            del oficio <strong>{verificacion.oficio}</strong>
          </>
        ) : null}
        . Indica, para cada una, si quedó atendida en la versión corregida de
        los documentos. No es necesario repetir la evaluación de los 11 bloques.
      </p>

      <CamposVerificacion
        verificacion={verificacion}
        estado={estado}
        onCambio={setEstado}
        deshabilitado={pending}
      />

      <div className="mt-5 rounded-md border border-ink-150 bg-ink-50 px-4 py-4">
        <span className="text-eyebrow text-ink-500">Tu conformidad</span>
        <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
          {(Object.keys(ETIQUETA_CONFORMIDAD) as Conformidad[]).map((opcion) => {
            const activa = conformidad === opcion;
            const bloqueada = opcion === "aprobar" && pendientes > 0;
            return (
              <button
                key={opcion}
                type="button"
                onClick={() => setConformidadManual(opcion)}
                disabled={bloqueada || pending}
                aria-pressed={activa}
                className={`rounded-md border px-3 py-2 text-left text-xs font-medium transition disabled:cursor-not-allowed disabled:opacity-50 ${
                  activa
                    ? `${opcion === "aprobar" ? "bg-good-soft text-good" : "bg-warn-soft text-warn"} border-transparent ring-2 ring-[var(--accent)]`
                    : "border-ink-200 bg-white text-ink-600 hover:border-ink-300"
                }`}
              >
                {ETIQUETA_CONFORMIDAD[opcion]}
              </button>
            );
          })}
        </div>
        <p className="mt-2 text-xs text-ink-500">
          {pendientes > 0
            ? "Marcaste observaciones como no atendidas: tu conformidad queda como «Persisten observaciones»."
            : todasMarcadas
              ? "Marcaste todas como atendidas. Si aun así consideras que algo persiste, elígelo y explícalo en el comentario."
              : "Se sugiere según lo que marques en cada observación."}
        </p>
      </div>

      <div className="mt-5">
        <label
          htmlFor="verificacion-comentario"
          className="block text-sm font-medium text-ink-800"
        >
          Comentario (opcional)
        </label>
        <textarea
          id="verificacion-comentario"
          value={comentario}
          onChange={(e) => setComentario(e.target.value)}
          disabled={pending}
          rows={3}
          maxLength={2000}
          placeholder="Algo que Presidencia deba considerar al emitir el acta…"
          className="mt-2 block w-full rounded-md border border-ink-200 bg-white px-3 py-2 text-sm"
        />
        <p className="mt-1 text-xs text-ink-500">{comentario.length}/2000 caracteres</p>
      </div>

      {error && (
        <div
          role="alert"
          className="mt-4 rounded-md border border-bad/30 bg-bad-soft px-4 py-3 text-sm text-bad"
        >
          {error}
        </div>
      )}
      {!error && problema && (
        <div className="mt-4 rounded-md border border-warn/30 bg-warn-soft px-4 py-3 text-xs text-warn">
          {problema}
        </div>
      )}

      <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-ink-150 pt-5">
        <p className="max-w-md text-xs text-ink-500">
          Tu verificación será <strong>inmutable</strong> una vez registrada.
          Revísala bien antes de confirmar.
        </p>
        {!confirmando ? (
          <button
            type="button"
            onClick={() => setConfirmando(true)}
            disabled={problema != null}
            className="btn-primary px-5 disabled:cursor-not-allowed"
          >
            Registrar verificación
          </button>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm text-ink-700">
              ¿Confirmas «<strong>{ETIQUETA_CONFORMIDAD[conformidad]}</strong>»?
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
              onClick={registrar}
              disabled={pending}
              aria-busy={pending}
              className="btn-primary"
            >
              {pending && <Spinner />}
              {pending ? "Registrando…" : "Sí, confirmar"}
            </button>
          </div>
        )}
      </div>

      {pie}
    </section>
  );
}

/** Lo que marcó quien mira, una vez emitido su voto (solo lectura). */
export function MarcasRegistradas({ verificacion }: { verificacion: VerificacionRonda }) {
  if (verificacion.marcasPropias.length === 0) return null;
  const porNumero = new Map(verificacion.marcasPropias.map((m) => [m.numero, m]));
  return (
    <>
      <h3 className="mt-6 text-sm font-semibold text-ink-800">
        Tu verificación por observación
      </h3>
      <ol className="mt-3 space-y-2">
        {verificacion.observaciones.map((o) => {
          const marca = porNumero.get(o.numero);
          return (
            <li
              key={o.numero}
              className="rounded-md border border-ink-150 bg-white px-4 py-3 text-sm"
            >
              <div className="flex items-start justify-between gap-3">
                <p className="leading-relaxed text-ink-800">
                  <span className="font-semibold text-ink-900">{o.numero}.</span>{" "}
                  {o.texto}
                </p>
                {marca && (
                  <span
                    className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-medium ${
                      marca.atendida
                        ? "bg-good-soft text-good"
                        : "bg-warn-soft text-warn"
                    }`}
                  >
                    {marca.atendida ? "Atendida" : "No atendida"}
                  </span>
                )}
              </div>
              {marca && !marca.atendida && marca.comentario && (
                <p className="mt-2 text-xs leading-relaxed text-ink-600">
                  <span className="font-medium">Qué falta: </span>
                  {marca.comentario}
                </p>
              )}
            </li>
          );
        })}
      </ol>
    </>
  );
}
