/**
 * Helper server-side para obtener el usuario actual con su perfil y roles.
 */
import { cache } from "react";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import type { RolSistema } from "@/types/domain";

export type UsuarioActual = {
  authId: string;
  /** PK de usuarios; distinta de auth.users.id (ADR-011). */
  usuarioId: string;
  email: string;
  nombre: string;
  apellido_paterno: string;
  apellido_materno: string | null;
  codigo_udg: string;
  division: string | null;
  departamento: string | null;
  email_verificado: boolean;
  roles: RolSistema[];
  rolPrincipal: RolSistema;
};

// Solo se comparte durante el render del request; nunca entre usuarios/peticiones.
export const obtenerUsuarioActual = cache(async (): Promise<UsuarioActual> => {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const admin = createAdminClient();
  const { data: perfil } = await admin
    .from("usuarios")
    .select(
      "id, email, nombre, apellido_paterno, apellido_materno, codigo_udg, division, departamento, email_verificado, roles:usuario_roles!usuario_roles_usuario_id_fkey(rol)",
    )
    .eq("email", user.email!)
    .single();

  if (!perfil) {
    // Sesión válida pero sin perfil → forzar signup completo
    redirect("/signup");
  }

  // FK explícita: usuario_roles también referencia usuarios por asignado_por.
  // El join de usuario_id devuelve solo los roles que pertenecen a este perfil.
  // Los tipos manuales de Database no describen relaciones; el FK se verificó en PostgREST.
  const rolesRows = (perfil.roles ?? []) as unknown as { rol: RolSistema }[];
  const roles = rolesRows.map((r) => r.rol);
  const rolPrincipal = elegirRolPrincipal(roles);

  return {
    authId: user.id,
    usuarioId: perfil.id,
    email: perfil.email,
    nombre: perfil.nombre,
    apellido_paterno: perfil.apellido_paterno,
    apellido_materno: perfil.apellido_materno,
    codigo_udg: perfil.codigo_udg,
    division: perfil.division,
    departamento: perfil.departamento,
    email_verificado: perfil.email_verificado,
    roles,
    rolPrincipal,
  };
});

/** Prioridad: presidente > secretario > vocal > admin > investigador */
function elegirRolPrincipal(roles: RolSistema[]): RolSistema {
  const prioridad: RolSistema[] = [
    "presidente",
    "comite_secretario",
    "comite_vocal",
    "admin_sistema",
    "investigador",
  ];
  for (const r of prioridad) if (roles.includes(r)) return r;
  return "investigador";
}

export function inicialesDe(nombre: string, apellido_paterno: string): string {
  return `${nombre[0] ?? ""}${apellido_paterno[0] ?? ""}`.toUpperCase();
}

export function nombreCompletoDe(u: UsuarioActual): string {
  return `${u.nombre} ${u.apellido_paterno}${u.apellido_materno ? " " + u.apellido_materno : ""}`;
}

/** ¿El usuario pertenece al comité (presidente, secretario o vocal)? */
export function esMiembroComite(roles: RolSistema[]): boolean {
  return roles.some((r) =>
    [
      "presidente",
      "comite_secretario",
      "comite_vocal",
      "admin_sistema",
    ].includes(r),
  );
}

/**
 * ¿Puede emitir/firmar dictamen? Solo Presidente y Secretaría.
 * (La página de dictamen aplica además las reglas de conflicto de interés.)
 */
export function puedeEmitirDictamen(roles: RolSistema[]): boolean {
  return roles.includes("presidente") || roles.includes("comite_secretario");
}

export function cargoDe(rol: RolSistema): string {
  const map: Record<RolSistema, string> = {
    presidente: "Presidente · CEICS",
    comite_secretario: "Secretaría · CEICS",
    comite_vocal: "Vocal · CEICS",
    admin_sistema: "Administración",
    investigador: "Investigador/a",
  };
  return map[rol];
}
