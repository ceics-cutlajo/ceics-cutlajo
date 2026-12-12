/**
 * Middleware de Supabase: refresca la sesión en cada request,
 * y bloquea rutas privadas para usuarios no autenticados.
 */
import { createServerClient, type CookieOptions } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import type { Database } from "@/types/database.types";
import { RUTA_LIBRO, resolverRutaLibro } from "@/lib/libro/rutas";
import { leerCredencial, leerMarca } from "@/lib/libro/confianza";
import { META_ACCESO } from "@/lib/libro/constantes";
import { COOKIE_LIBRO, esCookieComite, esCookieLibro } from "./proyectos";

type CookieToSet = { name: string; value: string; options?: CookieOptions };

// `/api/cron` se deja pasar el middleware de sesión porque lo invoca Vercel
// Cron (sin sesión de usuario, solo header Bearer). La protección real la hace
// el route handler verificando CRON_SECRET.
const RUTAS_PUBLICAS = ["/", "/login", "/signup", "/verifica-correo", "/crear-contrasena", "/recuperar", "/api/auth/callback", "/api/auth/confirm", "/api/cron", "/v", "/transparencia"];

function esRutaPublica(pathname: string) {
  return RUTAS_PUBLICAS.some((ruta) => pathname === ruta || pathname.startsWith(`${ruta}/`));
}

export async function actualizarSesion(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const libro = resolverRutaLibro(pathname);
  if (libro && libro.canonica !== pathname) {
    const url = request.nextUrl.clone();
    url.pathname = libro.canonica;
    return NextResponse.redirect(url, 308);
  }

  // Solo se refresca la sesión del proyecto solicitado. El navegador envía
  // también las cookies de raíz en rutas del libro. No se reenvían al render.
  for (const { name } of request.cookies.getAll()) {
    if (libro ? esCookieComite(name) : esCookieLibro(name)) request.cookies.delete(name);
  }
  let response = NextResponse.next({ request });

  const supabase = createServerClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookieOptions: libro ? COOKIE_LIBRO : undefined,
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet: CookieToSet[]) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
          response = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) =>
            response.cookies.set(name, value, options),
          );
        },
      },
    },
  );

  // Refresca la sesión si existe
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (libro) {
    if (!user && !libro.publica) {
      const url = request.nextUrl.clone();
      url.pathname = `${RUTA_LIBRO}/ingresar`;
      url.search = "";
      if (pathname !== RUTA_LIBRO) url.searchParams.set("redirect", pathname);
      return NextResponse.redirect(url);
    }
    return response;
  }

  // Antes de separar los accesos, un enlace del libro podía quedar en la
  // cookie raíz. Rechazar esa sesión, sin afectar otra del mismo correo
  // obtenida en el comité ni desviar al usuario al libro.
  const marca = leerMarca(user?.app_metadata?.[META_ACCESO]);
  if (user && marca) {
    const { data: { session } } = await supabase.auth.getSession();
    const credencial = leerCredencial(session?.access_token);
    if (!credencial?.sesionId || credencial.cuentaId !== user.id ||
        marca.sesiones.includes(credencial.sesionId)) {
      const antiguas = request.cookies.getAll().filter(({ name }) => esCookieComite(name));
      for (const { name } of antiguas) request.cookies.delete(name);
      const sinSesion = esRutaPublica(pathname)
        ? NextResponse.next({ request })
        : NextResponse.redirect(new URL("/login", request.url));
      for (const { name } of antiguas) sinSesion.cookies.delete(name);
      return sinSesion;
    }
  }

  // Protección: si no es ruta pública y no hay usuario, mandar a /login
  if (!esRutaPublica(pathname) && !user) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.searchParams.set("redirect", pathname);
    return NextResponse.redirect(url);
  }

  // Si está autenticado y va a /login o /signup, redirigir al dashboard
  if (user && (pathname === "/login" || pathname === "/signup" || pathname === "/")) {
    const url = request.nextUrl.clone();
    url.pathname = "/dashboard";
    return NextResponse.redirect(url);
  }

  return response;
}
