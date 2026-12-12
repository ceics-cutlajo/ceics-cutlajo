"use server";

/**
 * Entrada a la sección del libro: SOLO con un enlace al correo institucional.
 * No hay entrada con contraseña (ver `confianza.ts`).
 *
 * Es independiente del acceso del comité (`src/lib/auth/actions.ts` no se
 * toca): el enlace se genera en el servidor, viaja por el servicio de correo
 * de la plataforma y se confirma con un botón en `/confirmar`, de modo que
 * funciona en cualquier dispositivo y los filtros de correo no lo consumen.
 */
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { correoLibroSchema } from "./correos";
import { aceptarInvitacion, admiteAccesoLibro, estadoInvitacion } from "./invitacion";
import { invitacionPendiente } from "./sesion";
import {
  CORREO_ACCESO_MAX_POR_PERSONA_DIA,
  CORREO_ACCESO_PAUSA_S,
  META_ACCESO,
} from "./constantes";
import { leerCredencial, leerMarca, marcaConSesion } from "./confianza";
import { anotarAcceso, anularContrasenaPrevia } from "./cuenta";
import { selloDeEnlace, selloDeLaCuenta, selloPropio } from "./sello";
import { RUTA_LIBRO } from "./rutas";
import { normalizarCorreo } from "./reglas";
import { obtenerConfigLibro } from "./queries";
import { enviarCorreoAcceso } from "./correo-acceso";
import { registrarEvento, urlBase } from "./bitacora";
import type { ResultadoAccion } from "./tipos";

const EVENTO_CORREO = "correo_acceso";
/** Petición que no genera correo (registro cerrado y correo sin invitación). */
const EVENTO_OMITIDO = "correo_acceso_omitido";
const EVENTO_TOPE = "correo_acceso_tope";

/** Tipos de enlace que se aceptan al confirmar. */
const TIPOS_ENLACE = ["signup", "magiclink", "invite", "email"] as const;
type TipoEnlace = (typeof TIPOS_ENLACE)[number];

type Admin = ReturnType<typeof createAdminClient>;

/** Deja constancia de que se alcanzó el tope diario; a lo más una por hora. */
async function anotarTopeAlcanzado(admin: Admin): Promise<void> {
  const haceUnaHora = new Date(Date.now() - 3_600_000).toISOString();
  const { count } = await admin
    .from("libro_eventos")
    .select("id", { count: "exact", head: true })
    .eq("tipo", EVENTO_TOPE)
    .gte("created_at", haceUnaHora);
  if ((count ?? 0) === 0) {
    await registrarEvento({ tipo: EVENTO_TOPE, actorEmail: null });
  }
}

/**
 * Pide un enlace de acceso. La respuesta es la misma exista o no la cuenta:
 * quien prueba correos ajenos no averigua quién está registrado.
 */
export async function solicitarEnlaceAction(
  formData: FormData,
): Promise<ResultadoAccion> {
  const parsed = correoLibroSchema.safeParse(formData.get("email") ?? "");
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.errors[0]?.message ?? "Correo inválido",
    };
  }
  const email = parsed.data;

  const config = await obtenerConfigLibro();
  if (!config) {
    return {
      ok: false,
      error: "La sección aún no está disponible. Intenta más tarde.",
    };
  }

  const admin = createAdminClient();
  const noSePudo =
    "No se pudo preparar tu enlace de acceso. Intenta de nuevo en unos minutos.";

  // Misma respuesta y topes para quien no está invitado, sin enviar correo.
  const invitado = await admiteAccesoLibro(admin, email, config.registro_abierto);

  // El intento se anota ANTES de contar: así dos peticiones simultáneas se ven
  // una a la otra y los topes no se rebasan por llegar al mismo tiempo. Si la
  // petición se rechaza, su anotación se retira y no consume el cupo del día.
  const { data: propio, error: errorAnotar } = await admin
    .from("libro_eventos")
    .insert({ tipo: invitado ? EVENTO_CORREO : EVENTO_OMITIDO, actor_email: email })
    .select("id, created_at")
    .single();
  if (errorAnotar || !propio) {
    console.error("[libro/acceso] no se pudo anotar la petición:", errorAnotar?.message);
    return { ok: false, error: noSePudo };
  }
  const retirar = async () => {
    await admin.from("libro_eventos").delete().eq("id", propio.id);
  };

  // Topes: por persona (uno por minuto, pocos al día) y global diario. Así un
  // abuso de este formulario no agota el envío de correos del comité.
  const haceUnDia = new Date(Date.now() - 86_400_000).toISOString();
  const [propios, globales] = await Promise.all([
    admin
      .from("libro_eventos")
      .select("id, created_at")
      .in("tipo", [EVENTO_CORREO, EVENTO_OMITIDO])
      .eq("actor_email", email)
      .gte("created_at", haceUnDia),
    admin
      .from("libro_eventos")
      .select("id", { count: "exact", head: true })
      .eq("tipo", EVENTO_CORREO)
      .gte("created_at", haceUnDia),
  ]);
  if (propios.error || globales.error) {
    // Sin poder contar no se envía nada.
    await retirar();
    console.error(
      "[libro/acceso] no se pudieron leer los topes:",
      propios.error?.message ?? globales.error?.message,
    );
    return { ok: false, error: noSePudo };
  }

  const delDia = (propios.data ?? []) as Array<{ id: string | number; created_at: string }>;
  const momentoDe = (e: { created_at: string }) => new Date(e.created_at).getTime();
  const miMomento = momentoDe(propio);
  // De dos peticiones casi simultáneas pasa la que se anotó primero (si
  // coinciden al milisegundo, decide el identificador: nunca pasan las dos).
  const anterior = (e: { id: string | number; created_at: string }) =>
    String(e.id) !== String(propio.id) &&
    (momentoDe(e) < miMomento ||
      (momentoDe(e) === miMomento && String(e.id) < String(propio.id)));
  const reciente = delDia.some(
    (e) => anterior(e) && miMomento - momentoDe(e) < CORREO_ACCESO_PAUSA_S * 1000,
  );
  if (reciente) {
    await retirar();
    return {
      ok: false,
      error:
        "Ya se pidió un enlace para este correo hace menos de un minuto. Revisa tu bandeja de entrada (y la de correo no deseado) antes de pedir otro.",
    };
  }
  if (delDia.length > CORREO_ACCESO_MAX_POR_PERSONA_DIA) {
    await retirar();
    return {
      ok: false,
      error:
        "Se alcanzó el máximo de enlaces por día para este correo. Intenta mañana o avisa a la coordinación.",
    };
  }
  // La cuenta global ya incluye esta petición cuando sí genera correo.
  const enviadosHoy = (globales.count ?? 0) + (invitado ? 0 : 1);
  if (enviadosHoy > config.tope_correos_dia) {
    await retirar();
    await anotarTopeAlcanzado(admin);
    return {
      ok: false,
      error:
        "Por hoy se alcanzó el límite de correos de acceso. Intenta mañana o avisa a la coordinación.",
    };
  }

  if (!invitado) return { ok: true };

  // `magiclink` crea la cuenta si no existía (el servicio responde entonces
  // con tipo `signup`); por eso se usa el tipo que devuelve, no el pedido.
  const generar = async () => {
    const g = await admin.auth.admin.generateLink({ type: "magiclink", email });
    return g.error || !g.data?.properties?.hashed_token
      ? admin.auth.admin.generateLink({ type: "invite", email })
      : g;
  };
  let generado = await generar();

  // Una cuenta que aún no confirma su correo pudo crearla un tercero, con su
  // propia contraseña, en el registro de la plataforma. Canjear este enlace
  // confirmará el correo, así que antes se anula esa contraseña: de otro
  // modo empezaría a servir en el resto de la plataforma. Como al cambiarla
  // el servicio invalida el enlace recién generado, se genera otro.
  const previa = generado.error ? null : generado.data?.user;
  if (previa && !previa.email_confirmed_at) {
    const anulacion = await anularContrasenaPrevia(previa.id);
    if (anulacion === "error") return { ok: false, error: noSePudo };
    if (anulacion === "anulada") generado = await generar();
  }
  const propiedades = generado.data?.properties;
  const cuenta = generado.error ? null : generado.data?.user;
  if (generado.error || !propiedades?.hashed_token || !cuenta?.id || !cuenta.email) {
    console.error(
      "[libro/acceso] no se pudo generar el enlace:",
      generado.error?.message ?? "respuesta incompleta",
    );
    return {
      ok: false,
      error: noSePudo,
    };
  }
  const tipo = (TIPOS_ENLACE as readonly string[]).includes(
    propiedades.verification_type,
  )
    ? propiedades.verification_type
    : "magiclink";

  // El sello acompaña al enlace: `/confirmar` solo canjea los que llevan el
  // de este servidor, es decir, los que la sección generó y envió, y solo
  // da por buena la sesión si es de esta cuenta y con este correo.
  const estado = await estadoInvitacion(admin, email, cuenta.id);
  if (estado === "error") return { ok: false, error: noSePudo };
  const invitacion = estado === "pendiente";
  const enlace =
    `${urlBase()}${RUTA_LIBRO}/confirmar` +
    `?token_hash=${encodeURIComponent(propiedades.hashed_token)}` +
    `&type=${encodeURIComponent(tipo)}` +
    `&k=${selloDeEnlace(propiedades.hashed_token, cuenta.id, normalizarCorreo(cuenta.email))}` +
    (invitacion ? "&invitacion=1" : "");

  const envio = await enviarCorreoAcceso({
    para: email,
    invitacion,
    enlace,
    tituloObra: config.titulo_obra,
  });
  if (!envio.ok) {
    return {
      ok: false,
      error:
        "No se pudo enviar el correo con tu enlace. Intenta de nuevo en unos minutos.",
    };
  }
  return { ok: true };
}

const confirmarSchema = z.object({
  token_hash: z.string().min(10).max(300),
  type: z.enum(TIPOS_ENLACE),
  k: z.string().min(40).max(140),
});

/**
 * Canjea el enlace del correo por una sesión. Se llama al pulsar el botón de
 * `/confirmar` (no al abrir la página), para que el enlace siga sirviendo
 * aunque un filtro de correo lo haya abierto antes.
 *
 * Solo canjea enlaces con el sello de este servidor y, al hacerlo, anota en
 * la cuenta la sesión que se abre: esa anotación es lo que después la deja
 * entrar (ver `confianza.ts`). Una sesión abierta por cualquier otra vía, con
 * enlace o sin él, no queda anotada. Tampoco se anota si la sesión resulta de
 * otra cuenta, o la cuenta ya no tiene el correo al que se envió el enlace.
 */
export async function confirmarAccesoAction(
  formData: FormData,
): Promise<ResultadoAccion> {
  const parsed = confirmarSchema.safeParse({
    token_hash: formData.get("token_hash"),
    type: formData.get("type"),
    k: formData.get("k"),
  });
  const vencido =
    "Este enlace venció o ya se usó. Pide uno nuevo desde la página de acceso.";
  if (!parsed.success) return { ok: false, error: vencido };
  if (!selloPropio(parsed.data.token_hash, parsed.data.k)) {
    return { ok: false, error: vencido };
  }

  const supabase = await createClient();
  const { data, error } = await supabase.auth.verifyOtp({
    token_hash: parsed.data.token_hash,
    type: parsed.data.type as TipoEnlace,
  });
  if (error || !data.session || !data.user?.email) {
    return { ok: false, error: vencido };
  }

  const credencial = leerCredencial(data.session.access_token);
  const correo = normalizarCorreo(data.user.email);
  const appMetadata = (data.user.app_metadata ?? {}) as Record<string, unknown>;
  const deLaCuenta = selloDeLaCuenta(
    parsed.data.token_hash,
    data.user.id,
    correo,
    parsed.data.k,
  );
  const config = await obtenerConfigLibro();
  if (
    deLaCuenta &&
    (!config || !(await admiteAccesoLibro(createAdminClient(), correo, config.registro_abierto)))
  ) {
    // La invitación pudo retirarse desde que se envió el correo.
    await supabase.auth.signOut({ scope: "local" });
    return { ok: false, error: "No se pudo completar tu acceso. Confirma tu asignación con la coordinación." };
  }
  const anotado =
    deLaCuenta &&
    !!credencial?.sesionId &&
    credencial.cuentaId === data.user.id &&
    (await anotarAcceso(
      data.user.id,
      appMetadata,
      marcaConSesion(leerMarca(appMetadata[META_ACCESO]), correo, credencial.sesionId),
    ));
  if (!anotado) {
    // Sin la anotación la sesión no serviría en la sección: mejor cerrarla y
    // decirlo que dejar a la persona dando vueltas.
    console.error(
      deLaCuenta
        ? "[libro/acceso] no se pudo anotar la sesión abierta por enlace"
        : "[libro/acceso] el enlace no corresponde a la cuenta o al correo de la sesión que abrió",
    );
    await supabase.auth.signOut({ scope: "local" });
    return {
      ok: false,
      error:
        "No se pudo completar tu acceso. Pide un enlace nuevo desde la página de acceso; si vuelve a pasar, avisa a la coordinación.",
    };
  }

  const admin = createAdminClient();
  const estado = await estadoInvitacion(admin, correo, data.user.id);
  revalidatePath(RUTA_LIBRO, "layout");
  if (estado === "error") redirect(`${RUTA_LIBRO}/aceptar?error=1`);
  if (estado === "pendiente") {
    if (formData.get("aceptar") !== "si") redirect(`${RUTA_LIBRO}/aceptar`);
    if (!(await aceptarInvitacion(admin, correo, data.user.id))) {
      redirect(`${RUTA_LIBRO}/aceptar?error=1`);
    }
  }
  redirect(`${RUTA_LIBRO}/bienvenida`);
}

export async function aceptarInvitacionAction(datos: FormData): Promise<void> {
  const pendiente = await invitacionPendiente();
  if (!pendiente || datos.get("correo") !== pendiente.email) redirect(RUTA_LIBRO);
  if (datos.get("aceptar") !== "si") redirect(`${RUTA_LIBRO}/aceptar`);
  if (!(await aceptarInvitacion(createAdminClient(), pendiente.email, pendiente.authId))) {
    redirect(`${RUTA_LIBRO}/aceptar?error=1`);
  }
  revalidatePath(RUTA_LIBRO, "layout");
  redirect(`${RUTA_LIBRO}/bienvenida`);
}

export async function salirLibroAction(): Promise<void> {
  const supabase = await createClient();
  await supabase.auth.signOut();
  revalidatePath(RUTA_LIBRO, "layout");
  redirect(`${RUTA_LIBRO}/ingresar`);
}
