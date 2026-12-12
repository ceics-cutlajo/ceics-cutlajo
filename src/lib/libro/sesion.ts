/**
 * Quién está usando la sección del libro y qué puede hacer.
 *
 * NO es un archivo de acciones de servidor (no lleva "use server"): sus
 * funciones solo se llaman desde páginas, rutas y acciones del propio módulo.
 *
 * Los permisos del libro no usan los roles del comité:
 *   - Coordinación (acceso total): correos en `libro_equipo`.
 *   - Revisor: cualquier cuenta institucional; solo ve los capítulos que
 *     tenga asignados por correo en `libro_asignaciones`.
 * La base se consulta con el cliente de servicio y se filtra aquí, por el
 * correo de la sesión ya verificada (mismo criterio que ADR-011).
 *
 * No toda sesión de la plataforma vale aquí: solo la que la sección abrió con
 * un enlace enviado por ella misma (ver `confianza.ts`); no hay entrada con
 * contraseña. Como todas las páginas, acciones y descargas del libro pasan
 * por `obtenerSesionLibro()`, la regla se aplica en un solo lugar.
 *
 * No se usa `obtenerUsuarioActual()`: aquel helper manda al acceso del comité.
 */
import { cache } from "react";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { META_ACCESO } from "./constantes";
import { esCentroAdicional, esCorreoLibro } from "./correos";
import { estadoInvitacion } from "./invitacion";
import { leerCredencial, leerMarca, sesionDeConfianza } from "./confianza";
import { RUTA_LIBRO } from "./rutas";
import { componerNombre, nombreConGrado, normalizarCorreo } from "./reglas";
import type { PerfilLibro } from "./tipos";

export type UsuarioLibro = {
  email: string;
  /** Identificador de la cuenta en el servicio de acceso. */
  authId: string;
  /** Identificador del perfil del libro. En los dominios del CEICS coincide con usuarios.id. */
  usuarioId: string | null;
  /** Datos de la cuenta en la plataforma, si ya existía. */
  cuenta: {
    nombre: string;
    apellido_paterno: string;
    apellido_materno: string | null;
    codigo_udg: string;
  } | null;
  perfil: PerfilLibro | null;
  esCoordinador: boolean;
};

export type RevisorConPerfil = UsuarioLibro & {
  usuarioId: string;
  perfil: PerfilLibro;
};

const COLUMNAS_PERFIL =
  "usuario_id, email, grado, nombre, apellido_paterno, apellido_materno, codigo_udg, firma_storage_path, firma_actualizada_at";

type LecturaSesion = {
  usuario: UsuarioLibro | null;
  requiereAceptar?: boolean;
  /**
   * Correo de una sesión de la plataforma que esta sección no acepta porque
   * no la abrió la sección con un enlace suyo.
   */
  pendienteDeEnlace: string | null;
};

const SIN_SESION: LecturaSesion = { usuario: null, pendienteDeEnlace: null };

const leerSesion = cache(async (): Promise<LecturaSesion> => {
  const supabase = await createClient();

  // UNA sola lectura de la sesión. De la cookie solo se toma la credencial; lo
  // demás que trae (vencimiento, datos de la cuenta) no va firmado y no se
  // usa. El servicio de cuentas valida ESA credencial y dice de quién es, y de
  // esa misma credencial se lee qué sesión es. Validar una y leer otra
  // permitiría combinar la cuenta de una persona con la sesión de otra.
  const {
    data: { session },
  } = await supabase.auth.getSession();
  const token = session?.access_token;
  if (!token) return SIN_SESION;
  const {
    data: { user },
  } = await supabase.auth.getUser(token);
  if (!user?.email) return SIN_SESION;
  const credencial = leerCredencial(token);
  if (!credencial || credencial.cuentaId !== user.id) {
    console.warn("[libro/sesion] la credencial no corresponde a la cuenta; no se acepta");
    return SIN_SESION;
  }
  const email = normalizarCorreo(user.email);
  if (!esCorreoLibro(email)) return SIN_SESION;

  const appMetadata = (user.app_metadata ?? {}) as Record<string, unknown>;
  const marca = leerMarca(appMetadata[META_ACCESO]);
  if (!sesionDeConfianza(credencial, marca, email)) {
    return { usuario: null, pendienteDeEnlace: email };
  }

  const admin = createAdminClient();
  const centro = esCentroAdicional(email);
  const [cuenta, perfil, equipo, invitacion] = await Promise.all([
    centro ? null : admin
      .from("usuarios")
      .select("id, nombre, apellido_paterno, apellido_materno, codigo_udg")
      .eq("email", email)
      .maybeSingle(),
    admin
      .from("libro_perfiles")
      .select(COLUMNAS_PERFIL)
      .eq("email", email)
      .maybeSingle(),
    admin.from("libro_equipo").select("email").eq("email", email).maybeSingle(),
    estadoInvitacion(admin, email, user.id),
  ]);

  // Una sesión ya abierta pierde el acceso al retirar la última asignación.
  if (invitacion === "error") return SIN_SESION;
  if (centro && !equipo.data && invitacion === "sin_asignacion") return SIN_SESION;

  return {
    requiereAceptar: invitacion === "pendiente",
    usuario: {
      email,
      authId: user.id,
      usuarioId: perfil.data?.usuario_id ?? cuenta?.data?.id ?? null,
      cuenta: cuenta?.data
        ? {
            nombre: cuenta.data.nombre,
            apellido_paterno: cuenta.data.apellido_paterno,
            apellido_materno: cuenta.data.apellido_materno,
            codigo_udg: cuenta.data.codigo_udg,
          }
        : null,
      perfil: (perfil.data as PerfilLibro | null) ?? null,
      esCoordinador: !!equipo.data,
    },
    pendienteDeEnlace: null,
  };
});

/** Sesión actual en la sección del libro, o `null` si no hay (o no vale aquí). */
export async function obtenerSesionLibro(): Promise<UsuarioLibro | null> {
  const sesion = await leerSesion();
  return sesion.requiereAceptar ? null : sesion.usuario;
}

/** Acceso mínimo para confirmar una invitación con una sesión ya abierta. */
export async function invitacionPendiente() {
  const { requiereAceptar, usuario } = await leerSesion();
  return requiereAceptar && usuario ? { email: usuario.email, authId: usuario.authId } : null;
}

/**
 * Para la página de acceso: correo de quien ya tiene sesión en la plataforma
 * pero debe confirmar su correo con un enlace para entrar a esta sección.
 */
export async function correoPendienteDeEnlace(): Promise<string | null> {
  return (await leerSesion()).pendienteDeEnlace;
}

/** Para páginas: sin sesión, al acceso del libro. */
export async function obtenerUsuarioLibro(): Promise<UsuarioLibro> {
  if (await invitacionPendiente()) redirect(`${RUTA_LIBRO}/aceptar`);
  const u = await obtenerSesionLibro();
  if (!u) redirect(`${RUTA_LIBRO}/ingresar`);
  return u;
}

export function tienePerfil(u: UsuarioLibro): u is RevisorConPerfil {
  return !!u.perfil && !!u.usuarioId;
}

/** Para páginas del revisor: sin datos capturados, a «Mis datos». */
export async function exigirPerfil(): Promise<RevisorConPerfil> {
  const u = await obtenerUsuarioLibro();
  if (!tienePerfil(u)) redirect(`${RUTA_LIBRO}/mis-datos`);
  return u;
}

/** Para páginas de coordinación: quien no es del equipo vuelve a la portada. */
export async function exigirCoordinador(): Promise<UsuarioLibro> {
  const u = await obtenerUsuarioLibro();
  if (!u.esCoordinador) redirect(RUTA_LIBRO);
  return u;
}

/** Asignación vigente del revisor a ese capítulo, o `null`. */
export async function asignacionVigente(
  email: string,
  capituloId: string,
): Promise<{ id: string } | null> {
  const admin = createAdminClient();
  const { data } = await admin
    .from("libro_asignaciones")
    .select("id")
    .eq("capitulo_id", capituloId)
    .eq("revisor_email", email)
    .eq("activa", true)
    .maybeSingle();
  return data ? { id: data.id } : null;
}

/** ¿Puede abrir el PDF de ese capítulo? Coordinación o revisor asignado. */
export async function puedeLeerCapitulo(
  u: UsuarioLibro,
  capituloId: string,
): Promise<boolean> {
  if (u.esCoordinador) return true;
  return (await asignacionVigente(u.email, capituloId)) !== null;
}

/** Nombre completo del revisor como va en el acta (sin grado). */
export function nombrePerfil(p: PerfilLibro): string {
  return componerNombre(p.nombre, p.apellido_paterno, p.apellido_materno);
}

/** «Dra. Nombre Apellido». */
export function nombrePerfilConGrado(p: PerfilLibro): string {
  return nombreConGrado(p.grado, nombrePerfil(p));
}

/** Cómo saludar a quien entró (con datos del libro o de su cuenta). */
export function nombreVisible(u: UsuarioLibro): string {
  if (u.perfil) return nombrePerfilConGrado(u.perfil);
  if (u.cuenta) {
    return componerNombre(
      u.cuenta.nombre,
      u.cuenta.apellido_paterno,
      u.cuenta.apellido_materno,
    );
  }
  return u.email;
}
