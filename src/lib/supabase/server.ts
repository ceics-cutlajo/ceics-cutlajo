/**
 * Cliente Supabase para Server Components, Route Handlers y Server Actions.
 * Lee cookies del request para mantener la sesión.
 */
import { createServerClient, type CookieOptions } from "@supabase/ssr";
import { cookies } from "next/headers";
import type { Database } from "@/types/database.types";
import { COOKIE_LIBRO, esCookieComite, esCookieLibro } from "./proyectos";

type CookieToSet = { name: string; value: string; options?: CookieOptions };

async function clienteServidor(libro: boolean) {
  const cookieStore = await cookies();
  const corresponde = libro ? esCookieLibro : esCookieComite;

  return createServerClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookieOptions: libro ? COOKIE_LIBRO : undefined,
      cookies: {
        getAll() {
          return cookieStore.getAll().filter(({ name }) => corresponde(name));
        },
        setAll(cookiesToSet: CookieToSet[]) {
          try {
            cookiesToSet.forEach(({ name, value, options }) =>
              cookieStore.set(name, value, options),
            );
          } catch {
            // Server Components no pueden modificar cookies; ignorar (el middleware se encarga).
          }
        },
      },
    },
  );
}

export function createClient() {
  return clienteServidor(false);
}

export function crearClienteLibro() {
  return clienteServidor(true);
}
