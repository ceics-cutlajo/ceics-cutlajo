"use client";

import { useState } from "react";
import { MailCheck } from "lucide-react";
import { solicitarEnlaceAction } from "@/lib/libro/acceso-actions";
import { Aviso } from "@/components/ui/aviso";
import { Spinner } from "@/components/ui/spinner";

/**
 * Entrada a la sección: se pide un enlace al correo institucional. No hay
 * contraseña; en el mismo navegador la sesión se conserva, y al cambiar de
 * equipo o cerrar sesión se pide otro enlace.
 */
export function FormularioAcceso({
  correoConSesion,
}: {
  /**
   * Correo de quien ya tiene sesión en la plataforma, pero no una abierta por
   * esta sección (aquí siempre se entra con un enlace).
   */
  correoConSesion: string | null;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [enviadoA, setEnviadoA] = useState<string | null>(null);
  const [correo, setCorreo] = useState(correoConSesion ?? "");

  async function pedirEnlace(formData: FormData) {
    setPending(true);
    setError(null);
    const r = await solicitarEnlaceAction(formData);
    setPending(false);
    if (r.ok) setEnviadoA(String(formData.get("email") ?? "").trim());
    else setError(r.error);
  }

  if (enviadoA) {
    return (
      <div className="space-y-5">
        <div className="flex items-start gap-3">
          <MailCheck aria-hidden="true" size={28} className="mt-1 shrink-0 text-good" />
          <div>
            <h1 className="font-display text-2xl font-semibold text-ink-900">
              Revisa tu correo
            </h1>
            <p className="mt-2 text-sm leading-relaxed text-ink-600">
              Si tu correo tiene acceso, recibirás un enlace en <strong>{enviadoA}</strong>. Ábrelo
              desde tu correo institucional y pulsa «Confirmar mi correo y
              entrar».
            </p>
          </div>
        </div>
        <Aviso tono="info" compacto>
          El enlace sirve una sola vez y vence en poco tiempo. Si no llega en
          unos minutos, revisa la carpeta de correo no deseado y confirma con
          la coordinación qué correo tiene asignado tu capítulo.
        </Aviso>
        <button
          type="button"
          className="btn-secondary w-full"
          onClick={() => {
            setEnviadoA(null);
            setError(null);
          }}
        >
          Usar otro correo o pedir otro enlace
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-semibold text-ink-900">
          Revisión por pares
        </h1>
        <p className="mt-1 text-sm text-ink-500">
          Acceso para revisores con correo institucional de la Universidad de
          Guadalajara.
        </p>
      </div>

      {correoConSesion && !error && (
        <Aviso tono="info" compacto>
          Ya tienes sesión en la plataforma como <strong>{correoConSesion}</strong>.
          A esta sección se entra con un enlace a tu correo: pídelo aquí.
        </Aviso>
      )}

      {error && (
        <Aviso tono="error" compacto>
          {error}
        </Aviso>
      )}

      <form
        onSubmit={(e) => {
          // Sin el vaciado automático del navegador: si la acción responde
          // con un error, el correo escrito se conserva para corregirlo.
          e.preventDefault();
          void pedirEnlace(new FormData(e.currentTarget));
        }}
        className="space-y-4"
      >
        <div>
          <label htmlFor="email" className="mb-1 block text-sm font-medium text-ink-700">
            Correo institucional
          </label>
          <input
            id="email"
            name="email"
            type="email"
            required
            value={correo}
            onChange={(e) => setCorreo(e.target.value)}
            placeholder="nombre@academicos.udg.mx"
            className="input-field"
            autoComplete="email"
          />
          <p className="mt-1 text-xs text-ink-500">
            Usa el correo de tu asignación. Para CUAltos (@cualtos.udg.mx) y
            otros centros de la UDG fuera de CUTlajomulco se necesita una
            asignación vigente o pertenecer al equipo de coordinación.
          </p>
        </div>
        <button type="submit" disabled={pending} aria-busy={pending} className="btn-primary w-full">
          {pending && <Spinner />}
          {pending ? "Enviando…" : "Enviarme el enlace de acceso"}
        </button>
        <p className="text-xs leading-relaxed text-ink-500">
          No hay contraseña. En este navegador tu sesión se conserva y,
          si cambias de equipo o cierras sesión, pides otro enlace.
        </p>
      </form>
    </div>
  );
}
