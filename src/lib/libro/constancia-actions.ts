"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";
import { pathActaLibro, sha256Hex } from "./acta/formatos";
import { generarConstancia } from "./acta/generar-constancia";
import { esUuid, SOLO_COORDINACION, urlBase } from "./bitacora";
import { BUCKET_LIBRO, NUMERO_CAPITULO_PRUEBA } from "./constantes";
import {
  codigoConstancia,
  emisionHabilitada,
  EMISION_CONSTANCIA,
  registroConstancia,
  verificarConstancia,
  type RegistroConstancia,
} from "./constancias";
import { diaMexico } from "./fechas";
import { RUTA_LIBRO } from "./rutas";
import { obtenerSesionLibro } from "./sesion";
import type { ActaLibro, ResultadoAccion } from "./tipos";

const errorActa = "Se necesita un acta vigente de una revisión emitida.";
const errorPlantilla =
  "Revisa la plantilla privada, el título de la obra y el año antes de emitir.";

export async function emitirConstanciaAction(
  actaId: string,
): Promise<ResultadoAccion<{ folio: string }>> {
  const u = await obtenerSesionLibro();
  if (!u?.esCoordinador) return { ok: false, error: SOLO_COORDINACION };
  if (!esUuid(actaId)) return { ok: false, error: errorActa };
  const admin = createAdminClient();
  const { data } = await admin
    .from("libro_actas")
    .select("id, revision_id, capitulo_id, anio, consecutivo, datos")
    .eq("id", actaId)
    .eq("estado", "vigente")
    .eq("tipo", "revision")
    .maybeSingle();
  const acta = data as ActaLibro | null;
  const d = acta?.datos;
  if (
    !acta?.revision_id ||
    !d?.revisor?.nombre ||
    !d.obra_titulo ||
    !d.capitulo?.titulo ||
    !Number.isInteger(d.capitulo.numero) ||
    d.capitulo.numero < 1 ||
    d.capitulo.numero === NUMERO_CAPITULO_PRUEBA
  )
    return { ok: false, error: errorActa };
  const { data: revision } = await admin
    .from("libro_revisiones")
    .select("id")
    .eq("id", acta.revision_id)
    .eq("capitulo_id", acta.capitulo_id)
    .eq("estado", "emitida")
    .maybeSingle();
  if (!revision) return { ok: false, error: errorActa };

  const codigo = codigoConstancia(actaId);
  const previa = await registroConstancia(codigo);
  if (previa) {
    if ((await verificarConstancia(codigo))?.estado !== "vigente")
      return { ok: false, error: errorActa };
    return { ok: true, data: { folio: previa.folio } };
  }
  const base = urlBase();
  if (!emisionHabilitada() || !base.startsWith("https://"))
    return { ok: false, error: errorPlantilla };
  const almacen = admin.storage.from(BUCKET_LIBRO);
  const fecha = diaMexico(new Date());
  const folio = "CRP-" + acta.anio + "-" + String(acta.consecutivo).padStart(3, "0");
  const { data: fondo } = await almacen.download(
    "plantillas/constancia-" + fecha.slice(0, 4) + ".pdf",
  );
  if (!fondo) return { ok: false, error: errorPlantilla };

  let pdf: Uint8Array;
  try {
    pdf = await generarConstancia(new Uint8Array(await fondo.arrayBuffer()), {
      revisor: d.revisor,
      obra_titulo: d.obra_titulo,
      capitulo: d.capitulo,
      fecha,
      folio,
      // UUID en mayúsculas para el modo alfanumérico del QR.
      url: base + RUTA_LIBRO + "/v/constancia/" + codigo.toUpperCase(),
    });
  } catch {
    return { ok: false, error: errorPlantilla };
  }
  const sha256 = sha256Hex(pdf);
  const ruta = pathActaLibro(acta.capitulo_id, folio + "-" + randomUUID(), sha256);
  const { error: subida } = await almacen.upload(ruta, pdf, {
    contentType: "application/pdf",
    upsert: false,
  });
  if (subida) return { ok: false, error: "No se pudo guardar la constancia." };
  const { data: vigente } = await admin
    .from("libro_actas")
    .select("id")
    .eq("id", actaId)
    .eq("estado", "vigente")
    .maybeSingle();
  if (!vigente) {
    await almacen.remove([ruta]);
    return { ok: false, error: errorActa };
  }
  const detalle: RegistroConstancia = {
    acta_id: actaId,
    numero: d.capitulo.numero,
    folio,
    fecha,
    sha256,
    storage_path: ruta,
  };
  const { error } = await admin.from("libro_eventos").insert({
    id: codigo,
    tipo: EMISION_CONSTANCIA,
    capitulo_id: acta.capitulo_id,
    actor_email: u.email,
    detalle,
  });
  if (error) {
    // Un reintento concurrente pudo ganar. Nunca borremos su archivo, ni
    // el propio si se perdió la respuesta al registrar un alta correcta.
    const ganadora = await registroConstancia(codigo);
    if (ganadora && ganadora.storage_path !== ruta) await almacen.remove([ruta]);
    if (!ganadora) {
      if (error.code && /^[0-9A-Z]{5}$/.test(error.code)) await almacen.remove([ruta]);
      return { ok: false, error: "No se pudo confirmar el registro. Intenta de nuevo." };
    }
  }
  if ((await verificarConstancia(codigo))?.estado !== "vigente")
    return { ok: false, error: errorActa };
  revalidatePath(RUTA_LIBRO, "layout");
  return { ok: true, data: { folio } };
}
