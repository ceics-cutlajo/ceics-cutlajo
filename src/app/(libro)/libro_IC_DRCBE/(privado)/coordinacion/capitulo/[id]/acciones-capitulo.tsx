"use client";

/**
 * Acciones de la coordinación sobre un capítulo: editar sus datos, cargar o
 * quitar una versión del PDF, agregar o retirar revisores y reabrir una
 * revisión emitida por error.
 */
import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Upload } from "lucide-react";
import {
  asignarAction,
  validarMenoresAction,
  eliminarCapituloAction,
  guardarCapituloAction,
  quitarAsignacionAction,
  quitarVersionAction,
  reabrirRevisionAction,
} from "@/lib/libro/coordinacion-actions";
import { RUTA_LIBRO } from "@/lib/libro/rutas";
import { Aviso } from "@/components/ui/aviso";
import { Spinner } from "@/components/ui/spinner";
import { useToast } from "@/components/ui/toast";
import { subirPdfCapitulo } from "../../../../_ui/subir-pdf";

const etiqueta = "mb-1 block text-sm font-medium text-ink-700";

export function FormularioCapitulo({
  capituloId,
  numero,
  titulo,
  autores,
}: {
  capituloId: string;
  numero: number;
  titulo: string;
  autores: string;
}) {
  const toast = useToast();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function onSubmit(formData: FormData) {
    setError(null);
    startTransition(async () => {
      const r = await guardarCapituloAction({
        capituloId,
        numero: Number(formData.get("numero")),
        titulo: String(formData.get("titulo") ?? ""),
        autores: String(formData.get("autores") ?? ""),
      });
      if (r.ok) toast.exito("Datos del capítulo guardados");
      else setError(r.error);
    });
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit(new FormData(e.currentTarget));
      }}
      className="space-y-4"
    >
      {error && <Aviso tono="error">{error}</Aviso>}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-[7rem_1fr]">
        <div>
          <label htmlFor="numero" className={etiqueta}>
            Número
          </label>
          <input
            id="numero"
            name="numero"
            type="number"
            min={0}
            max={999}
            required
            defaultValue={numero}
            className="input-field"
          />
        </div>
        <div>
          <label htmlFor="titulo" className={etiqueta}>
            Título
          </label>
          <input
            id="titulo"
            name="titulo"
            maxLength={300}
            defaultValue={titulo}
            className="input-field"
          />
        </div>
      </div>
      <div>
        <label htmlFor="autores" className={etiqueta}>
          Autores <span className="font-normal text-ink-400">(solo para la coordinación)</span>
        </label>
        <input
          id="autores"
          name="autores"
          maxLength={600}
          defaultValue={autores}
          className="input-field"
        />
      </div>
      <button type="submit" disabled={pending} aria-busy={pending} className="btn-secondary">
        {pending && <Spinner />}
        {pending ? "Guardando…" : "Guardar datos"}
      </button>
    </form>
  );
}

export function SubirVersion({
  numero,
  titulo,
  hayVersiones,
}: {
  numero: number;
  titulo: string;
  hayVersiones: boolean;
}) {
  const toast = useToast();
  const router = useRouter();
  const entrada = useRef<HTMLInputElement>(null);
  const [subiendo, setSubiendo] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function elegir(e: React.ChangeEvent<HTMLInputElement>) {
    const archivo = e.target.files?.[0];
    e.target.value = "";
    if (!archivo) return;
    setError(null);
    setSubiendo(true);
    const r = await subirPdfCapitulo({ archivo, numero, titulo });
    setSubiendo(false);
    if (r.ok) {
      toast.exito("Archivo cargado", `Quedó como versión ${r.version}.`);
      router.refresh();
    } else {
      setError(r.error);
    }
  }

  return (
    <div className="space-y-3">
      {error && <Aviso tono="error">{error}</Aviso>}
      <input
        ref={entrada}
        type="file"
        accept="application/pdf,.pdf"
        className="sr-only"
        aria-label="PDF del capítulo"
        onChange={elegir}
      />
      <button
        type="button"
        onClick={() => entrada.current?.click()}
        disabled={subiendo}
        aria-busy={subiendo}
        className="btn-secondary"
      >
        {subiendo ? <Spinner /> : <Upload aria-hidden="true" size={16} />}
        {subiendo
          ? "Cargando el archivo…"
          : hayVersiones
            ? "Cargar una versión nueva (PDF)"
            : "Cargar el PDF"}
      </button>
    </div>
  );
}

export function BotonQuitarVersion({
  versionId,
  version,
}: {
  versionId: string;
  version: number;
}) {
  const toast = useToast();
  const [pending, startTransition] = useTransition();
  const [confirmando, setConfirmando] = useState(false);

  if (!confirmando) {
    return (
      <button type="button" onClick={() => setConfirmando(true)} className="btn-ghost">
        Quitar
      </button>
    );
  }
  return (
    <span className="inline-flex items-center gap-2 text-sm">
      <span className="text-ink-600">¿Quitar la versión {version}?</span>
      <button
        type="button"
        disabled={pending}
        className="btn-secondary"
        onClick={() =>
          startTransition(async () => {
            const r = await quitarVersionAction({ versionId });
            if (r.ok) toast.exito("Versión quitada");
            else toast.error("No se quitó la versión", r.error);
            setConfirmando(false);
          })
        }
      >
        {pending && <Spinner />}
        Sí, quitar
      </button>
      <button
        type="button"
        disabled={pending}
        className="btn-ghost"
        onClick={() => setConfirmando(false)}
      >
        No
      </button>
    </span>
  );
}

export function BotonEliminarCapitulo({
  capituloId,
  numero,
  conTodo = false,
}: {
  capituloId: string;
  numero: number;
  /** Capítulo de prueba que ya tiene revisores o actas: se va con todo. */
  conTodo?: boolean;
}) {
  const toast = useToast();
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [confirmando, setConfirmando] = useState(false);

  if (!confirmando) {
    return (
      <button
        type="button"
        onClick={() => setConfirmando(true)}
        className="text-sm text-ink-500 underline hover:text-bad"
      >
        {conTodo
          ? "Eliminar el capítulo de prueba, con sus revisiones y actas"
          : "Eliminar este capítulo (se dio de alta por error)"}
      </button>
    );
  }
  return (
    <Aviso
      tono="aviso"
      titulo={
        conTodo
          ? `¿Eliminar el capítulo de prueba ${numero} con todo lo que contiene?`
          : `¿Eliminar el capítulo ${numero} y su archivo?`
      }
      acciones={
        <>
          <button
            type="button"
            disabled={pending}
            className="btn-primary"
            onClick={() =>
              startTransition(async () => {
                const r = await eliminarCapituloAction({ capituloId });
                if (r.ok) {
                  toast.exito(`Capítulo ${numero} eliminado`);
                  router.push(`${RUTA_LIBRO}/coordinacion`);
                } else {
                  toast.error("No se eliminó el capítulo", r.error);
                  setConfirmando(false);
                }
              })
            }
          >
            {pending && <Spinner />}
            Sí, eliminar
          </button>
          <button
            type="button"
            disabled={pending}
            className="btn-secondary"
            onClick={() => setConfirmando(false)}
          >
            Conservar
          </button>
        </>
      }
    >
      {conTodo
        ? "Se borran su archivo, sus asignaciones, las revisiones y las actas emitidas en la prueba; el folio de esas actas dejará de verificarse. No se puede deshacer."
        : "Solo es posible porque aún no tiene revisores ni actas. No se puede deshacer."}
    </Aviso>
  );
}

export function AgregarRevisor({ numero }: { numero: number }) {
  const toast = useToast();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [correo, setCorreo] = useState("");

  function agregar(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    startTransition(async () => {
      const r = await asignarAction({ texto: `${correo.trim()}: ${numero}` });
      if (r.ok) {
        toast.exito(
          r.nuevas > 0 ? "Revisor asignado" : "Ese revisor ya estaba asignado",
        );
        setCorreo("");
      } else {
        setError(r.errores?.[0]?.motivo ?? r.error);
      }
    });
  }

  return (
    <form onSubmit={agregar} className="space-y-2">
      <label htmlFor="correo-revisor" className={etiqueta}>
        Agregar revisor
      </label>
      <div className="flex flex-wrap gap-2">
        <input
          id="correo-revisor"
          type="email"
          required
          value={correo}
          onChange={(e) => setCorreo(e.target.value)}
          placeholder="correo@academicos.udg.mx"
          className="input-field max-w-sm"
        />
        <button type="submit" disabled={pending} aria-busy={pending} className="btn-secondary">
          {pending && <Spinner />}
          Asignar
        </button>
      </div>
      {error && <p className="text-sm text-bad">{error}</p>}
      <p className="text-xs text-ink-400">
        Se puede asignar antes de que la persona se registre: verá el capítulo
        en cuanto entre con ese correo.
      </p>
    </form>
  );
}

export function AccionesRevisor({
  asignacionId,
  revisionId,
  quien,
}: {
  asignacionId: string;
  /** Con valor = la revisión ya se emitió y lo que procede es reabrirla. */
  revisionId: string | null;
  quien: string;
}) {
  const toast = useToast();
  const [pending, startTransition] = useTransition();
  const [abierto, setAbierto] = useState(false);
  const [motivo, setMotivo] = useState("");
  const [error, setError] = useState<string | null>(null);

  if (!abierto) {
    return (
      <button type="button" onClick={() => setAbierto(true)} className="btn-ghost">
        {revisionId ? "Reabrir revisión" : "Retirar"}
      </button>
    );
  }

  if (revisionId) {
    return (
      <div className="w-full basis-full">
        <Aviso
          tono="aviso"
          titulo={`¿Reabrir la revisión de ${quien}?`}
          acciones={
            <>
              <button
                type="button"
                disabled={pending}
                className="btn-primary"
                onClick={() => {
                  setError(null);
                  startTransition(async () => {
                    const r = await reabrirRevisionAction({ revisionId, motivo });
                    if (r.ok) {
                      toast.exito(
                        "Revisión reabierta",
                        "El acta anterior quedó anulada; el revisor puede corregir y emitir de nuevo.",
                      );
                      setAbierto(false);
                      setMotivo("");
                    } else {
                      setError(r.error);
                    }
                  });
                }}
              >
                {pending && <Spinner />}
                Sí, reabrir y anular los documentos
              </button>
              <button
                type="button"
                disabled={pending}
                className="btn-secondary"
                onClick={() => setAbierto(false)}
              >
                Cancelar
              </button>
            </>
          }
        >
          <p>
            El acta UDG y el dictamen editorial asociado quedarán <strong>anulados</strong>.
            El folio anterior se conserva y la verificación mostrará su anulación.
            El revisor recuperará sus respuestas para corregirlas.
            Al emitir de nuevo se generarán ambos documentos con un nuevo folio de revisión.
          </p>
          <label htmlFor={`motivo-${revisionId}`} className={`${etiqueta} mt-3`}>
            Motivo
          </label>
          <input
            id={`motivo-${revisionId}`}
            value={motivo}
            onChange={(e) => setMotivo(e.target.value)}
            maxLength={300}
            placeholder="Ej. El revisor eligió por error el dictamen"
            className="input-field"
          />
          {error && <p className="mt-2 text-sm text-bad">{error}</p>}
        </Aviso>
      </div>
    );
  }

  return (
    <span className="inline-flex flex-wrap items-center gap-2 text-sm">
      <span className="text-ink-600">¿Retirar a este revisor del capítulo?</span>
      <button
        type="button"
        disabled={pending}
        className="btn-secondary"
        onClick={() =>
          startTransition(async () => {
            const r = await quitarAsignacionAction({ asignacionId });
            if (r.ok) toast.exito("Revisor retirado del capítulo");
            else toast.error("No se retiró al revisor", r.error);
            setAbierto(false);
          })
        }
      >
        {pending && <Spinner />}
        Sí, retirar
      </button>
      <button
        type="button"
        disabled={pending}
        className="btn-ghost"
        onClick={() => setAbierto(false)}
      >
        No
      </button>
    </span>
  );
}

export function AprobarMenores({ capituloId, cierreId }: { capituloId: string; cierreId: string }) {
  const [comprobado, setComprobado] = useState(false);
  const [pendiente, iniciar] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const router = useRouter();
  return (
    <div className="space-y-3">
      <label className="flex items-start gap-2 text-sm text-ink-800">
        <input type="checkbox" className="mt-1" checked={comprobado} disabled={pendiente}
          onChange={e => setComprobado(e.target.checked)} />
        Comparé la versión corregida con todos los dictámenes y confirmé que se atendieron las observaciones menores.
      </label>
      {error && <Aviso tono="error">{error}</Aviso>}
      <button type="button" className="btn-primary" disabled={pendiente || !comprobado}
        onClick={() => iniciar(async () => {
          setError(null);
          const r = await validarMenoresAction({ capituloId, cierreId, comprobado });
          if (!r.ok) setError(r.error);
          else router.refresh();
        })}>
        {pendiente ? "Registrando…" : "Aprobar para publicación"}
      </button>
    </div>
  );
}
