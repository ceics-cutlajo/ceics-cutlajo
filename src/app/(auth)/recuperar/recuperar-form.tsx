"use client";

import Link from "next/link";
import { useState } from "react";
import { Mail } from "lucide-react";
import { recuperarContrasenaAction } from "@/lib/auth/actions";
import { mensajeDominiosUdg } from "@/lib/auth/dominios-udg";

export function RecuperarForm() {
  const [error, setError] = useState<string | null>(null);
  const [enviadoA, setEnviadoA] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(formData: FormData) {
    setPending(true);
    setError(null);
    const email = String(formData.get("email") ?? "").trim();
    const result = await recuperarContrasenaAction(formData);
    if (result.ok) {
      setEnviadoA(email);
    } else {
      setError(result.error);
    }
    setPending(false);
  }

  if (enviadoA) {
    return (
      <div className="space-y-6 text-center">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-[var(--accent)]/10 text-[var(--accent)]">
          <Mail size={28} />
        </div>
        <div>
          <h1 className="font-display text-2xl font-semibold text-ink-900">Revisa tu correo</h1>
          <p className="mt-2 text-sm text-ink-500">
            Si existe una cuenta con
            <br />
            <span className="font-medium text-ink-800">{enviadoA}</span>
            <br />
            te enviamos un enlace para crear una nueva contraseña.
          </p>
        </div>
        <div className="rounded-md bg-info-soft px-4 py-3 text-left text-sm text-info">
          ¿No llegó? Revisa la carpeta de spam. Solo se puede solicitar un correo por
          minuto.
        </div>
        <div className="text-sm text-ink-500">
          <Link href="/login" className="font-medium text-[var(--accent)] hover:underline">
            Volver al inicio de sesión
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-semibold text-ink-900">
          Recupera tu contraseña
        </h1>
        <p className="mt-1 text-sm text-ink-500">
          Te enviaremos un enlace a tu correo institucional para crear una nueva.
        </p>
      </div>

      {error && (
        <div className="rounded-md border border-bad/20 bg-bad-soft px-4 py-3 text-sm text-bad">
          {error}
        </div>
      )}

      <form action={onSubmit} className="space-y-4">
        <div>
          <label htmlFor="email" className="mb-1 block text-sm font-medium text-ink-700">
            Correo institucional
          </label>
          <input
            id="email"
            name="email"
            type="email"
            required
            placeholder="nombre@academicos.udg.mx"
            className="input-field"
            autoComplete="email"
          />
          <p className="mt-1 text-xs text-ink-400">{mensajeDominiosUdg}</p>
        </div>

        <button type="submit" disabled={pending} className="btn-primary w-full">
          {pending ? "Enviando..." : "Enviar enlace"}
        </button>
      </form>

      <div className="text-center text-sm text-ink-500">
        <Link href="/login" className="font-medium text-[var(--accent)] hover:underline">
          Volver al inicio de sesión
        </Link>
      </div>
    </div>
  );
}
