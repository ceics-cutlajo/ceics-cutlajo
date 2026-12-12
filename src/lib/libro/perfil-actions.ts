"use server";

/**
 * Datos del revisor para sus actas (nombre, grado, código UDG) y la imagen
 * de su firma. Los escribe el propio revisor con su sesión ya confirmada; el
 * acta imprime de `libro_perfiles`.
 */
import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { errorDeTextoNoImprimible } from "@/lib/pdf/oficio-base";
import { BUCKET_LIBRO, GRADOS, LIMITE_FIRMA_BYTES } from "./constantes";
import { RUTA_LIBRO } from "./rutas";
import { obtenerSesionLibro, tienePerfil } from "./sesion";
import { esCentroAdicional } from "./correos";
import { revisarFirmaPng } from "./firma-png";
import { pathFirma } from "./acta/formatos";
import { registrarEvento, SESION_TERMINADA } from "./bitacora";
import type { ResultadoAccion } from "./tipos";

const limpio = (v: unknown) => String(v ?? "").trim().replace(/\s+/g, " ");

const datosSchema = z.object({
  grado: z.string().refine((g) => g === "" || (GRADOS as readonly string[]).includes(g), {
    message: "Elige un grado de la lista",
  }),
  nombre: z.string().min(2, "Escribe tu nombre").max(80),
  apellido_paterno: z.string().min(2, "Escribe tu primer apellido").max(80),
  apellido_materno: z.string().max(80),
  codigo_udg: z.string().regex(/^\d{7,8}$/, "El código UDG tiene 7 u 8 dígitos"),
});

export async function guardarMisDatosAction(
  formData: FormData,
): Promise<ResultadoAccion> {
  const u = await obtenerSesionLibro();
  if (!u) return { ok: false, error: SESION_TERMINADA };

  const parsed = datosSchema.safeParse({
    grado: limpio(formData.get("grado")),
    nombre: limpio(formData.get("nombre")),
    apellido_paterno: limpio(formData.get("apellido_paterno")),
    apellido_materno: limpio(formData.get("apellido_materno")),
    codigo_udg: limpio(formData.get("codigo_udg")),
  });
  if (!parsed.success) {
    return { ok: false, error: parsed.error.errors[0]?.message ?? "Datos inválidos" };
  }
  const d = parsed.data;

  // El nombre se imprime en el acta: se revisa desde ahora que sea imprimible.
  const noImprimible = await errorDeTextoNoImprimible([
    d.nombre,
    d.apellido_paterno,
    d.apellido_materno,
  ]);
  if (noImprimible) return { ok: false, error: noImprimible };

  const admin = createAdminClient();

  // Cuenta en la plataforma: se crea solo si falta. Nunca se modifica una que
  // ya existía (sus datos del comité no dependen de este formulario).
  const centro = esCentroAdicional(u.email);
  let usuarioId = u.usuarioId;
  if (centro) {
    // Perfil exclusivo del libro. Sin crear una adscripción ni un rol en el CEICS.
    usuarioId ??= randomUUID();
  } else if (!usuarioId) {
    const { data: creada, error } = await admin
      .from("usuarios")
      .insert({
        email: u.email,
        nombre: d.nombre,
        apellido_paterno: d.apellido_paterno,
        apellido_materno: d.apellido_materno || null,
        codigo_udg: d.codigo_udg,
        centro_universitario: "CUTLAJO",
        division: "Salud",
        departamento: "Clínicas",
        activo: true,
        email_verificado: true,
      })
      .select("id")
      .single();
    if (creada) {
      usuarioId = creada.id as string;
    } else {
      // Otra pestaña la creó al mismo tiempo: se toma la que quedó.
      const { data: existente } = await admin
        .from("usuarios")
        .select("id")
        .eq("email", u.email)
        .maybeSingle();
      if (!existente) {
        console.error("[libro/perfil] alta de cuenta:", error?.message);
        return {
          ok: false,
          error: "No se pudieron guardar tus datos. Intenta de nuevo.",
        };
      }
      usuarioId = existente.id as string;
    }
    await admin
      .from("usuario_roles")
      .upsert(
        { usuario_id: usuarioId, rol: "investigador" },
        { onConflict: "usuario_id,rol" },
      );
  }

  const fila = {
    usuario_id: usuarioId,
    usuario_ceics_id: centro ? null : usuarioId,
    email: u.email,
    grado: d.grado || null,
    nombre: d.nombre,
    apellido_paterno: d.apellido_paterno,
    apellido_materno: d.apellido_materno || null,
    codigo_udg: d.codigo_udg,
    updated_at: new Date().toISOString(),
  };
  const { error: errorPerfil } = u.perfil
    ? await admin.from("libro_perfiles").update(fila).eq("usuario_id", usuarioId)
    : await admin.from("libro_perfiles").insert(fila);
  if (errorPerfil) {
    console.error("[libro/perfil] datos:", errorPerfil.message);
    return {
      ok: false,
      error: "No se pudieron guardar tus datos. Intenta de nuevo.",
    };
  }

  if (!u.perfil) {
    await registrarEvento({ tipo: "revisor_registrado", actorEmail: u.email });
  }
  revalidatePath(RUTA_LIBRO, "layout");
  return { ok: true };
}

/**
 * Guarda la imagen de la firma. Llega ya recortada y con fondo transparente
 * (se prepara en el navegador); aquí se comprueba que sea un PNG íntegro y
 * del tamaño permitido antes de guardarla en el almacén privado.
 */
export async function subirFirmaAction(
  formData: FormData,
): Promise<ResultadoAccion> {
  const u = await obtenerSesionLibro();
  if (!u) return { ok: false, error: SESION_TERMINADA };
  if (!tienePerfil(u)) {
    return { ok: false, error: "Guarda primero tus datos y después sube tu firma." };
  }
  if (formData.get("consentimiento") !== "si") {
    return {
      ok: false,
      error: "Falta autorizar el uso de tu firma en tus actas de revisión.",
    };
  }
  const archivo = formData.get("firma");
  if (!(archivo instanceof Blob) || archivo.size === 0) {
    return { ok: false, error: "No llegó la imagen de la firma." };
  }
  if (archivo.size > LIMITE_FIRMA_BYTES) {
    return { ok: false, error: "La imagen de la firma es demasiado grande." };
  }
  const bytes = new Uint8Array(await archivo.arrayBuffer());
  const revision = revisarFirmaPng(bytes);
  if (!revision.ok) return { ok: false, error: revision.error };

  const admin = createAdminClient();
  const ruta = pathFirma(u.usuarioId);
  const { error: errorSubida } = await admin.storage
    .from(BUCKET_LIBRO)
    .upload(ruta, bytes, { contentType: "image/png", upsert: true });
  if (errorSubida) {
    console.error("[libro/perfil] firma:", errorSubida.message);
    return { ok: false, error: "No se pudo guardar tu firma. Intenta de nuevo." };
  }

  const ahora = new Date().toISOString();
  const { error } = await admin
    .from("libro_perfiles")
    .update({
      firma_storage_path: ruta,
      firma_actualizada_at: ahora,
      firma_consentimiento_at: ahora,
      updated_at: ahora,
    })
    .eq("usuario_id", u.usuarioId);
  if (error) {
    console.error("[libro/perfil] firma (registro):", error.message);
    return { ok: false, error: "No se pudo guardar tu firma. Intenta de nuevo." };
  }

  await registrarEvento({ tipo: "firma_actualizada", actorEmail: u.email });
  revalidatePath(RUTA_LIBRO, "layout");
  return { ok: true };
}
