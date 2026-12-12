import { RUTA_LIBRO, resolverRutaLibro } from "@/lib/libro/rutas";

/** El libro usa el mismo servicio de identidad, pero nunca la sesión del comité. */
export const COOKIE_LIBRO = {
  name: "sb-revision-libro",
  path: RUTA_LIBRO,
  httpOnly: true,
  sameSite: "lax",
  secure: process.env.NODE_ENV === "production",
} as const;

/** Incluye los fragmentos que crea Supabase cuando la sesión supera una cookie. */
function pertenece(nombre: string, base: string): boolean {
  return (
    nombre === base ||
    nombre.startsWith(base + ".") ||
    nombre.startsWith(base + "-")
  );
}

export function esCookieLibro(nombre: string): boolean {
  return pertenece(nombre, COOKIE_LIBRO.name);
}

/** Nombre predeterminado del cliente SSR que ya usa el comité. */
export function esCookieComite(nombre: string): boolean {
  const host = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL!).hostname;
  const base = `sb-${host.split(".")[0]}-auth-token`;
  return pertenece(nombre, base);
}

/** Los enlaces de alta y recuperación del comité siempre vuelven a su propio sitio. */
export function destinoComite(next: string | null): string {
  const inicio = "/dashboard";
  if (
    !next ||
    !next.startsWith("/") ||
    next.startsWith("//") ||
    next.includes("\\")
  ) {
    return inicio;
  }
  try {
    const url = new URL(next, "https://local.invalid");
    if (
      url.origin !== "https://local.invalid" ||
      resolverRutaLibro(decodeURIComponent(url.pathname))
    ) {
      return inicio;
    }
    return url.pathname + url.search + url.hash;
  } catch {
    return inicio;
  }
}
