"use client";

import { useState, useTransition } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { AlertTriangle, Check, Sparkles, X } from "lucide-react";
import {
  ETIQUETAS_AREA,
  ETIQUETAS_TIPO_INV,
  ETIQUETAS_RIESGO,
  DESCRIPCION_RIESGO,
  ETIQUETAS_DOCUMENTO,
  DESCRIPCION_DOCUMENTO,
  TIPOS_DOCUMENTO,
  documentosObligatorios,
  type TipoDocumento,
} from "@/lib/protocolos/schemas";
import {
  guardarDatosBasicosAction,
  guardarDatosClinicosAction,
  agregarCoInvestigadorAction,
  eliminarCoInvestigadorAction,
  subirDocumentoAction,
  eliminarDocumentoAction,
  enviarProtocoloAction,
  enviarCorreccionesMenoresAction,
  eliminarBorradorAction,
} from "@/lib/protocolos/actions";
import {
  estaEnCorreccion,
  rondaEnPreparacion,
  type ObservacionActa,
} from "@/lib/reevaluacion/reglas";
import {
  FormularioRespuestasObservaciones,
  motivoBloqueoEnvio,
  type EstadoRespuestas,
} from "@/components/protocolos/formulario-respuestas-observaciones";
import { useToast } from "@/components/ui/toast";
import { Aviso } from "@/components/ui/aviso";
import { Spinner } from "@/components/ui/spinner";
import type {
  ProtocoloCompleto,
  CoInvestigadorRow,
  DocumentoRow,
  ResultadoExtraccion,
  CampoExtraido,
} from "@/lib/protocolos/queries";

type Paso = 1 | 2 | 3 | 4 | 5;

const PASOS: { num: Paso; titulo: string; descripcion: string }[] = [
  { num: 1, titulo: "Datos del proyecto", descripcion: "Título, área y riesgo" },
  { num: 2, titulo: "Detalles clínicos", descripcion: "Objetivos, criterios, método" },
  { num: 3, titulo: "Equipo", descripcion: "Co-investigadores" },
  { num: 4, titulo: "Documentos", descripcion: "7 documentos del paquete" },
  { num: 5, titulo: "Revisar y enviar", descripcion: "Confirmación final" },
];

type WizardProps = {
  protocolo: ProtocoloCompleto;
  coInvestigadores: CoInvestigadorRow[];
  documentos: DocumentoRow[];
  /** Versiones de rondas anteriores ya sustituidas (se conservan). */
  documentosHistorial?: DocumentoRow[];
  extraccion: ResultadoExtraccion | null;
  aviso: string | null;
  /**
   * En corrección: observaciones del acta y lo ya respondido. Null si no
   * aplica (borrador, acta sin observaciones o migración 028 pendiente).
   */
  observacionesPorResponder?: ObservacionesPorResponder | null;
};

type ObservacionesPorResponder = {
  oficio: string | null;
  observaciones: ObservacionActa[];
  respuestas: { numero: number; respuesta: string }[];
};

/** Avisos que llegan por la URL al entrar al asistente (resultado de la IA). */
const AVISOS_ENTRADA: Record<
  string,
  { tono: "info" | "error"; titulo: string; texto: string }
> = {
  ia_completada: {
    tono: "info",
    titulo: "La IA pre-llenó los campos",
    texto:
      "Revisa cada paso y corrige lo que veas necesario antes de enviar.",
  },
  ia_error: {
    tono: "error",
    titulo: "La extracción con IA falló",
    texto: "Puedes llenar los campos manualmente.",
  },
  extraccion_fallida: {
    tono: "error",
    titulo: "No pudimos leer el texto del archivo",
    texto: "Llena el formulario manualmente.",
  },
};

export function ProtocoloWizard({
  protocolo,
  coInvestigadores,
  documentos,
  documentosHistorial = [],
  extraccion,
  aviso,
  observacionesPorResponder = null,
}: WizardProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const pasoUrl = Number(searchParams.get("paso") ?? 1);
  const paso: Paso = [1, 2, 3, 4, 5].includes(pasoUrl) ? pasoUrl as Paso : 1;
  function setPaso(siguiente: Paso) {
    const params = new URLSearchParams(searchParams.toString());
    params.set("paso", String(siguiente));
    window.history.replaceState(null, "", `?${params.toString()}`);
  }
  const toast = useToast();
  const [pending, startTransition] = useTransition();
  /** Tipo de documento cuya subida está en curso (para girar solo ese botón). */
  const [subiendo, setSubiendo] = useState<string | null>(null);
  const camposIA = extraccion?.campos ?? {};
  const avisoEntrada = aviso ? AVISOS_ENTRADA[aviso] : undefined;

  // Modo corrección: el investigador atiende un acta con observaciones y
  // prepara la versión de la ronda siguiente.
  const enCorreccion = estaEnCorreccion(protocolo.estado);
  const rondaPrep = rondaEnPreparacion(protocolo.estado, protocolo.ronda_actual ?? 1);
  const esMenores = protocolo.estado === "aprobado_con_observaciones";

  return (
    <div className="space-y-6">
      <header className="flex items-start justify-between">
        <div>
          <p className="text-eyebrow text-ink-500">
            {protocolo.clave ? `Protocolo ${protocolo.clave}` : "Nuevo protocolo"} ·{" "}
            {protocolo.estado === "borrador"
              ? "Borrador"
              : esMenores
                ? `Correcciones a observaciones menores · ronda ${rondaPrep}`
                : `Versión corregida · ronda ${rondaPrep}`}
            {extraccion && (
              <span className="ml-2 inline-flex items-center rounded-full bg-accent/10 px-2 py-0.5 text-xs text-accent">
                Pre-llenado por IA
              </span>
            )}
          </p>
          <h1 className="text-display-1 mt-1 line-clamp-2">{protocolo.titulo}</h1>
        </div>
        {/* Solo un borrador puede eliminarse: lo ya sometido es expediente. */}
        {protocolo.estado === "borrador" && (
          <BotonEliminarBorrador protocoloId={protocolo.id} />
        )}
      </header>

      {enCorreccion && (
        <Aviso
          tono="info"
          titulo={
            esMenores
              ? "Estás atendiendo observaciones menores"
              : "Estás preparando la versión corregida"
          }
          acciones={
            <Link href={`/protocolo/${protocolo.id}`} className="btn-secondary">
              Ver observaciones del acta
            </Link>
          }
        >
          Corrige lo que señaló el comité y, en el paso 4, sube la versión
          corregida de los documentos que cambien. Los documentos que el comité
          ya evaluó se conservan en el expediente; no necesitas volver a subir
          los que no cambian.
        </Aviso>
      )}

      <Stepper paso={paso} onClick={(p) => setPaso(p)} />

      {avisoEntrada && (
        <Aviso tono={avisoEntrada.tono} titulo={avisoEntrada.titulo}>
          {avisoEntrada.texto}
        </Aviso>
      )}

      {extraccion?.alertas && extraccion.alertas.length > 0 && paso === 1 && (
        <div className="rounded-md border border-warn/20 bg-warn-soft px-4 py-3 text-sm text-warn">
          <strong>Alertas de la IA al analizar tu protocolo:</strong>
          <ul className="mt-1 list-disc pl-5">
            {extraccion.alertas.map((a, i) => (
              <li key={i}>{a}</li>
            ))}
          </ul>
        </div>
      )}

      <div className="card p-8">
        {/* Cada paso entra con suavidad. Los pasos 1 y 2 permanecen montados
            (conservan lo capturado); al dejar de estar ocultos, la animación
            se reinicia sola. */}
        <div hidden={paso !== 1} className="animate-fade-in-up">
          <PasoDatosBasicos
            protocolo={protocolo}
            camposIA={camposIA}
            pending={pending}
            onGuardar={(payload) => {
              startTransition(async () => {
                const res = await guardarDatosBasicosAction(protocolo.id, payload);
                if (res.ok) {
                  toast.exito("Datos del proyecto guardados");
                  setPaso(2);
                } else {
                  toast.error("No se guardaron los datos del proyecto", res.error);
                }
              });
            }}
          />
        </div>

        <div hidden={paso !== 2} className="animate-fade-in-up">
          <PasoDatosClinicos
            protocolo={protocolo}
            camposIA={camposIA}
            pending={pending}
            onGuardar={(payload) => {
              startTransition(async () => {
                const res = await guardarDatosClinicosAction(protocolo.id, payload);
                if (res.ok) {
                  toast.exito("Detalles clínicos guardados");
                  setPaso(3);
                } else {
                  toast.error("No se guardaron los detalles clínicos", res.error);
                }
              });
            }}
          />
        </div>

        {paso === 3 && (
          <div className="animate-fade-in-up">
          <PasoCoInvestigadores
            coInvestigadores={coInvestigadores}
            pending={pending}
            onAgregar={(payload) => {
              startTransition(async () => {
                const res = await agregarCoInvestigadorAction(protocolo.id, payload);
                if (res.ok) {
                  toast.exito(
                    "Co-investigador agregado",
                    `${payload.nombre} ${payload.apellido_paterno}`.trim(),
                  );
                } else {
                  toast.error("No se agregó el co-investigador", res.error);
                }
              });
            }}
            onEliminar={(coInvId) => {
              startTransition(async () => {
                const res = await eliminarCoInvestigadorAction(protocolo.id, coInvId);
                if (res.ok) {
                  toast.exito("Co-investigador eliminado");
                } else {
                  toast.error("No se eliminó el co-investigador", res.error);
                }
              });
            }}
          />
          </div>
        )}

        {paso === 4 && (
          <div className="animate-fade-in-up">
          <PasoDocumentos
            protocolo={protocolo}
            documentos={documentos}
            documentosHistorial={documentosHistorial}
            enCorreccion={enCorreccion}
            rondaPrep={rondaPrep}
            pending={pending}
            subiendo={subiendo}
            onSubir={(tipo, file, etiqueta) => {
              const formData = new FormData();
              formData.append("tipo_documento_id", tipo);
              formData.append("archivo", file);
              if (etiqueta) formData.append("etiqueta", etiqueta);
              setSubiendo(tipo);
              startTransition(async () => {
                const res = await subirDocumentoAction(protocolo.id, formData);
                setSubiendo(null);
                if (res.ok) {
                  toast.exito(
                    enCorreccion ? "Versión corregida guardada" : "Documento subido",
                    `${etiqueta || ETIQUETAS_DOCUMENTO[tipo]} · ${file.name}`,
                  );
                } else {
                  toast.error("No se subió el documento", res.error);
                }
              });
            }}
            onEliminar={(documentoId) => {
              startTransition(async () => {
                const res = await eliminarDocumentoAction(protocolo.id, documentoId);
                if (res.ok) {
                  toast.exito(
                    enCorreccion ? "Versión nueva retirada" : "Documento eliminado",
                    enCorreccion
                      ? "Sigue vigente la versión que el comité ya evaluó."
                      : undefined,
                  );
                } else {
                  toast.error("No se eliminó el documento", res.error);
                }
              });
            }}
          />
          </div>
        )}

        {paso === 5 && (
          <div className="animate-fade-in-up">
          <PasoRevisarEnviar
            protocolo={protocolo}
            coInvestigadores={coInvestigadores}
            documentos={documentos}
            pending={pending}
            enCorreccion={enCorreccion}
            esMenores={esMenores}
            rondaPrep={rondaPrep}
            observacionesPorResponder={observacionesPorResponder}
            onEnviar={() => {
              startTransition(async () => {
                // Las observaciones menores tienen su propio carril; antes este
                // botón respondía con un error que mandaba a buscar otro botón.
                const res = esMenores
                  ? await enviarCorreccionesMenoresAction(protocolo.id)
                  : await enviarProtocoloAction(protocolo.id);
                if (res.ok) {
                  toast.exito(
                    enCorreccion
                      ? "Correcciones enviadas al CEICS"
                      : "Protocolo enviado al CEICS",
                    "Te enviamos un acuse de recibo por correo.",
                  );
                  router.push(`/protocolo/${protocolo.id}?enviado=1`);
                } else {
                  toast.error(
                    enCorreccion
                      ? "No se enviaron las correcciones"
                      : "No se envió el protocolo",
                    res.error,
                  );
                }
              });
            }}
            onIr={(p) => setPaso(p)}
          />
          </div>
        )}
      </div>

      <Navegacion paso={paso} onCambiar={setPaso} />
    </div>
  );
}

// =============================================================
// Componentes generales
// =============================================================

function Stepper({ paso, onClick }: { paso: Paso; onClick: (p: Paso) => void }) {
  return (
    <ol className="grid grid-cols-5 gap-2">
      {PASOS.map((p) => {
        const completo = p.num < paso;
        const activo = p.num === paso;
        return (
          <li key={p.num}>
            <button
              onClick={() => onClick(p.num)}
              aria-current={activo ? "step" : undefined}
              className={`w-full rounded-md border px-2 py-3 text-left transition duration-200 ease-suave active:scale-[0.98] ${
                activo
                  ? "border-accent bg-white shadow-sm"
                  : completo
                    ? "border-good/40 bg-good-soft hover:border-good/70"
                    : "border-ink-200 bg-white hover:border-ink-300"
              }`}
            >
              <div className="flex items-center gap-2">
                <span
                  className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-xs font-semibold transition-colors duration-200 ease-suave ${
                    activo
                      ? "bg-accent text-white"
                      : completo
                        ? "bg-good text-white"
                        : "bg-ink-100 text-ink-500"
                  }`}
                >
                  {completo ? <Check aria-label="Completado" size={12} strokeWidth={3} /> : p.num}
                </span>
                <span
                  className={`text-xs font-medium ${
                    activo ? "text-ink-900" : "text-ink-600"
                  }`}
                >
                  {p.titulo}
                </span>
              </div>
              <div className="ml-7 mt-0.5 text-[10px] text-ink-400">{p.descripcion}</div>
            </button>
          </li>
        );
      })}
    </ol>
  );
}

function Navegacion({ paso, onCambiar }: { paso: Paso; onCambiar: (p: Paso) => void }) {
  return (
    <div className="flex items-center justify-between">
      <button
        onClick={() => onCambiar(Math.max(1, paso - 1) as Paso)}
        disabled={paso === 1}
        className="btn-secondary disabled:opacity-30"
      >
        ← Anterior
      </button>
      <div className="text-xs text-ink-400">Paso {paso} de 5</div>
      <button
        onClick={() => onCambiar(Math.min(5, paso + 1) as Paso)}
        disabled={paso === 5}
        className="btn-secondary disabled:opacity-30"
      >
        Siguiente →
      </button>
    </div>
  );
}

function BotonEliminarBorrador({ protocoloId }: { protocoloId: string }) {
  const router = useRouter();
  const toast = useToast();
  const [pending, startTransition] = useTransition();
  const [confirmando, setConfirmando] = useState(false);

  if (!confirmando) {
    return (
      <button
        type="button"
        onClick={() => setConfirmando(true)}
        className="text-xs text-ink-400 hover:text-bad"
      >
        Eliminar borrador
      </button>
    );
  }

  return (
    <div className="flex animate-fade-in flex-col items-end gap-2 text-xs">
      <span className="max-w-[16rem] text-right text-ink-600">
        Se eliminarán el borrador y sus documentos. No se puede deshacer.
      </span>
      <div className="flex items-center gap-3">
        <button
          type="button"
          disabled={pending}
          aria-busy={pending}
          onClick={() => {
            startTransition(async () => {
              const res = await eliminarBorradorAction(protocoloId);
              if (res.ok) {
                toast.exito("Borrador eliminado");
                router.push("/dashboard");
              } else {
                setConfirmando(false);
                toast.error("No se eliminó el borrador", res.error);
              }
            });
          }}
          className="inline-flex items-center gap-1.5 font-semibold text-bad hover:underline disabled:opacity-50"
        >
          {pending && <Spinner className="h-3 w-3" />}
          {pending ? "Eliminando…" : "Sí, eliminar"}
        </button>
        <button
          type="button"
          disabled={pending}
          onClick={() => setConfirmando(false)}
          className="font-medium text-ink-500 hover:underline disabled:opacity-50"
        >
          Cancelar
        </button>
      </div>
    </div>
  );
}

/** Badge visual que muestra si un campo viene de IA y con qué confianza. */
function BadgeIA({ campo }: { campo: CampoExtraido | undefined }) {
  if (!campo) return null;
  const config = {
    alta: { color: "bg-accent/10 text-[var(--accent)]", Icono: Sparkles, label: "IA" },
    media: { color: "bg-warn-soft text-warn", Icono: AlertTriangle, label: "IA · revisar" },
    baja: { color: "bg-bad-soft text-bad", Icono: AlertTriangle, label: "IA · poca confianza" },
  }[campo.confianza];
  const Icono = config.Icono;

  return (
    <span
      title={campo.fuente ? `Extraído de: "${campo.fuente.slice(0, 200)}"` : "Extraído por IA"}
      className={`ml-2 inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium ${config.color}`}
    >
      <Icono aria-hidden size={11} /> {config.label}
    </span>
  );
}

function Checkbox({
  label,
  checked,
  onChange,
  hint,
  badge,
}: {
  label: string;
  checked: boolean;
  onChange: (v: boolean) => void;
  hint?: string;
  badge?: React.ReactNode;
}) {
  return (
    <label className="flex items-start gap-2">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="mt-1"
      />
      <span className="flex-1">
        <span className="text-ink-900">{label}</span>
        {badge}
        {hint && <span className="ml-2 text-xs text-ink-500">{hint}</span>}
      </span>
    </label>
  );
}

// =============================================================
// Paso 1: Datos básicos
// =============================================================

function PasoDatosBasicos({
  protocolo,
  camposIA,
  pending,
  onGuardar,
}: {
  protocolo: ProtocoloCompleto;
  camposIA: Record<string, CampoExtraido>;
  pending: boolean;
  onGuardar: (payload: Record<string, unknown>) => void;
}) {
  const [form, setForm] = useState({
    titulo: protocolo.titulo.startsWith("Protocolo sin título") ? "" : protocolo.titulo,
    resumen: protocolo.resumen ?? "",
    area_conocimiento_id: protocolo.area_conocimiento_id ?? 3,
    tipo_investigacion_id: protocolo.tipo_investigacion_id ?? "clinica",
    clasificacion_riesgo: protocolo.clasificacion_riesgo ?? "riesgo_minimo",
    involucra_humanos: protocolo.involucra_humanos,
    involucra_menores: protocolo.involucra_menores,
    involucra_datos_geneticos: protocolo.involucra_datos_geneticos,
    involucra_medicamento: protocolo.involucra_medicamento,
    solicita_dispensa_consentimiento: protocolo.solicita_dispensa_consentimiento,
  });

  function update<K extends keyof typeof form>(key: K, value: (typeof form)[K]) {
    setForm((prev) => ({ ...prev, [key]: value }));
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onGuardar(form);
      }}
      className="space-y-6"
    >
      <div>
        <h2 className="text-display-2">1. Datos del proyecto</h2>
        <p className="mt-1 text-sm text-ink-500">
          Este título debe coincidir literalmente con el de la carta al Presidente, la carta de
          delegación y el formato de protocolo.
        </p>
      </div>

      <div>
        <label htmlFor="titulo" className="mb-1 block text-sm font-medium text-ink-700">
          Título del protocolo <span className="text-bad">*</span>
          <BadgeIA campo={camposIA.titulo} />
        </label>
        <textarea
          id="titulo"
          rows={2}
          required
          minLength={20}
          maxLength={300}
          value={form.titulo}
          onChange={(e) => update("titulo", e.target.value)}
          className="input-field"
          placeholder="Ej: Prevalencia de hipertensión arterial en adultos mayores del Hospital Civil de Oriente"
        />
        <p className="mt-1 text-xs text-ink-400">{form.titulo.length} / 300 caracteres</p>
      </div>

      <div>
        <label htmlFor="resumen" className="mb-1 block text-sm font-medium text-ink-700">
          Resumen ejecutivo <span className="text-bad">*</span>
          <BadgeIA campo={camposIA.resumen} />
        </label>
        <textarea
          id="resumen"
          rows={5}
          required
          minLength={100}
          maxLength={3000}
          value={form.resumen}
          onChange={(e) => update("resumen", e.target.value)}
          className="input-field"
          placeholder="Describe brevemente el objetivo, método y resultados esperados (100–3000 caracteres)."
        />
        <p className="mt-1 text-xs text-ink-400">{form.resumen.length} / 3000 caracteres</p>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <div>
          <label htmlFor="area" className="mb-1 block text-sm font-medium text-ink-700">
            Área de conocimiento (SECIHTI) <span className="text-bad">*</span>
            <BadgeIA campo={camposIA.area_conocimiento_id} />
          </label>
          <select
            id="area"
            value={form.area_conocimiento_id}
            onChange={(e) => update("area_conocimiento_id", Number(e.target.value))}
            className="input-field"
          >
            {Object.entries(ETIQUETAS_AREA).map(([id, nombre]) => (
              <option key={id} value={id}>
                {nombre}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor="tipo" className="mb-1 block text-sm font-medium text-ink-700">
            Tipo de investigación <span className="text-bad">*</span>
            <BadgeIA campo={camposIA.tipo_investigacion_id} />
          </label>
          <select
            id="tipo"
            value={form.tipo_investigacion_id}
            onChange={(e) =>
              update(
                "tipo_investigacion_id",
                e.target.value as typeof form.tipo_investigacion_id,
              )
            }
            className="input-field"
          >
            {Object.entries(ETIQUETAS_TIPO_INV).map(([id, nombre]) => (
              <option key={id} value={id}>
                {nombre}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div>
        <label className="mb-2 block text-sm font-medium text-ink-700">
          Clasificación de riesgo (NOM-012-SSA3 / Art. 17 Reglamento){" "}
          <span className="text-bad">*</span>
          <BadgeIA campo={camposIA.clasificacion_riesgo} />
        </label>
        <div className="space-y-2">
          {(["sin_riesgo", "riesgo_minimo", "riesgo_mayor_minimo"] as const).map((nivel) => (
            <label
              key={nivel}
              className={`flex cursor-pointer items-start gap-3 rounded-md border p-3 ${
                form.clasificacion_riesgo === nivel
                  ? "border-[var(--accent)] bg-accent/5"
                  : "border-ink-200"
              }`}
            >
              <input
                type="radio"
                name="riesgo"
                value={nivel}
                checked={form.clasificacion_riesgo === nivel}
                onChange={() => update("clasificacion_riesgo", nivel)}
                className="mt-1"
              />
              <div>
                <div className="text-sm font-medium text-ink-900">{ETIQUETAS_RIESGO[nivel]}</div>
                <div className="text-xs text-ink-500">{DESCRIPCION_RIESGO[nivel]}</div>
              </div>
            </label>
          ))}
        </div>
      </div>

      <fieldset>
        <legend className="mb-2 text-sm font-medium text-ink-700">
          Características del estudio
        </legend>
        <div className="space-y-2 text-sm">
          <Checkbox
            label="Involucra sujetos humanos"
            checked={form.involucra_humanos}
            onChange={(v) => update("involucra_humanos", v)}
            hint="Activa la obligatoriedad del consentimiento informado."
            badge={<BadgeIA campo={camposIA.involucra_humanos} />}
          />
          {form.involucra_humanos && (
            <div className="ml-6 border-l-2 border-ink-200 pl-3">
              <Checkbox
                label="Solicito dispensa del consentimiento informado"
                checked={form.solicita_dispensa_consentimiento}
                onChange={(v) => update("solicita_dispensa_consentimiento", v)}
                hint="Para estudios retrospectivos o con datos secundarios/anonimizados. El consentimiento deja de ser obligatorio; explica la justificación de la dispensa en la Carta dirigida al Presidente. El comité decidirá si la concede."
              />
            </div>
          )}
          <Checkbox
            label="Involucra menores de edad (población pediátrica)"
            checked={form.involucra_menores}
            onChange={(v) => update("involucra_menores", v)}
            hint="Activa la obligatoriedad de la carta de asentimiento."
            badge={<BadgeIA campo={camposIA.involucra_menores} />}
          />
          <Checkbox
            label="Involucra muestras o datos genéticos"
            checked={form.involucra_datos_geneticos}
            onChange={(v) => update("involucra_datos_geneticos", v)}
            badge={<BadgeIA campo={camposIA.involucra_datos_geneticos} />}
          />
          <Checkbox
            label="Involucra administración de medicamento o producto de investigación"
            checked={form.involucra_medicamento}
            onChange={(v) => update("involucra_medicamento", v)}
            badge={<BadgeIA campo={camposIA.involucra_medicamento} />}
          />
        </div>
      </fieldset>

      <div className="flex justify-end">
        <button type="submit" disabled={pending} className="btn-primary">
          {pending ? "Guardando..." : "Guardar y continuar →"}
        </button>
      </div>
    </form>
  );
}

// =============================================================
// Paso 2: Detalles clínicos
// =============================================================

function PasoDatosClinicos({
  protocolo,
  camposIA,
  pending,
  onGuardar,
}: {
  protocolo: ProtocoloCompleto;
  camposIA: Record<string, CampoExtraido>;
  pending: boolean;
  onGuardar: (payload: Record<string, unknown>) => void;
}) {
  const [form, setForm] = useState({
    objetivo_general: protocolo.objetivo_general ?? "",
    objetivos_especificos:
      protocolo.objetivos_especificos.length > 0 ? protocolo.objetivos_especificos : [""],
    criterios_inclusion:
      protocolo.criterios_inclusion.length > 0 ? protocolo.criterios_inclusion : [""],
    criterios_exclusion:
      protocolo.criterios_exclusion.length > 0 ? protocolo.criterios_exclusion : [""],
    metodologia: protocolo.metodologia ?? "",
    cronograma:
      protocolo.cronograma.length > 0 ? protocolo.cronograma : [{ etapa: "", inicio: "", fin: "" }],
  });

  function setListItem(
    key: "objetivos_especificos" | "criterios_inclusion" | "criterios_exclusion",
    idx: number,
    value: string,
  ) {
    setForm((prev) => ({
      ...prev,
      [key]: prev[key].map((v, i) => (i === idx ? value : v)),
    }));
  }

  function addToList(
    key: "objetivos_especificos" | "criterios_inclusion" | "criterios_exclusion",
  ) {
    setForm((prev) => ({ ...prev, [key]: [...prev[key], ""] }));
  }

  function removeFromList(
    key: "objetivos_especificos" | "criterios_inclusion" | "criterios_exclusion",
    idx: number,
  ) {
    setForm((prev) => ({
      ...prev,
      [key]: prev[key].filter((_, i) => i !== idx),
    }));
  }

  function setCronoItem(
    idx: number,
    campo: "etapa" | "inicio" | "fin",
    value: string,
  ) {
    setForm((prev) => ({
      ...prev,
      cronograma: prev.cronograma.map((c, i) => (i === idx ? { ...c, [campo]: value } : c)),
    }));
  }

  function addCronoItem() {
    setForm((prev) => ({
      ...prev,
      cronograma: [...prev.cronograma, { etapa: "", inicio: "", fin: "" }],
    }));
  }

  function removeCronoItem(idx: number) {
    setForm((prev) => ({
      ...prev,
      cronograma: prev.cronograma.filter((_, i) => i !== idx),
    }));
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        // Limpiar items vacíos antes de mandar
        const payload = {
          objetivo_general: form.objetivo_general,
          objetivos_especificos: form.objetivos_especificos.map((s) => s.trim()).filter(Boolean),
          criterios_inclusion: form.criterios_inclusion.map((s) => s.trim()).filter(Boolean),
          criterios_exclusion: form.criterios_exclusion.map((s) => s.trim()).filter(Boolean),
          metodologia: form.metodologia,
          cronograma: form.cronograma.filter((c) => c.etapa.trim().length > 0),
        };
        onGuardar(payload);
      }}
      className="space-y-6"
    >
      <div>
        <h2 className="text-display-2">2. Detalles clínicos</h2>
        <p className="mt-1 text-sm text-ink-500">
          Objetivos, criterios y metodología que aparecerán en el dictamen del comité.
        </p>
      </div>

      <div>
        <label htmlFor="obj_gral" className="mb-1 block text-sm font-medium text-ink-700">
          Objetivo general <span className="text-bad">*</span>
          <BadgeIA campo={camposIA.objetivo_general} />
        </label>
        <textarea
          id="obj_gral"
          rows={3}
          required
          minLength={30}
          maxLength={2000}
          value={form.objetivo_general}
          onChange={(e) => setForm({ ...form, objetivo_general: e.target.value })}
          className="input-field"
          placeholder="Verbo en infinitivo + objeto + finalidad medible."
        />
      </div>

      <ListaDinamica
        label="Objetivos específicos"
        badge={<BadgeIA campo={camposIA.objetivos_especificos} />}
        placeholder="Ej: Determinar la prevalencia de..."
        items={form.objetivos_especificos}
        onChange={(idx, v) => setListItem("objetivos_especificos", idx, v)}
        onAdd={() => addToList("objetivos_especificos")}
        onRemove={(idx) => removeFromList("objetivos_especificos", idx)}
        required
      />

      <ListaDinamica
        label="Criterios de inclusión"
        badge={<BadgeIA campo={camposIA.criterios_inclusion} />}
        placeholder="Ej: Pacientes mayores de 18 años con diagnóstico de..."
        items={form.criterios_inclusion}
        onChange={(idx, v) => setListItem("criterios_inclusion", idx, v)}
        onAdd={() => addToList("criterios_inclusion")}
        onRemove={(idx) => removeFromList("criterios_inclusion", idx)}
        required
      />

      <ListaDinamica
        label="Criterios de exclusión"
        badge={<BadgeIA campo={camposIA.criterios_exclusion} />}
        placeholder="Ej: Embarazo, enfermedad oncológica activa..."
        items={form.criterios_exclusion}
        onChange={(idx, v) => setListItem("criterios_exclusion", idx, v)}
        onAdd={() => addToList("criterios_exclusion")}
        onRemove={(idx) => removeFromList("criterios_exclusion", idx)}
        required
      />

      <div>
        <label htmlFor="metodo" className="mb-1 block text-sm font-medium text-ink-700">
          Metodología y técnica de recolección de datos <span className="text-bad">*</span>
          <BadgeIA campo={camposIA.metodologia} />
        </label>
        <textarea
          id="metodo"
          rows={5}
          required
          minLength={50}
          maxLength={5000}
          value={form.metodologia}
          onChange={(e) => setForm({ ...form, metodologia: e.target.value })}
          className="input-field"
          placeholder="Tipo de estudio, técnica de muestreo, instrumentos, procedimientos..."
        />
      </div>

      <div>
        <label className="mb-2 block text-sm font-medium text-ink-700">
          Cronograma de actividades
          <BadgeIA campo={camposIA.cronograma} />
        </label>
        <div className="space-y-2">
          {form.cronograma.map((c, idx) => (
            <div key={idx} className="grid grid-cols-1 gap-2 md:grid-cols-[1fr_auto_auto_auto]">
              <input
                placeholder="Etapa o actividad"
                value={c.etapa}
                onChange={(e) => setCronoItem(idx, "etapa", e.target.value)}
                className="input-field"
              />
              <input
                type="month"
                placeholder="Inicio"
                value={c.inicio ?? ""}
                onChange={(e) => setCronoItem(idx, "inicio", e.target.value)}
                className="input-field"
              />
              <input
                type="month"
                placeholder="Fin"
                value={c.fin ?? ""}
                onChange={(e) => setCronoItem(idx, "fin", e.target.value)}
                className="input-field"
              />
              <button
                type="button"
                onClick={() => removeCronoItem(idx)}
                className="text-xs text-bad hover:underline"
                disabled={form.cronograma.length === 1}
              >
                Quitar
              </button>
            </div>
          ))}
          <button
            type="button"
            onClick={addCronoItem}
            className="text-xs font-medium text-[var(--accent)] hover:underline"
          >
            + Agregar etapa
          </button>
        </div>
      </div>

      <div className="flex justify-end">
        <button type="submit" disabled={pending} className="btn-primary">
          {pending ? "Guardando..." : "Guardar y continuar →"}
        </button>
      </div>
    </form>
  );
}

function ListaDinamica({
  label,
  badge,
  placeholder,
  items,
  onChange,
  onAdd,
  onRemove,
  required,
}: {
  label: string;
  badge?: React.ReactNode;
  placeholder: string;
  items: string[];
  onChange: (idx: number, value: string) => void;
  onAdd: () => void;
  onRemove: (idx: number) => void;
  required?: boolean;
}) {
  return (
    <div>
      <label className="mb-2 block text-sm font-medium text-ink-700">
        {label} {required && <span className="text-bad">*</span>}
        {badge}
      </label>
      <div className="space-y-2">
        {items.map((item, idx) => (
          <div key={idx} className="flex gap-2">
            <span className="mt-2 w-6 shrink-0 text-xs text-ink-400">{idx + 1}.</span>
            <input
              value={item}
              onChange={(e) => onChange(idx, e.target.value)}
              placeholder={placeholder}
              className="input-field flex-1"
            />
            <button
              type="button"
              onClick={() => onRemove(idx)}
              disabled={items.length === 1}
              className="text-xs text-bad hover:underline disabled:opacity-30"
            >
              Quitar
            </button>
          </div>
        ))}
        <button
          type="button"
          onClick={onAdd}
          className="ml-8 text-xs font-medium text-[var(--accent)] hover:underline"
        >
          + Agregar
        </button>
      </div>
    </div>
  );
}

// =============================================================
// Paso 3: Co-investigadores
// =============================================================

function PasoCoInvestigadores({
  coInvestigadores,
  pending,
  onAgregar,
  onEliminar,
}: {
  coInvestigadores: CoInvestigadorRow[];
  pending: boolean;
  onAgregar: (payload: Record<string, unknown>) => void;
  onEliminar: (coInvId: string) => void;
}) {
  const [form, setForm] = useState({
    nombre: "",
    apellido_paterno: "",
    apellido_materno: "",
    adscripcion: "",
    email: "",
  });

  function reset() {
    setForm({
      nombre: "",
      apellido_paterno: "",
      apellido_materno: "",
      adscripcion: "",
      email: "",
    });
  }

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-display-2">3. Equipo de investigación</h2>
        <p className="mt-1 text-sm text-ink-500">
          Lista a los co-investigadores que participan en el estudio. El IP eres tú y no necesitas
          agregarte aquí. Si trabajas solo/a, puedes saltar este paso.
        </p>
      </div>

      {coInvestigadores.length > 0 && (
        <div className="rounded-md border border-ink-200 bg-white">
          <table className="w-full text-sm">
            <thead className="bg-ink-50 text-left text-xs uppercase tracking-wide text-ink-500">
              <tr>
                <th className="px-4 py-2">#</th>
                <th className="px-4 py-2">Nombre</th>
                <th className="px-4 py-2">Adscripción</th>
                <th className="px-4 py-2">Correo</th>
                <th className="px-4 py-2"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-ink-100">
              {coInvestigadores.map((c, idx) => (
                <tr key={c.id}>
                  <td className="px-4 py-3 text-ink-500">{idx + 1}</td>
                  <td className="px-4 py-3 text-ink-900">
                    {c.nombre} {c.apellido_paterno} {c.apellido_materno ?? ""}
                  </td>
                  <td className="px-4 py-3 text-ink-700">{c.adscripcion ?? "—"}</td>
                  <td className="px-4 py-3 text-ink-700">{c.email ?? "—"}</td>
                  <td className="px-4 py-3 text-right">
                    <button
                      onClick={() => onEliminar(c.id)}
                      disabled={pending}
                      className="text-xs text-bad hover:underline disabled:opacity-50"
                    >
                      Eliminar
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <form
        onSubmit={(e) => {
          e.preventDefault();
          onAgregar(form);
          reset();
        }}
        className="card border border-dashed border-ink-300 bg-ink-50 p-5"
      >
        <h3 className="font-medium text-ink-900">Agregar co-investigador</h3>
        <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-3">
          <input
            required
            minLength={2}
            placeholder="Nombre(s)"
            value={form.nombre}
            onChange={(e) => setForm({ ...form, nombre: e.target.value })}
            className="input-field"
          />
          <input
            required
            minLength={2}
            placeholder="Apellido paterno"
            value={form.apellido_paterno}
            onChange={(e) => setForm({ ...form, apellido_paterno: e.target.value })}
            className="input-field"
          />
          <input
            placeholder="Apellido materno (opcional)"
            value={form.apellido_materno}
            onChange={(e) => setForm({ ...form, apellido_materno: e.target.value })}
            className="input-field"
          />
          <input
            required
            minLength={2}
            placeholder="Adscripción institucional"
            value={form.adscripcion}
            onChange={(e) => setForm({ ...form, adscripcion: e.target.value })}
            className="input-field md:col-span-2"
          />
          <input
            type="email"
            placeholder="Correo (opcional)"
            value={form.email}
            onChange={(e) => setForm({ ...form, email: e.target.value })}
            className="input-field"
          />
        </div>
        <div className="mt-3 flex justify-end">
          <button type="submit" disabled={pending} className="btn-primary">
            {pending ? "Agregando..." : "Agregar al equipo"}
          </button>
        </div>
      </form>
    </div>
  );
}

// =============================================================
// Paso 4: Documentos
// =============================================================

const ACEPTA_ARCHIVOS =
  ".pdf,.doc,.docx,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document";

function PasoDocumentos({
  protocolo,
  documentos,
  documentosHistorial,
  enCorreccion,
  rondaPrep,
  pending,
  subiendo,
  onSubir,
  onEliminar,
}: {
  protocolo: ProtocoloCompleto;
  documentos: DocumentoRow[];
  documentosHistorial: DocumentoRow[];
  /** El investigador corrige tras un acta con observaciones. */
  enCorreccion: boolean;
  /** Ronda a la que pertenece lo que se suba ahora. */
  rondaPrep: number;
  pending: boolean;
  subiendo: string | null;
  onSubir: (tipo: TipoDocumento, file: File, etiqueta?: string) => void;
  onEliminar: (documentoId: string) => void;
}) {
  const subidosPorTipo = new Map(documentos.map((d) => [d.tipo_documento_id, d]));
  // Versión inmediata anterior de cada tipo (el historial viene de más
  // reciente a más antiguo).
  const anteriorPorTipo = new Map<string, DocumentoRow>();
  for (const d of documentosHistorial) {
    if (!anteriorPorTipo.has(d.tipo_documento_id)) {
      anteriorPorTipo.set(d.tipo_documento_id, d);
    }
  }
  const anexos = documentos.filter((d) => d.tipo_documento_id === "anexo");
  const obligatorios = documentosObligatorios({
    tipo_investigacion_id: protocolo.tipo_investigacion_id ?? "clinica",
    involucra_humanos: protocolo.involucra_humanos,
    involucra_menores: protocolo.involucra_menores,
    solicita_dispensa_consentimiento: protocolo.solicita_dispensa_consentimiento,
  });

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-display-2">4. Documentos del protocolo</h2>
        {enCorreccion ? (
          <p className="mt-1 text-sm text-ink-500">
            Sube la <strong>versión corregida</strong> de los documentos que
            cambien (PDF o Word, máx. 25 MB). La versión que el comité ya evaluó
            se conserva en el expediente como historial; los documentos que no
            cambian no necesitan volver a subirse.
          </p>
        ) : (
          <p className="mt-1 text-sm text-ink-500">
            Sube cada documento en formato PDF o Word (máx. 25 MB). Los marcados con asterisco son
            obligatorios según las características que indicaste en el paso 1.
          </p>
        )}
      </div>

      <div className="space-y-3">
        {TIPOS_DOCUMENTO.map((tipo) => {
          const subido = subidosPorTipo.get(tipo);
          const esObligatorio = obligatorios.includes(tipo);
          const notaNoObligatorio =
            tipo === "consentimiento" &&
            protocolo.involucra_humanos &&
            protocolo.solicita_dispensa_consentimiento
              ? "(dispensa solicitada)"
              : undefined;
          return (
            <DocumentoRowComp
              key={tipo}
              tipo={tipo}
              subido={subido}
              anterior={anteriorPorTipo.get(tipo)}
              esObligatorio={esObligatorio}
              notaNoObligatorio={notaNoObligatorio}
              enCorreccion={enCorreccion}
              rondaPrep={rondaPrep}
              pending={pending}
              subiendo={subiendo === tipo}
              onSubir={onSubir}
              onEliminar={onEliminar}
            />
          );
        })}
      </div>

      <AnexosSection
        anexos={anexos}
        enCorreccion={enCorreccion}
        rondaPrep={rondaPrep}
        pending={pending}
        subiendo={subiendo === "anexo"}
        onSubir={onSubir}
        onEliminar={onEliminar}
      />
    </div>
  );
}

function AnexosSection({
  anexos,
  enCorreccion,
  rondaPrep,
  pending,
  subiendo,
  onSubir,
  onEliminar,
}: {
  anexos: DocumentoRow[];
  enCorreccion: boolean;
  rondaPrep: number;
  pending: boolean;
  subiendo: boolean;
  onSubir: (tipo: TipoDocumento, file: File, etiqueta?: string) => void;
  onEliminar: (id: string) => void;
}) {
  const [etiqueta, setEtiqueta] = useState("");
  return (
    <div className="rounded-md border border-ink-200 bg-ink-50 p-4">
      <div className="text-sm font-medium text-ink-900">Anexos (opcional)</div>
      <p className="mt-1 text-xs text-ink-500">
        Documentos de apoyo adicionales (p.ej. carta de autorización del sitio,
        oficios, formatos). Puedes subir varios. La IA los leerá e identificará
        junto con el resto del paquete; ponle una etiqueta para que se reconozcan.
      </p>

      {anexos.length > 0 && (
        <ul className="mt-3 space-y-2">
          {anexos.map((a) => {
            // Un anexo de una ronda ya evaluada es parte del expediente.
            const deEstaRonda = !enCorreccion || a.ronda === rondaPrep;
            return (
              <li
                key={a.id}
                className="flex items-center justify-between gap-3 rounded border border-ink-200 bg-white px-3 py-2"
              >
                <div className="min-w-0">
                  <div className="truncate text-sm text-ink-900">
                    {a.etiqueta || "Anexo"}
                    {enCorreccion && deEstaRonda && (
                      <span className="ml-2 rounded-full bg-good-soft px-2 py-0.5 text-[11px] font-medium text-good">
                        Nuevo · ronda {rondaPrep}
                      </span>
                    )}
                  </div>
                  <div className="truncate font-mono text-xs text-ink-500">
                    {a.nombre_original} · {(a.tamano_bytes / 1024 / 1024).toFixed(2)} MB
                  </div>
                </div>
                {deEstaRonda ? (
                  <button
                    type="button"
                    onClick={() => onEliminar(a.id)}
                    disabled={pending}
                    className="shrink-0 text-xs text-bad hover:underline disabled:opacity-50"
                  >
                    {enCorreccion ? "Quitar" : "Eliminar"}
                  </button>
                ) : (
                  <span className="shrink-0 text-xs text-ink-400">
                    Evaluado en ronda {a.ronda}
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      )}

      <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center">
        <input
          type="text"
          value={etiqueta}
          onChange={(e) => setEtiqueta(e.target.value)}
          placeholder="Etiqueta (ej. Carta de autorización del sitio)"
          disabled={pending}
          className="flex-1 rounded-md border border-ink-300 bg-white px-3 py-2 text-sm text-ink-900 placeholder:text-ink-400 disabled:opacity-50"
        />
        <BotonArchivo
          etiqueta="+ Agregar anexo"
          subiendo={subiendo}
          deshabilitado={pending}
          onArchivo={(file) => {
            onSubir("anexo", file, etiqueta.trim() || undefined);
            setEtiqueta("");
          }}
        />
      </div>
    </div>
  );
}

/** Botón de selección de archivo con indicador de subida. */
function BotonArchivo({
  etiqueta,
  subiendo,
  deshabilitado,
  onArchivo,
}: {
  etiqueta: string;
  subiendo: boolean;
  deshabilitado: boolean;
  onArchivo: (file: File) => void;
}) {
  return (
    <label
      aria-busy={subiendo}
      className={`btn-secondary whitespace-nowrap text-xs ${
        deshabilitado ? "pointer-events-none opacity-50" : "cursor-pointer"
      }`}
    >
      {subiendo && <Spinner className="h-3.5 w-3.5" />}
      {subiendo ? "Subiendo…" : etiqueta}
      <input
        type="file"
        accept={ACEPTA_ARCHIVOS}
        hidden
        disabled={deshabilitado}
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) onArchivo(file);
          e.target.value = "";
        }}
      />
    </label>
  );
}

function DocumentoRowComp({
  tipo,
  subido,
  anterior,
  esObligatorio,
  notaNoObligatorio,
  enCorreccion,
  rondaPrep,
  pending,
  subiendo,
  onSubir,
  onEliminar,
}: {
  tipo: TipoDocumento;
  subido: DocumentoRow | undefined;
  /** Versión anterior conservada (solo si la vigente la sustituyó). */
  anterior: DocumentoRow | undefined;
  esObligatorio: boolean;
  notaNoObligatorio?: string;
  enCorreccion: boolean;
  rondaPrep: number;
  pending: boolean;
  subiendo: boolean;
  onSubir: (tipo: TipoDocumento, file: File) => void;
  onEliminar: (id: string) => void;
}) {
  // En corrección: ¿la versión vigente ya es la corregida (de esta ronda)?
  const esVersionNueva = enCorreccion && !!subido && subido.ronda === rondaPrep;
  // Vigente de una ronda anterior: el comité ya la evaluó → no se borra.
  const yaEvaluado = enCorreccion && !!subido && !esVersionNueva;

  return (
    <div
      className={`rounded-md border p-4 transition ${
        subido
          ? "border-good/40 bg-good-soft/30"
          : esObligatorio
            ? "border-ink-300 bg-white"
            : "border-ink-200 bg-ink-50"
      }`}
    >
      <div className="flex items-start justify-between gap-4">
        <div className="flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`flex h-5 w-5 items-center justify-center rounded-full text-xs ${
                subido
                  ? "bg-good text-white"
                  : esObligatorio
                    ? "bg-ink-200 text-ink-500"
                    : "bg-ink-100 text-ink-400"
              }`}
            >
              {subido ? <Check aria-label="Cargado" size={12} strokeWidth={3} /> : "·"}
            </span>
            <div className="text-sm font-medium text-ink-900">
              {ETIQUETAS_DOCUMENTO[tipo]}
              {esObligatorio && <span className="ml-1 text-bad">*</span>}
              {!esObligatorio && (
                <span className="ml-2 text-xs font-normal text-ink-400">
                  {notaNoObligatorio ?? "(no aplica)"}
                </span>
              )}
            </div>
            {esVersionNueva && (
              <span className="rounded-full bg-good-soft px-2 py-0.5 text-[11px] font-medium text-good">
                Versión corregida · ronda {rondaPrep}
              </span>
            )}
            {yaEvaluado && subido && (
              <span className="rounded-full bg-ink-100 px-2 py-0.5 text-[11px] font-medium text-ink-600">
                Evaluado en ronda {subido.ronda}
              </span>
            )}
          </div>
          <p className="ml-7 mt-1 text-xs text-ink-500">{DESCRIPCION_DOCUMENTO[tipo]}</p>
          {subido && (
            <div className="ml-7 mt-2 flex items-center gap-3 text-xs text-ink-600">
              <span className="font-mono">{subido.nombre_original}</span>
              <span className="text-ink-400">
                {(subido.tamano_bytes / 1024 / 1024).toFixed(2)} MB
              </span>
            </div>
          )}
          {esVersionNueva && anterior && (
            <p className="ml-7 mt-1 text-xs text-ink-500">
              Se conserva la versión anterior:{" "}
              <a
                href={`/api/documentos/${anterior.id}`}
                target="_blank"
                rel="noopener noreferrer"
                className="font-mono text-accent hover:underline"
              >
                {anterior.nombre_original}
              </a>{" "}
              (ronda {anterior.ronda}).
            </p>
          )}
        </div>

        <div className="flex shrink-0 flex-col items-end gap-2">
          {!subido && (
            <BotonArchivo
              etiqueta="Subir archivo"
              subiendo={subiendo}
              deshabilitado={pending}
              onArchivo={(file) => onSubir(tipo, file)}
            />
          )}
          {subido && yaEvaluado && (
            <BotonArchivo
              etiqueta="Subir versión corregida"
              subiendo={subiendo}
              deshabilitado={pending}
              onArchivo={(file) => onSubir(tipo, file)}
            />
          )}
          {subido && !yaEvaluado && (
            <>
              <BotonArchivo
                etiqueta="Reemplazar"
                subiendo={subiendo}
                deshabilitado={pending}
                onArchivo={(file) => onSubir(tipo, file)}
              />
              <button
                type="button"
                onClick={() => onEliminar(subido.id)}
                disabled={pending}
                className="text-xs text-bad hover:underline disabled:opacity-50"
              >
                {esVersionNueva ? "Quitar versión nueva" : "Eliminar"}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

// =============================================================
// Paso 5: Revisar y enviar
// =============================================================

function PasoRevisarEnviar({
  protocolo,
  coInvestigadores,
  documentos,
  pending,
  enCorreccion,
  esMenores,
  rondaPrep,
  observacionesPorResponder,
  onEnviar,
  onIr,
}: {
  protocolo: ProtocoloCompleto;
  coInvestigadores: CoInvestigadorRow[];
  documentos: DocumentoRow[];
  pending: boolean;
  enCorreccion: boolean;
  esMenores: boolean;
  rondaPrep: number;
  observacionesPorResponder: ObservacionesPorResponder | null;
  onEnviar: () => void;
  onIr: (p: Paso) => void;
}) {
  // Confirmación dentro de la página (antes: cuadro confirm() del navegador).
  const [confirmando, setConfirmando] = useState(false);
  // Respuestas a las observaciones del acta: obligatorias para enviar.
  const [estadoRespuestas, setEstadoRespuestas] = useState<EstadoRespuestas | null>(
    null,
  );
  const bloqueoRespuestas = observacionesPorResponder
    ? motivoBloqueoEnvio(estadoRespuestas)
    : null;
  const hayVersionNueva = documentos.some((d) => d.ronda === rondaPrep);
  const obligatorios = documentosObligatorios({
    tipo_investigacion_id: protocolo.tipo_investigacion_id ?? "clinica",
    involucra_humanos: protocolo.involucra_humanos,
    involucra_menores: protocolo.involucra_menores,
    solicita_dispensa_consentimiento: protocolo.solicita_dispensa_consentimiento,
  });
  const subidos = new Set(documentos.map((d) => d.tipo_documento_id));
  const faltantes = obligatorios.filter((t) => !subidos.has(t));

  const datosCompletos =
    protocolo.titulo &&
    !protocolo.titulo.startsWith("Protocolo sin título") &&
    protocolo.resumen &&
    protocolo.resumen.length >= 100 &&
    protocolo.area_conocimiento_id &&
    protocolo.tipo_investigacion_id &&
    protocolo.clasificacion_riesgo;

  const clinicosCompletos =
    protocolo.objetivo_general &&
    protocolo.objetivo_general.length >= 30 &&
    protocolo.objetivos_especificos.length > 0 &&
    protocolo.criterios_inclusion.length > 0 &&
    protocolo.criterios_exclusion.length > 0 &&
    protocolo.metodologia &&
    protocolo.metodologia.length >= 50;

  const todoListo = datosCompletos && clinicosCompletos && faltantes.length === 0;

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-display-2">
          {enCorreccion ? "5. Revisar y enviar correcciones" : "5. Revisar y enviar"}
        </h2>
        <p className="mt-1 text-sm text-ink-500">
          {enCorreccion
            ? esMenores
              ? "Confirma que atendiste cada observación del acta. Al enviar, el CEICS revisará tus correcciones y emitirá el acta final."
              : `Confirma que atendiste cada observación del acta. Al enviar inicia la ronda ${rondaPrep}: el comité evaluará de nuevo el protocolo con la versión corregida.`
            : "Confirma que toda la información es correcta antes de enviar al CEICS. Después del envío, el protocolo entrará en evaluación y no podrás editarlo."}
        </p>
      </div>

      <section className="space-y-2">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-ink-700">Datos del proyecto</h3>
          <button onClick={() => onIr(1)} className="text-xs text-accent hover:underline">
            Editar
          </button>
        </div>
        <dl className="grid grid-cols-1 gap-x-6 gap-y-2 rounded-md border border-ink-200 bg-white p-4 text-sm md:grid-cols-2">
          <Dato label="Título" value={protocolo.titulo} />
          <Dato
            label="Área"
            value={
              protocolo.area_conocimiento_id ? ETIQUETAS_AREA[protocolo.area_conocimiento_id] : "—"
            }
          />
          <Dato
            label="Tipo"
            value={
              protocolo.tipo_investigacion_id
                ? ETIQUETAS_TIPO_INV[
                    protocolo.tipo_investigacion_id as keyof typeof ETIQUETAS_TIPO_INV
                  ]
                : "—"
            }
          />
          <Dato
            label="Riesgo"
            value={
              protocolo.clasificacion_riesgo ? ETIQUETAS_RIESGO[protocolo.clasificacion_riesgo] : "—"
            }
          />
        </dl>
      </section>

      <section className="space-y-2">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-ink-700">Detalles clínicos</h3>
          <button onClick={() => onIr(2)} className="text-xs text-accent hover:underline">
            Editar
          </button>
        </div>
        <div className="rounded-md border border-ink-200 bg-white p-4 text-sm">
          {clinicosCompletos ? (
            <>
              <p className="text-ink-700">
                {protocolo.objetivos_especificos.length} objetivo
                {protocolo.objetivos_especificos.length === 1 ? "" : "s"} específico
                {protocolo.objetivos_especificos.length === 1 ? "" : "s"} ·{" "}
                {protocolo.criterios_inclusion.length} inclusión ·{" "}
                {protocolo.criterios_exclusion.length} exclusión ·{" "}
                {protocolo.cronograma.length} etapa{protocolo.cronograma.length === 1 ? "" : "s"}
              </p>
              <p className="mt-2 line-clamp-2 text-ink-500">
                Obj. general: {protocolo.objetivo_general}
              </p>
            </>
          ) : (
            <p className="text-bad">Faltan datos clínicos por capturar.</p>
          )}
        </div>
      </section>

      <section className="space-y-2">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-ink-700">
            Equipo ({coInvestigadores.length} co-investigador
            {coInvestigadores.length === 1 ? "" : "es"})
          </h3>
          <button onClick={() => onIr(3)} className="text-xs text-accent hover:underline">
            Editar
          </button>
        </div>
        <div className="rounded-md border border-ink-200 bg-white p-4 text-sm">
          {coInvestigadores.length === 0 ? (
            <p className="text-ink-500">Sin co-investigadores.</p>
          ) : (
            <ul className="space-y-1">
              {coInvestigadores.map((c) => (
                <li key={c.id} className="text-ink-700">
                  {c.nombre} {c.apellido_paterno} {c.apellido_materno ?? ""} ·{" "}
                  <span className="text-ink-500">{c.adscripcion}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      <section className="space-y-2">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-ink-700">
            Documentos ({documentos.length} subido{documentos.length === 1 ? "" : "s"})
          </h3>
          <button onClick={() => onIr(4)} className="text-xs text-accent hover:underline">
            Editar
          </button>
        </div>
        <ul className="rounded-md border border-ink-200 bg-white p-4 text-sm">
          {obligatorios.map((tipo) => {
            const ok = subidos.has(tipo);
            return (
              <li key={tipo} className="flex items-center gap-2 py-1">
                {ok ? (
                  <Check aria-label="Cargado" size={14} className="shrink-0 text-good" />
                ) : (
                  <X aria-label="Falta" size={14} className="shrink-0 text-bad" />
                )}
                <span className={ok ? "text-ink-700" : "text-bad"}>
                  {ETIQUETAS_DOCUMENTO[tipo]}
                </span>
              </li>
            );
          })}
        </ul>
        {protocolo.involucra_humanos &&
          protocolo.solicita_dispensa_consentimiento && (
            <p className="text-xs text-ink-500">
              Solicitaste <strong>dispensa del consentimiento informado</strong>;
              por eso no es obligatorio. Recuerda justificarla en la Carta dirigida
              al Presidente — el comité decidirá si la concede.
            </p>
          )}
      </section>

      {!todoListo && (
        <div className="rounded-md border border-warn/20 bg-warn-soft px-4 py-3 text-sm text-warn">
          {!datosCompletos && <div>Faltan datos en el paso 1.</div>}
          {!clinicosCompletos && <div>Faltan datos clínicos en el paso 2.</div>}
          {faltantes.length > 0 && (
            <div>
              Faltan documentos obligatorios:{" "}
              {faltantes.map((t) => ETIQUETAS_DOCUMENTO[t]).join(", ")}
            </div>
          )}
        </div>
      )}

      {observacionesPorResponder && (
        <section className="rounded-md border border-ink-200 bg-white p-4">
          <FormularioRespuestasObservaciones
            protocoloId={protocolo.id}
            oficio={observacionesPorResponder.oficio}
            observaciones={observacionesPorResponder.observaciones}
            respuestasIniciales={observacionesPorResponder.respuestas}
            onEstado={setEstadoRespuestas}
          />
        </section>
      )}

      {todoListo && bloqueoRespuestas && (
        <div className="rounded-md border border-warn/20 bg-warn-soft px-4 py-3 text-sm text-warn">
          {bloqueoRespuestas}
        </div>
      )}

      {enCorreccion && todoListo && !hayVersionNueva && (
        <Aviso tono="info" titulo="No has subido ninguna versión corregida">
          Si las observaciones del acta pedían cambios en algún documento, súbelo
          en el paso 4 antes de enviar. Si solo cambiaste datos capturados en
          los pasos 1 a 3, puedes continuar.
        </Aviso>
      )}

      {confirmando ? (
        <Aviso
          tono="aviso"
          titulo={
            enCorreccion
              ? "¿Enviar tus correcciones al CEICS?"
              : "¿Enviar el protocolo al CEICS?"
          }
          acciones={
            <>
              <button
                type="button"
                onClick={onEnviar}
                disabled={pending}
                aria-busy={pending}
                className="btn-primary"
              >
                {pending && <Spinner />}
                {pending ? "Enviando…" : "Sí, enviar"}
              </button>
              <button
                type="button"
                onClick={() => setConfirmando(false)}
                disabled={pending}
                className="btn-secondary"
              >
                Seguir revisando
              </button>
            </>
          }
        >
          Una vez enviado, el protocolo entra en evaluación del CEICS y ya no
          podrás editarlo. Se avisará por correo al comité y recibirás un acuse.
        </Aviso>
      ) : (
        <div className="flex justify-end gap-3">
          <Link href="/dashboard" className="btn-secondary">
            Guardar y volver a Mis protocolos
          </Link>
          <button
            type="button"
            onClick={() => setConfirmando(true)}
            disabled={pending || !todoListo || bloqueoRespuestas != null}
            className="btn-primary"
          >
            {enCorreccion ? "Enviar correcciones al CEICS →" : "Enviar al CEICS →"}
          </button>
        </div>
      )}
    </div>
  );
}

function Dato({ label, value }: { label: string; value: string | null | undefined }) {
  return (
    <div>
      <dt className="text-xs uppercase tracking-wide text-ink-400">{label}</dt>
      <dd className="mt-0.5 text-ink-900">{value || "—"}</dd>
    </div>
  );
}
