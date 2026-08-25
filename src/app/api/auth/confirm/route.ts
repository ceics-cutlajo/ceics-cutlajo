/**
 * Confirmación de enlaces de correo vía token_hash (flujo recomendado para SSR).
 *
 * A diferencia de /api/auth/callback (PKCE, que exige la cookie code_verifier
 * del navegador donde se llenó el formulario), verifyOtp con token_hash
 * funciona desde CUALQUIER navegador o dispositivo — p. ej. registrarse en el
 * navegador de WhatsApp y abrir el correo desde Gmail (incidente del
 * 2026-08-24). Las plantillas de correo en Supabase deben enlazar aquí con
 * {{ .TokenHash }}.
 */
import { NextResponse, type NextRequest } from "next/server";
import type { EmailOtpType } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";

const TIPOS_VALIDOS: EmailOtpType[] = [
  "email",
  "signup",
  "magiclink",
  "recovery",
  "invite",
  "email_change",
];

export async function GET(request: NextRequest) {
  const { searchParams, origin } = new URL(request.url);
  const tokenHash = searchParams.get("token_hash");
  const type = searchParams.get("type") as EmailOtpType | null;
  const nextParam = searchParams.get("next") ?? "/dashboard";
  // Solo rutas internas (evita open redirect)
  const next =
    nextParam.startsWith("/") && !nextParam.startsWith("//") ? nextParam : "/dashboard";

  if (tokenHash && type && TIPOS_VALIDOS.includes(type)) {
    const supabase = await createClient();
    const { error } = await supabase.auth.verifyOtp({ type, token_hash: tokenHash });
    if (!error) {
      return NextResponse.redirect(`${origin}${next}`);
    }
  }

  return NextResponse.redirect(`${origin}/login?error=enlace_invalido`);
}
