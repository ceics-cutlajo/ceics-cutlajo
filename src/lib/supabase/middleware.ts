/**
 * Middleware de Supabase: refresca la sesión en cada request,
 * y bloquea rutas privadas para usuarios no autenticados.
 */
import { createServerClient, type CookieOptions } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import type { Database } from "@/types/database.types";
import { RUTA_LIBRO, resolverRutaLibro } from "@/lib/libro/rutas";
import { esCentroAdicional } from "@/lib/libro/correos";
import { META_ACCESO } from "@/lib/libro/constantes";

type CookieToSet = { name: string; value: string; options?: CookieOptions };

// `/api/cron` se deja pasar el middleware de sesión porque lo invoca Vercel
// Cron (sin sesión de usuario, solo header Bearer). La protección real la hace
// el route handler verificando CRON_SECRET.
const RUTAS_PUBLICAS = ["/", "/login", "/signup", "/verifica-correo", "/crear-contrasena", "/recuperar", "/api/auth/callback", "/api/auth/confirm", "/api/cron", "/v", "/transparencia"];

function esRutaPublica(pathname: string) {
  return RUTAS_PUBLICAS.some((ruta) => pathname === ruta || pathname.startsWith(`${ruta}/`));
}

export async function actualizarSesion(request: NextRequest) {
  let response = NextResponse.next({ request });

  const supabase = createServerClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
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

  const { pathname } = request.nextUrl;

  // Sección del libro (revisión por pares): tiene su propio acceso y no pasa
  // por las reglas del comité. Para cualquier otra dirección
  // `resolverRutaLibro` devuelve null y todo sigue como siempre.
  const libro = resolverRutaLibro(pathname);
  if (libro) {
    // La dirección se acepta en mayúsculas o minúsculas; se lleva a su forma.
    if (libro.canonica !== pathname) {
      const url = request.nextUrl.clone();
      url.pathname = libro.canonica;
      return NextResponse.redirect(url, 308);
    }
    if (!user && !libro.publica) {
      const url = request.nextUrl.clone();
      url.pathname = `${RUTA_LIBRO}/ingresar`;
      url.search = "";
      if (pathname !== RUTA_LIBRO) url.searchParams.set("redirect", pathname);
      return NextResponse.redirect(url);
    }
    return response;
  }

  // Los perfiles exclusivos del libro no tienen ficha en el CEICS. Sin
  // esta salida, /dashboard y /signup se redirigirían entre sí.
  if (
    pathname === "/dashboard" &&
    user?.email &&
    user.app_metadata?.[META_ACCESO] &&
    esCentroAdicional(user.email)
  ) {
    return NextResponse.redirect(new URL(RUTA_LIBRO, request.url));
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
