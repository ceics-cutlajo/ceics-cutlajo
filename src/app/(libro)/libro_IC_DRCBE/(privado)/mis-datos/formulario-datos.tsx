"use client";

import { useState } from "react";
import { guardarMisDatosAction } from "@/lib/libro/perfil-actions";
import { GRADOS } from "@/lib/libro/constantes";
import { componerNombre, nombreConGrado } from "@/lib/libro/reglas";
import { Aviso } from "@/components/ui/aviso";
import { Spinner } from "@/components/ui/spinner";
import { useToast } from "@/components/ui/toast";

type Datos = {
  grado: string;
  nombre: string;
  apellido_paterno: string;
  apellido_materno: string;
  codigo_udg: string;
};

export function FormularioDatos({
  email,
  inicial,
  primeraVez,
}: {
  email: string;
  inicial: Datos;
  /** Aún no ha guardado sus datos en el libro. */
  primeraVez: boolean;
}) {
  const toast = useToast();
  const [d, setD] = useState<Datos>(inicial);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const cambiar =
    (campo: keyof Datos) =>
    (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
      setD((prev) => ({ ...prev, [campo]: e.target.value }));

  async function onSubmit(formData: FormData) {
    setPending(true);
    setError(null);
    const r = await guardarMisDatosAction(formData);
    setPending(false);
    if (r.ok) {
      toast.exito(
        "Datos guardados",
        primeraVez ? "Ahora sube la imagen de tu firma, aquí abajo." : undefined,
      );
    } else {
      setError(r.error);
    }
  }

  const vistaPrevia = nombreConGrado(
    d.grado || null,
    componerNombre(d.nombre, d.apellido_paterno, d.apellido_materno || null),
  );
  const etiqueta = "mb-1 block text-sm font-medium text-ink-700";

  return (
    <form
      onSubmit={(e) => {
        // Sin el vaciado automático del navegador: si hay un error, lo
        // escrito se conserva para corregirlo.
        e.preventDefault();
        void onSubmit(new FormData(e.currentTarget));
      }}
      className="card space-y-5 p-6"
    >
      <div>
        <h2 className="font-display text-lg font-semibold text-ink-900">Mis datos</h2>
        <p className="mt-0.5 text-sm text-ink-500">
          Correo institucional: <span className="font-medium text-ink-800">{email}</span>
        </p>
      </div>

      {error && <Aviso tono="error">{error}</Aviso>}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-[9rem_1fr]">
        <div>
          <label htmlFor="grado" className={etiqueta}>
            Grado
          </label>
          <select
            id="grado"
            name="grado"
            value={d.grado}
            onChange={cambiar("grado")}
            className="input-field"
          >
            <option value="">Sin grado</option>
            {GRADOS.map((g) => (
              <option key={g} value={g}>
                {g}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="nombre" className={etiqueta}>
            Nombre(s)
          </label>
          <input
            id="nombre"
            name="nombre"
            required
            maxLength={80}
            value={d.nombre}
            onChange={cambiar("nombre")}
            autoComplete="given-name"
            className="input-field"
          />
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="apellido_paterno" className={etiqueta}>
            Primer apellido
          </label>
          <input
            id="apellido_paterno"
            name="apellido_paterno"
            required
            maxLength={80}
            value={d.apellido_paterno}
            onChange={cambiar("apellido_paterno")}
            autoComplete="family-name"
            className="input-field"
          />
        </div>
        <div>
          <label htmlFor="apellido_materno" className={etiqueta}>
            Segundo apellido <span className="font-normal text-ink-400">(opcional)</span>
          </label>
          <input
            id="apellido_materno"
            name="apellido_materno"
            maxLength={80}
            value={d.apellido_materno}
            onChange={cambiar("apellido_materno")}
            className="input-field"
          />
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="codigo_udg" className={etiqueta}>
            Código UDG
          </label>
          <input
            id="codigo_udg"
            name="codigo_udg"
            required
            inputMode="numeric"
            pattern="[0-9]{7,8}"
            maxLength={8}
            value={d.codigo_udg}
            onChange={cambiar("codigo_udg")}
            className="input-field"
          />
          <p className="mt-1 text-xs text-ink-400">Tu código de trabajador, 7 u 8 dígitos.</p>
        </div>
        <div className="rounded-md border border-ink-150 bg-ink-50 px-4 py-3">
          <p className="text-xs uppercase tracking-wider text-ink-500">
            Así aparecerá en tus actas
          </p>
          <p className="mt-1 font-semibold text-ink-900">{vistaPrevia || "—"}</p>
          <p className="text-sm text-ink-600">
            Código UDG: {d.codigo_udg || "—"}
          </p>
        </div>
      </div>

      <div>
        <button type="submit" disabled={pending} aria-busy={pending} className="btn-primary">
          {pending && <Spinner />}
          {pending ? "Guardando…" : primeraVez ? "Guardar y continuar" : "Guardar cambios"}
        </button>
      </div>
    </form>
  );
}
