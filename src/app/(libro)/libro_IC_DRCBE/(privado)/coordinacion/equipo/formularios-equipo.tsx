"use client";

import { useState, useTransition } from "react";
import {
  agregarEquipoAction,
  guardarConfigAction,
  quitarEquipoAction,
} from "@/lib/libro/coordinacion-actions";
import type { ConfigLibro } from "@/lib/libro/tipos";
import { Aviso } from "@/components/ui/aviso";
import { Spinner } from "@/components/ui/spinner";
import { useToast } from "@/components/ui/toast";

const etiqueta = "mb-1 block text-sm font-medium text-ink-700";
const ayuda = "mt-1 text-xs text-ink-400";

export function PanelEquipo({
  yo,
  equipo,
}: {
  yo: string;
  equipo: Array<{ email: string; nota: string | null }>;
}) {
  const toast = useToast();
  const [pending, startTransition] = useTransition();
  const [email, setEmail] = useState("");
  const [nota, setNota] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [porQuitar, setPorQuitar] = useState<string | null>(null);

  function agregar(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    startTransition(async () => {
      const r = await agregarEquipoAction({ email, nota });
      if (r.ok) {
        toast.exito("Persona agregada al equipo");
        setEmail("");
        setNota("");
      } else {
        setError(r.error);
      }
    });
  }

  return (
    <section className="card divide-y divide-ink-100">
      <div className="px-5 py-4 sm:px-6">
        <h2 className="font-display text-lg font-semibold text-ink-900">
          Equipo con acceso total ({equipo.length})
        </h2>
      </div>

      {equipo.map((p) => (
        <div
          key={p.email}
          className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 sm:px-6"
        >
          <div className="min-w-0">
            <p className="font-medium text-ink-900">
              {p.email}
              {p.email === yo && (
                <span className="ml-2 text-xs font-normal text-ink-400">(tú)</span>
              )}
            </p>
            {p.nota && <p className="text-sm text-ink-500">{p.nota}</p>}
          </div>
          {p.email !== yo &&
            (porQuitar === p.email ? (
              <span className="inline-flex items-center gap-2 text-sm">
                <span className="text-ink-600">¿Quitar su acceso?</span>
                <button
                  type="button"
                  disabled={pending}
                  className="btn-secondary"
                  onClick={() =>
                    startTransition(async () => {
                      const r = await quitarEquipoAction({ email: p.email });
                      if (r.ok) toast.exito("Persona retirada del equipo");
                      else toast.error("No se pudo retirar", r.error);
                      setPorQuitar(null);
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
                  onClick={() => setPorQuitar(null)}
                >
                  No
                </button>
              </span>
            ) : (
              <button type="button" className="btn-ghost" onClick={() => setPorQuitar(p.email)}>
                Quitar
              </button>
            ))}
        </div>
      ))}

      <form onSubmit={agregar} className="space-y-3 px-5 py-5 sm:px-6">
        <p className="text-sm font-medium text-ink-700">Agregar a una persona</p>
        {error && <Aviso tono="error" compacto>{error}</Aviso>}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_1fr_auto]">
          <input
            type="email"
            required
            aria-label="Correo institucional"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="correo@academicos.udg.mx"
            className="input-field"
          />
          <input
            aria-label="Nota (opcional)"
            value={nota}
            onChange={(e) => setNota(e.target.value)}
            maxLength={120}
            placeholder="Nota: coordinador, autor del cap. 7…"
            className="input-field"
          />
          <button type="submit" disabled={pending} aria-busy={pending} className="btn-secondary">
            {pending && <Spinner />}
            Agregar
          </button>
        </div>
        <p className={ayuda}>
          Entra con ese correo desde la página de acceso; si es su primera vez,
          pide su enlace ahí mismo.
        </p>
      </form>
    </section>
  );
}

export function FormularioAjustes({ config }: { config: ConfigLibro }) {
  const toast = useToast();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(formData: FormData) {
    setPending(true);
    setError(null);
    const r = await guardarConfigAction(formData);
    setPending(false);
    if (r.ok) toast.exito("Ajustes guardados", "Aplican a las actas que se emitan desde ahora.");
    else setError(r.error);
  }

  return (
    <form
      onSubmit={(e) => {
        // Sin el vaciado automático: ante un error no se pierde lo escrito.
        e.preventDefault();
        void onSubmit(new FormData(e.currentTarget));
      }}
      className="card space-y-5 p-5 sm:p-6"
    >
      <div>
        <h2 className="font-display text-lg font-semibold text-ink-900">
          Datos de la obra y de las actas
        </h2>
        <p className="mt-0.5 text-sm text-ink-500">
          Se imprimen en las actas que se emitan a partir de ahora; las ya
          emitidas no cambian.
        </p>
      </div>

      {error && <Aviso tono="error">{error}</Aviso>}

      <div>
        <label htmlFor="titulo_obra" className={etiqueta}>
          Título de la obra
        </label>
        <input
          id="titulo_obra"
          name="titulo_obra"
          required
          maxLength={200}
          defaultValue={config.titulo_obra}
          className="input-field"
        />
      </div>

      <div>
        <label htmlFor="lema_anual" className={etiqueta}>
          Lema institucional del año <span className="font-normal text-ink-400">(opcional)</span>
        </label>
        <input
          id="lema_anual"
          name="lema_anual"
          maxLength={200}
          defaultValue={config.lema_anual}
          className="input-field"
        />
        <p className={ayuda}>
          Va debajo de «Piensa y Trabaja». Si se deja vacío, no se imprime.
        </p>
      </div>

      <div>
        <label htmlFor="declaracion_revisor" className={etiqueta}>
          Declaración del revisor <span className="font-normal text-ink-400">(opcional)</span>
        </label>
        <textarea
          id="declaracion_revisor"
          name="declaracion_revisor"
          rows={3}
          maxLength={600}
          defaultValue={config.declaracion_revisor}
          className="input-field resize-y leading-relaxed"
        />
        <p className={ayuda}>
          El revisor debe aceptarla para emitir y se imprime antes de su firma.
          Vacía = no se pide ni se imprime.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <label className="flex items-start gap-3 text-sm leading-relaxed text-ink-700">
          <input
            type="checkbox"
            name="registro_abierto"
            value="si"
            defaultChecked={config.registro_abierto}
            className="mt-1 h-4 w-4 shrink-0 accent-[var(--accent)]"
          />
          <span>
            <span className="font-medium text-ink-800">Registro abierto.</span>{" "}
            Permite el registro libre con @academicos.udg.mx, @alumnos.udg.mx
            y @cutlajomulco.udg.mx. Al cerrarlo, esos correos requieren registro
            previo, asignación o pertenecer al equipo. Para CUAltos y los demás
            centros siempre se exige una asignación vigente o pertenecer al equipo.
          </span>
        </label>
        <div>
          <label htmlFor="tope_correos_dia" className={etiqueta}>
            Tope de correos de acceso por día
          </label>
          <input
            id="tope_correos_dia"
            name="tope_correos_dia"
            type="number"
            min={0}
            max={500}
            required
            defaultValue={config.tope_correos_dia}
            className="input-field max-w-[8rem]"
          />
          <p className={ayuda}>Protege el envío de correos de la plataforma.</p>
        </div>
      </div>

      <details className="rounded-md border border-ink-150 px-4 py-3">
        <summary className="cursor-pointer text-sm font-medium text-ink-700 hover:text-ink-900">
          Membrete, adscripción y folio
        </summary>
        <div className="mt-4 space-y-4">
          <div>
            <label htmlFor="encabezado_linea3" className={etiqueta}>
              Dependencia en el membrete (tercera línea)
            </label>
            <input
              id="encabezado_linea3"
              name="encabezado_linea3"
              required
              maxLength={80}
              defaultValue={config.encabezado_linea3}
              className="input-field"
            />
          </div>
          <div>
            <label htmlFor="adscripcion_revisores" className={etiqueta}>
              Adscripción de los revisores
            </label>
            <input
              id="adscripcion_revisores"
              name="adscripcion_revisores"
              required
              maxLength={240}
              defaultValue={config.adscripcion_revisores}
              className="input-field"
            />
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-[1fr_10rem]">
            <div>
              <label htmlFor="cargo_revisor_linea" className={etiqueta}>
                Renglón bajo «Revisor(a) par» en la firma
              </label>
              <input
                id="cargo_revisor_linea"
                name="cargo_revisor_linea"
                maxLength={120}
                defaultValue={config.cargo_revisor_linea}
                className="input-field"
              />
            </div>
            <div>
              <label htmlFor="prefijo_folio" className={etiqueta}>
                Prefijo del folio
              </label>
              <input
                id="prefijo_folio"
                name="prefijo_folio"
                required
                maxLength={12}
                defaultValue={config.prefijo_folio}
                className="input-field"
              />
            </div>
          </div>
        </div>
      </details>

      <button type="submit" disabled={pending} aria-busy={pending} className="btn-primary">
        {pending && <Spinner />}
        {pending ? "Guardando…" : "Guardar ajustes"}
      </button>
    </form>
  );
}
