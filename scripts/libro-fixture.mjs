/**
 * Ampliación del simulador local (`flujo-fixture.mjs`) para la sección de
 * revisión por pares del libro. Todo en memoria y con datos ficticios.
 *
 * Qué agrega:
 *   - Las tablas `libro_*` de la migración 029, con sus reglas únicas, sus
 *     `check`, el índice parcial de «una sola acta viva por revisión» y los
 *     borrados en cascada.
 *   - Acceso propio del libro: generar enlace (`/auth/v1/admin/generate_link`)
 *     y canjearlo una sola vez (`/auth/v1/verify`). El servidor puede leer una
 *     cuenta y escribir sus datos (`GET`/`PUT /auth/v1/admin/users/:id`).
 *   - Lo que la plataforma ofrece aparte y la sección NO debe aceptar: el
 *     registro público (`/auth/v1/signup`), que crea la cuenta sin confirmar
 *     con la contraseña de quien la pida; cambiar la contraseña con una
 *     sesión cualquiera (`PUT /auth/v1/user`) y entrar con ella
 *     (`/auth/v1/token`). Cada sesión lleva su identificador y con qué método
 *     se abrió.
 *   - Almacén: permiso de subida de un solo uso, subida directa desde el
 *     navegador (multipart), lectura por rangos y CORS.
 *
 * Migración 029: por omisión se da por APLICADA. Con
 * `/test/reset?esquema=sin029` las tablas `libro_*` responden PGRST205, como
 * una base que aún no la tiene (`con029` regresa al modo completo).
 *
 * Rutas de apoyo:
 *   GET /test/session?email=…   sesión de cualquier cuenta (comité o libro).
 *                               Por omisión, como abierta con un enlace de la
 *                               sección (queda anotada); `&anotada=0`, abierta
 *                               en otra parte de la plataforma;
 *                               `&metodo=password`, «con contraseña»
 *   GET /test/cambiar-correo?email=…&nuevo=…  la cuenta pasa a otro correo
 *                               (sus enlaces pendientes NO se anulan, para
 *                               ensayar la comprobación propia de la sección)
 *   GET /test/confirmar-cuenta?email=…  el dueño confirma su correo por la
 *                               vía de la plataforma (no por el libro)
 *   GET /test/metadatos?email=… datos de la cuenta que escribió el servidor
 *   GET /test/enlaces           enlaces de acceso generados (no se envía correo),
 *                               con el sello correcto y con sellos alterados
 *   GET /test/enlaces-anulados  enlaces que dejó sin efecto un cambio de contraseña
 *   GET /test/enlaces?expirar=1 los da por vencidos
 *   GET /test/columnas-libro    columnas que la app ha leído o escrito en cada
 *                               tabla `libro_*`. El simulador no conoce el
 *                               esquema (acepta cualquier nombre de columna),
 *                               así que esta lista se coteja aparte contra la
 *                               migración 029 aplicada en un Postgres real.
 */
import crypto from "node:crypto";

const uid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

/** Cuentas que nacieron con un enlace del libro (aún sin fila en `usuarios`). */
const cuentasLibro = [];
/** Contraseñas de la plataforma (registro o cambio): correo → contraseña. */
const contrasenas = new Map();
/** Enlaces de acceso emitidos. */
const enlaces = [];
/** Datos de cuenta que solo escribe el servidor: id de la cuenta → objeto. */
const metadatos = new Map();
/** Correos de cuentas que aún no confirman su buzón. */
const sinConfirmar = new Set();
/** Permisos de subida vigentes: token → "bucket/ruta". */
const permisosSubida = new Map();
/** Sesiones abiertas: llave de renovación → { authId, metodo, sesionId, momento }. */
const sesionesAbiertas = new Map();
/** Enlaces que quedaron sin efecto porque a la cuenta le cambiaron la contraseña. */
let enlacesAnulados = 0;
/** Como el servicio real: cambiar la contraseña invalida los enlaces pendientes. */
function anularEnlacesPendientes(correo) {
  for (let i = enlaces.length - 1; i >= 0; i--) {
    if (enlaces[i].email === correo && !enlaces[i].usado) {
      enlaces.splice(i, 1);
      enlacesAnulados++;
    }
  }
}
/** Retraso artificial (ms) al consultar la cuenta, para ensayar carreras. */
let retrasoCuentaMs = 0;
let sin029 = false;

/** El mismo sello que la app pone en sus enlaces (misma llave que le da `arrancar.sh`). */
const calcular = (texto) =>
  crypto
    .createHmac("sha256", process.env.SUPABASE_SERVICE_ROLE_KEY ?? "ceics-local-fixture")
    .update(texto)
    .digest("base64url");
const selloDeEnlace = (tokenHash, cuentaId, correo) =>
  `${calcular(`libro-enlace:${tokenHash}`)}.${calcular(`libro-enlace-cuenta:${tokenHash}:${cuentaId}:${correo}`)}`;
const alterar = (t) => t.slice(0, -1) + (t.endsWith("A") ? "B" : "A");
/** "tabla.columna" → usos ("leer", "filtrar", "ordenar", "escribir"). */
const columnasUsadas = new Map();

function anotar(tabla, columna, uso) {
  // `datos->revisor->>email` → `datos`; `alias:columna` → `columna`.
  const limpia = String(columna).split("->")[0].split("::")[0].split(":").pop().replace(/"/g, "").trim();
  if (!limpia || limpia === "*") return;
  const clave = `${tabla}.${limpia}`;
  if (!columnasUsadas.has(clave)) columnasUsadas.set(clave, new Set());
  columnasUsadas.get(clave).add(uso);
}

async function anotarColumnas(tabla, url, req, leerCuerpo) {
  const SIN_COLUMNA = new Set(["select", "order", "limit", "offset", "on_conflict", "columns"]);
  for (const [clave, valor] of url.searchParams) {
    if (clave === "select") {
      // Sin recursos embebidos: las consultas del libro son de una sola tabla.
      for (const c of valor.split(",")) anotar(tabla, c.includes("(") ? `${c} (embebido)` : c, "leer");
    } else if (clave === "order") {
      for (const c of valor.split(",")) anotar(tabla, c.split(".")[0], "ordenar");
    } else if (clave === "on_conflict" || clave === "columns") {
      for (const c of valor.split(",")) anotar(tabla, c, "escribir");
    } else if (clave === "or" || clave === "and" || clave.startsWith("not.")) {
      for (const m of valor.matchAll(/([a-z_][a-z0-9_]*)\.(?:not\.)?(?:eq|neq|in|is|gt|gte|lt|lte|like|ilike)\./g))
        anotar(tabla, m[1], "filtrar");
    } else if (!SIN_COLUMNA.has(clave)) {
      anotar(tabla, clave, "filtrar");
    }
  }
  if (req.method === "POST" || req.method === "PATCH") {
    try {
      const cuerpo = JSON.parse((await leerCuerpo(req)).toString() || "null");
      for (const fila of Array.isArray(cuerpo) ? cuerpo : [cuerpo])
        if (fila && typeof fila === "object") for (const c of Object.keys(fila)) anotar(tabla, c, "escribir");
    } catch {
      // Cuerpo que no es JSON: nada que anotar.
    }
  }
}

const BUCKET = "libro";
const MIME_PERMITIDOS = ["application/pdf", "image/png"];
const LIMITE_BYTES = 52_428_800;

export const TABLAS_LIBRO = [
  "libro_config",
  "libro_equipo",
  "libro_capitulos",
  "libro_capitulo_versiones",
  "libro_perfiles",
  "libro_asignaciones",
  "libro_revisiones",
  "libro_observaciones",
  "libro_actas",
  "libro_eventos",
];

export function sembrarLibro({ fixture, users }) {
  cuentasLibro.length = 0;
  contrasenas.clear();
  enlaces.length = 0;
  metadatos.clear();
  sinConfirmar.clear();
  permisosSubida.clear();
  sesionesAbiertas.clear();
  enlacesAnulados = 0;
  retrasoCuentaMs = 0;
  for (const tabla of TABLAS_LIBRO) fixture[tabla] = [];
  const ahora = new Date().toISOString();
  fixture.libro_config.push({
    id: 1,
    titulo_obra: "Obra ficticia para pruebas",
    encabezado_linea3: "DEPARTAMENTO DE CLÍNICAS",
    adscripcion_revisores:
      "Departamento de Clínicas, División de Salud, Centro Universitario de Tlajomulco, Universidad de Guadalajara",
    cargo_revisor_linea: "Departamento de Clínicas · División de Salud",
    prefijo_folio: "RP-IC",
    lema_anual: "",
    declaracion_revisor:
      "Quien suscribe declara que no es autor(a) ni coautor(a) del capítulo revisado y que no tiene conflicto de interés respecto de su contenido.",
    registro_abierto: true,
    tope_correos_dia: 80,
    formulario_editorial: null,
    updated_at: ahora,
  });
  // Igual que la migración: el primer coordinador es quien tiene el rol de
  // presidente. (En el simulador todas las filas llevan `id`.)
  const presidente = users.find((u) => u.rol === "presidente");
  if (presidente)
    fixture.libro_equipo.push({
      id: uid(9001),
      email: presidente.email.toLowerCase(),
      nota: "Coordinación (alta inicial)",
      agregado_por_email: null,
      created_at: ahora,
    });
}

// ---------------------------------------------------------------------------
// Reglas de la migración 029
// ---------------------------------------------------------------------------
export const UNICOS_LIBRO = {
  libro_equipo: [["email"]],
  libro_capitulos: [["numero"]],
  libro_capitulo_versiones: [["capitulo_id", "version"], ["storage_path"]],
  libro_perfiles: [["usuario_id"], ["email"]],
  libro_asignaciones: [["capitulo_id", "revisor_email"]],
  libro_revisiones: [["asignacion_id", "ronda"]],
  libro_observaciones: [["revision_id", "numero"]],
  libro_actas: [["folio"], ["anio", "consecutivo"]],
  libro_eventos: [["id"]],
};

const ahoraIso = () => new Date().toISOString();
export const POR_OMISION_LIBRO = {
  libro_equipo: () => ({ nota: null, agregado_por_email: null }),
  libro_capitulos: () => ({
    titulo: "",
    autores: null,
    estado: "en_revision",
    updated_at: ahoraIso(),
  }),
  libro_capitulo_versiones: () => ({
    nombre_original: null,
    tamano_bytes: null,
    nota: null,
    subido_por_email: null,
  }),
  libro_perfiles: () => ({
    usuario_ceics_id: null,
    grado: null,
    apellido_materno: null,
    firma_storage_path: null,
    firma_actualizada_at: null,
    firma_consentimiento_at: null,
    updated_at: ahoraIso(),
  }),
  libro_asignaciones: () => ({ activa: true, asignado_por_email: null }),
  libro_revisiones: () => ({
    ronda: 1,
    version_id: null,
    estado: "borrador",
    borrador: {},
    dictamen: null,
    comentario_general: null,
    formulario_respuestas: null,
    emitida_at: null,
    updated_at: ahoraIso(),
  }),
  libro_observaciones: () => ({
    ubicacion: "",
    respuesta: null,
    respondida_por_email: null,
    respondida_at: null,
    atendida: null,
    verificacion_comentario: null,
    verificada_at: null,
  }),
  libro_actas: () => ({
    revision_id: null,
    estado: "en_proceso",
    hash_folio: null,
    storage_path: null,
    sha256: null,
    datos: null,
    emitida_at: null,
    anulada_at: null,
    anulada_por_email: null,
    motivo_anulacion: null,
  }),
  libro_eventos: () => ({ actor_email: null, capitulo_id: null, detalle: null }),
};

const enMinusculas = (v) => typeof v === "string" && v === v.toLowerCase();
const entero = (v) => Number.isInteger(Number(v));

/** Nombre de la restricción `check` (o llave foránea) que la fila incumple. */
export function violaCheckLibro(tabla, fila, fixture) {
  const existe = (otra, id) => fixture[otra].some((r) => r.id === id);
  switch (tabla) {
    case "libro_config":
      if (!(Number(fila.tope_correos_dia) >= 0)) return "tope_correos_dia >= 0";
      if (Number(fila.id) !== 1) return "id = 1";
      return null;
    case "libro_equipo":
      return enMinusculas(fila.email) ? null : "email = lower(email)";
    case "libro_capitulos":
      if (!entero(fila.numero) || fila.numero < 0 || fila.numero > 999)
        return "numero between 0 and 999";
      if (!["en_revision", "en_correccion", "en_verificacion", "aprobado"].includes(fila.estado))
        return "libro_capitulos_estado_check";
      return null;
    case "libro_capitulo_versiones":
      if (!(Number(fila.version) >= 1)) return "version >= 1";
      if (!existe("libro_capitulos", fila.capitulo_id)) return "fk capitulo_id";
      return fila.storage_path ? null : "storage_path not null";
    case "libro_perfiles":
      if (!enMinusculas(fila.email)) return "email = lower(email)";
      if (!/^[0-9]{7,8}$/.test(String(fila.codigo_udg ?? ""))) return "codigo_udg ~ '^[0-9]{7,8}$'";
      if (!fila.nombre || !fila.apellido_paterno) return "nombre/apellido_paterno not null";
      if (!fila.usuario_id) return "usuario_id not null";
      if (fila.usuario_ceics_id != null &&
          (fila.usuario_ceics_id !== fila.usuario_id || !existe("usuarios", fila.usuario_ceics_id)))
        return "fk usuario_ceics_id → usuarios";
      return null;
    case "libro_asignaciones":
      if (!enMinusculas(fila.revisor_email)) return "revisor_email = lower(revisor_email)";
      return existe("libro_capitulos", fila.capitulo_id) ? null : "fk capitulo_id";
    case "libro_revisiones":
      if (!(Number(fila.ronda) >= 1)) return "ronda >= 1";
      if (!["borrador", "emitida"].includes(fila.estado)) return "libro_revisiones_estado_check";
      if (
        fila.dictamen != null &&
        !["aprobado", "aprobado_obs_menores", "aprobado_obs_mayores", "no_publicable", "conforme", "persisten_observaciones"].includes(fila.dictamen)
      )
        return "libro_revisiones_dictamen_check";
      if (!existe("libro_asignaciones", fila.asignacion_id)) return "fk asignacion_id";
      if (!fixture.libro_perfiles.some((p) => p.usuario_id === fila.revisor_usuario_id))
        return "fk revisor_usuario_id → libro_perfiles";
      return null;
    case "libro_observaciones":
      if (!(Number(fila.numero) >= 1)) return "numero >= 1";
      if (typeof fila.texto !== "string") return "texto not null";
      return existe("libro_revisiones", fila.revision_id) ? null : "fk revision_id";
    case "libro_actas":
      if (!["revision", "verificacion", "aprobacion_final", "formato_editorial"].includes(fila.tipo))
        return "libro_actas_tipo_check";
      if (!(Number(fila.consecutivo) >= 1)) return "consecutivo >= 1";
      if (!["en_proceso", "vigente", "anulada"].includes(fila.estado)) return "libro_actas_estado_check";
      if (!fila.folio || !entero(fila.anio) || !fila.fecha_emision) return "folio/anio/fecha_emision not null";
      return existe("libro_capitulos", fila.capitulo_id) ? null : "fk capitulo_id";
    case "libro_eventos":
      return fila.tipo ? null : "tipo not null";
    default:
      return null;
  }
}

/** Índices únicos que no caben en la tabla general (parciales o con nulos). */
export function violaUnicoLibro(tabla, fila, ignorarId, fixture) {
  if (tabla !== "libro_actas") return null;
  const otras = fixture.libro_actas.filter((r) => r.id !== ignorarId);
  if (fila.hash_folio != null && otras.some((r) => r.hash_folio === fila.hash_folio))
    return ["hash_folio"];
  // idx_libro_actas_revision_viva: una sola acta viva por revisión.
  const viva = (a) => a.tipo === "revision" && ["en_proceso", "vigente"].includes(a.estado);
  if (
    fila.revision_id != null &&
    viva(fila) &&
    otras.some((r) => viva(r) && r.revision_id === fila.revision_id)
  )
    return ["revision_id (acta viva)"];
  return null;
}

/** `on delete cascade` / `set null` de las tablas del libro. */
export function cascadaLibro(tabla, ids, fixture) {
  const quitar = (otra, columna) => {
    const borradas = new Set(
      fixture[otra].filter((f) => ids.has(f[columna])).map((f) => f.id),
    );
    fixture[otra] = fixture[otra].filter((f) => !ids.has(f[columna]));
    return borradas;
  };
  const anular = (otra, columna) => {
    for (const f of fixture[otra]) if (ids.has(f[columna])) f[columna] = null;
  };
  if (tabla === "libro_capitulos") {
    quitar("libro_capitulo_versiones", "capitulo_id");
    quitar("libro_actas", "capitulo_id");
    anular("libro_eventos", "capitulo_id");
    cascadaLibro("libro_asignaciones", quitar("libro_asignaciones", "capitulo_id"), fixture);
  }
  if (tabla === "libro_asignaciones")
    cascadaLibro("libro_revisiones", quitar("libro_revisiones", "asignacion_id"), fixture);
  if (tabla === "libro_revisiones") {
    quitar("libro_observaciones", "revision_id");
    anular("libro_actas", "revision_id");
  }
}

// ---------------------------------------------------------------------------
// Peticiones propias del libro
// ---------------------------------------------------------------------------
function partesMultipart(cuerpo, tipoContenido) {
  const limite = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(tipoContenido ?? "");
  if (!limite) return [];
  const marca = Buffer.from(`--${limite[1] ?? limite[2]}`);
  const partes = [];
  let desde = cuerpo.indexOf(marca);
  while (desde !== -1) {
    const hasta = cuerpo.indexOf(marca, desde + marca.length);
    if (hasta === -1) break;
    const trozo = cuerpo.subarray(desde + marca.length + 2, hasta - 2); // sin CRLF de los extremos
    const corte = trozo.indexOf("\r\n\r\n");
    if (corte !== -1) {
      const cabeceras = trozo.subarray(0, corte).toString("latin1");
      partes.push({
        esArchivo: /filename=/i.test(cabeceras),
        tipo: /content-type:\s*([^\r\n;]+)/i.exec(cabeceras)?.[1]?.trim() ?? null,
        bytes: trozo.subarray(corte + 4),
      });
    }
    desde = hasta;
  }
  return partes;
}

const subDe = (req) => {
  const carga = req.headers.authorization?.split(" ")[1]?.split(".")[1];
  try {
    return carga ? JSON.parse(Buffer.from(carga, "base64url").toString()).sub : null;
  } catch {
    return null;
  }
};

/**
 * Atiende lo que es propio del libro. Devuelve `true` si ya respondió; con
 * `false` la petición sigue su curso en el simulador general.
 */
export async function atenderLibro({ req, res, url, enviar, leerCuerpo, objetos, session, users, fixture }) {
  // CORS: el navegador sube los capítulos directo al almacén (otro origen).
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Headers", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET,HEAD,POST,PUT,PATCH,DELETE,OPTIONS");
  res.setHeader("Access-Control-Expose-Headers", "Content-Range");
  if (req.method === "OPTIONS") {
    res.writeHead(204);
    res.end();
    return true;
  }

  const cuentaPorCorreo = (correo) =>
    users.find((u) => u.authId && u.email === correo) ?? cuentasLibro.find((c) => c.email === correo);
  const ruta = url.pathname;

  /** Datos de la cuenta como los da el servicio (con lo que escribe el servidor). */
  const usuarioDe = (cuenta) => ({
    ...session(cuenta).user,
    app_metadata: { provider: "email", providers: ["email"], ...(metadatos.get(cuenta.authId) ?? {}) },
    email_confirmed_at: sinConfirmar.has(cuenta.email) ? null : "2026-01-01T00:00:00.000Z",
  });
  const cuentaPorId = (id) =>
    cuentasLibro.find((c) => c.authId === id) ?? users.find((u) => u.authId === id);
  /**
   * Sesión que, como las reales, lleva en su credencial a qué cuenta
   * pertenece, su identificador y con qué método se abrió y cuándo (`amr`):
   * "otp" para un enlace de correo, "password" para la contraseña. Renovarla
   * conserva identificador, método y momento.
   */
  const abrirSesion = (cuenta, metodo, antiguedadS = 0, previa = null) => {
    const base = session(cuenta);
    const ahoraS = Math.floor(Date.now() / 1000);
    const sesionId = previa?.sesionId ?? crypto.randomUUID();
    const momento = previa?.momento ?? ahoraS - antiguedadS;
    const carga = Buffer.from(
      JSON.stringify({
        sub: cuenta.authId,
        email: cuenta.email,
        role: "authenticated",
        aud: "authenticated",
        exp: ahoraS + 3600,
        session_id: sesionId,
        amr: [{ method: metodo, timestamp: momento }],
      }),
    ).toString("base64url");
    const renovacion = `rt-${crypto.randomUUID()}`;
    sesionesAbiertas.set(renovacion, { authId: cuenta.authId, metodo, sesionId, momento });
    return {
      sesionId,
      sesion: {
        ...base,
        access_token: `eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.${carga}.fixture`,
        refresh_token: renovacion,
        expires_in: 3600,
        expires_at: ahoraS + 3600,
        user: usuarioDe(cuenta),
      },
    };
  };
  const sesionCon = (cuenta, metodo, antiguedadS = 0) =>
    abrirSesion(cuenta, metodo, antiguedadS).sesion;
  /** Lo que la app anota al canjear un enlace suyo (ver `confianza.ts`). */
  const anotarSesionDeEnlace = (cuenta, sesionId) => {
    const datos = metadatos.get(cuenta.authId) ?? {};
    const previa = datos.libro_acceso?.correo === cuenta.email ? datos.libro_acceso : null;
    metadatos.set(cuenta.authId, {
      ...datos,
      libro_acceso: {
        correo: cuenta.email,
        sesiones: [...(previa?.sesiones ?? []), sesionId].slice(-8),
      },
    });
  };

  // ---- apoyo a pruebas
  if (ruta === "/test/reset") {
    const esquema = url.searchParams.get("esquema");
    if (esquema === "sin029") sin029 = true;
    if (esquema === "con029") sin029 = false;
    return false; // el simulador general vuelve a sembrar
  }
  if (ruta === "/test/session" && url.searchParams.has("email")) {
    // Por omisión, como si la persona hubiera entrado con un enlace de la
    // sección (sesión «otp» anotada en su cuenta). `?anotada=0`: sesión por
    // enlace abierta en otra parte de la plataforma. `?metodo=password`:
    // sesión abierta con contraseña (nunca queda anotada).
    const cuenta = cuentaPorCorreo(url.searchParams.get("email").toLowerCase());
    if (!cuenta) {
      enviar(404, { message: "Cuenta desconocida" });
      return true;
    }
    const metodo = url.searchParams.get("metodo") ?? "otp";
    const { sesion, sesionId } = abrirSesion(
      cuenta,
      metodo,
      Number(url.searchParams.get("antiguedad") ?? 0),
    );
    if (metodo === "otp" && url.searchParams.get("anotada") !== "0") {
      anotarSesionDeEnlace(cuenta, sesionId);
    }
    enviar(200, sesion);
    return true;
  }
  // El dueño de otro buzón aceptó el «cambio de correo» de una cuenta: la
  // cuenta conserva contraseña, sesiones y lo anotado, pero ya es de ese
  // correo. (El servicio real anula además sus enlaces pendientes; aquí se
  // conservan a propósito, para ensayar que la sección no depende de eso.)
  if (ruta === "/test/cambiar-correo" && url.searchParams.has("email")) {
    const anterior = url.searchParams.get("email").toLowerCase();
    const nuevo = String(url.searchParams.get("nuevo") ?? "").toLowerCase();
    const cuenta = cuentasLibro.find((c) => c.email === anterior);
    if (!cuenta || !nuevo || cuentaPorCorreo(nuevo)) {
      enviar(409, { message: "No se puede cambiar ese correo" });
      return true;
    }
    cuenta.email = nuevo;
    if (contrasenas.has(anterior)) {
      contrasenas.set(nuevo, contrasenas.get(anterior));
      contrasenas.delete(anterior);
    }
    enviar(200, { ok: true });
    return true;
  }
  if (ruta === "/test/retraso-cuenta") {
    retrasoCuentaMs = Number(url.searchParams.get("ms") ?? 0);
    enviar(200, { ms: retrasoCuentaMs });
    return true;
  }
  if (ruta === "/test/enlaces-anulados") {
    enviar(200, { total: enlacesAnulados });
    return true;
  }
  // El dueño del buzón confirma su correo por la vía de la plataforma (no por
  // el enlace del libro): la contraseña que tuviera la cuenta empieza a servir.
  if (ruta === "/test/confirmar-cuenta" && url.searchParams.has("email")) {
    sinConfirmar.delete(url.searchParams.get("email").toLowerCase());
    enviar(200, { ok: true });
    return true;
  }
  if (ruta === "/test/metadatos" && url.searchParams.has("email")) {
    const cuenta = cuentaPorCorreo(url.searchParams.get("email").toLowerCase());
    enviar(200, cuenta ? (metadatos.get(cuenta.authId) ?? {}) : null);
    return true;
  }
  if (ruta === "/test/enlaces") {
    if (url.searchParams.get("expirar") === "1") for (const e of enlaces) e.expira = 0;
    enviar(
      200,
      enlaces.map((e) => {
        const base = `/libro_IC_DRCBE/confirmar?token_hash=${e.token_hash}&type=${e.tipo}`;
        const [delEnlace, deLaCuenta] = selloDeEnlace(e.token_hash, e.authId, e.email).split(".");
        return {
          email: e.email,
          tipo: e.tipo,
          token_hash: e.token_hash,
          usado: e.usado,
          vencido: e.expira < Date.now(),
          ruta: `${base}&k=${delEnlace}.${deLaCuenta}`,
          // El mismo enlace sin el sello de la sección (como lo armaría un tercero).
          rutaSinSello: base,
          // Con la primera mitad del sello alterada (no es un enlace de la sección).
          rutaSelloAjeno: `${base}&k=${alterar(delEnlace)}.${deLaCuenta}`,
          // Con la segunda mitad alterada (enlace de la sección, pero de otra cuenta).
          rutaOtraCuenta: `${base}&k=${delEnlace}.${alterar(deLaCuenta)}`,
        };
      }),
    );
    return true;
  }

  if (ruta === "/test/columnas-libro") {
    enviar(
      200,
      [...columnasUsadas].map(([clave, usos]) => ({ columna: clave, usos: [...usos].sort() })).sort((a, b) => a.columna.localeCompare(b.columna)),
    );
    return true;
  }
  if (ruta.startsWith("/rest/v1/libro_"))
    await anotarColumnas(ruta.slice("/rest/v1/".length), url, req, leerCuerpo);

  // ---- base sin la migración 029
  if (sin029 && TABLAS_LIBRO.some((t) => ruta === `/rest/v1/${t}`)) {
    enviar(404, {
      code: "PGRST205",
      details: null,
      hint: null,
      message: `Could not find the table 'public.${ruta.slice("/rest/v1/".length)}' in the schema cache`,
    });
    return true;
  }

  // ---- registro público de la plataforma: crea la cuenta SIN confirmar, con
  //      la contraseña que diga quien la pide (sea o no el dueño del correo)
  if (ruta === "/auth/v1/signup" && req.method === "POST") {
    const cuerpo = JSON.parse((await leerCuerpo(req)).toString() || "{}");
    const correo = String(cuerpo.email ?? "").toLowerCase();
    let cuenta = cuentaPorCorreo(correo);
    if (!cuenta) {
      cuenta = { authId: crypto.randomUUID(), email: correo };
      cuentasLibro.push(cuenta);
      sinConfirmar.add(correo);
      contrasenas.set(correo, String(cuerpo.password ?? ""));
    }
    // Una cuenta que ya existía no se modifica; la respuesta no lo delata.
    enviar(200, { ...usuarioDe(cuenta), identities: [] });
    return true;
  }

  // ---- el servidor lee una cuenta o escribe sus datos (sesiones anotadas,
  //      contraseña al azar)
  const PREFIJO_ADMIN = "/auth/v1/admin/users/";
  if (ruta.startsWith(PREFIJO_ADMIN) && (req.method === "PUT" || req.method === "GET")) {
    const id = ruta.slice(PREFIJO_ADMIN.length);
    const cuenta = users.find((u) => u.authId === id) ?? cuentasLibro.find((c) => c.authId === id);
    if (!cuenta) {
      enviar(404, { code: 404, error_code: "user_not_found", msg: "User not found" });
      return true;
    }
    if (req.method === "GET") {
      enviar(200, usuarioDe(cuenta));
      return true;
    }
    const cuerpo = JSON.parse((await leerCuerpo(req)).toString() || "{}");
    if (cuerpo.app_metadata && typeof cuerpo.app_metadata === "object") {
      metadatos.set(id, { ...(metadatos.get(id) ?? {}), ...cuerpo.app_metadata });
    }
    if (typeof cuerpo.password === "string") {
      contrasenas.set(cuenta.email, cuerpo.password);
      anularEnlacesPendientes(cuenta.email);
    }
    enviar(200, usuarioDe(cuenta));
    return true;
  }

  // ---- acceso: generar enlace
  if (ruta === "/auth/v1/admin/generate_link" && req.method === "POST") {
    const cuerpo = JSON.parse((await leerCuerpo(req)).toString() || "{}");
    const correo = String(cuerpo.email ?? "").toLowerCase();
    let cuenta = cuentaPorCorreo(correo);
    let tipo = cuerpo.type;
    if (tipo === "magiclink") {
      // Igual que el servicio real: si no existe la cuenta, la crea y el
      // enlace resulta de tipo `signup`.
      if (!cuenta) tipo = "signup";
    } else if (tipo === "invite") {
      if (cuenta) {
        enviar(422, {
          code: 422,
          error_code: "email_exists",
          msg: "A user with this email address has already been registered",
        });
        return true;
      }
    } else {
      enviar(400, { code: 400, error_code: "validation_failed", msg: `Tipo no simulado: ${tipo}` });
      return true;
    }
    if (!cuenta) {
      cuenta = { authId: crypto.randomUUID(), email: correo };
      cuentasLibro.push(cuenta);
      sinConfirmar.add(correo);
    }
    const token_hash = crypto.randomBytes(28).toString("hex");
    enlaces.push({ email: correo, authId: cuenta.authId, token_hash, tipo, usado: false, expira: Date.now() + 3_600_000 });
    enviar(200, {
      ...usuarioDe(cuenta),
      action_link: `http://127.0.0.1:4319/auth/v1/verify?token=${token_hash}&type=${tipo}`,
      email_otp: "000000",
      hashed_token: token_hash,
      redirect_to: "",
      verification_type: tipo,
    });
    return true;
  }

  // ---- acceso: canjear el enlace (un solo uso)
  if (ruta === "/auth/v1/verify" && req.method === "POST") {
    const cuerpo = JSON.parse((await leerCuerpo(req)).toString() || "{}");
    const enlace = enlaces.find((e) => e.token_hash === cuerpo.token_hash);
    const tipoValido = enlace && (cuerpo.type === enlace.tipo || cuerpo.type === "email");
    if (!enlace || !tipoValido || enlace.usado || enlace.expira < Date.now()) {
      enviar(403, {
        code: 403,
        error_code: "otp_expired",
        msg: "Email link is invalid or has expired",
      });
      return true;
    }
    enlace.usado = true;
    // Canjear el enlace confirma el buzón y abre una sesión «por enlace» de la
    // cuenta para la que se generó (tenga hoy el correo que tenga).
    const cuenta = cuentaPorId(enlace.authId);
    sinConfirmar.delete(cuenta.email);
    enviar(200, sesionCon(cuenta, "otp"));
    return true;
  }

  // ---- cuenta con sesión: sus datos (con lo que escribe el servidor) y el
  //      cambio de contraseña que la plataforma permite a cualquier sesión
  if (ruta === "/auth/v1/user") {
    const sub = subDe(req);
    const cuenta = cuentaPorId(sub);
    if (!cuenta) return false;
    if (retrasoCuentaMs > 0) await new Promise((ok) => setTimeout(ok, retrasoCuentaMs));
    if (req.method === "PUT") {
      const cuerpo = JSON.parse((await leerCuerpo(req)).toString() || "{}");
      if (typeof cuerpo.password === "string") {
        if (contrasenas.get(cuenta.email) === cuerpo.password) {
          enviar(422, {
            code: 422,
            error_code: "same_password",
            msg: "New password should be different from the old password.",
          });
          return true;
        }
        contrasenas.set(cuenta.email, cuerpo.password);
        anularEnlacesPendientes(cuenta.email);
      }
    }
    enviar(200, usuarioDe(cuenta));
    return true;
  }

  // ---- renovación de una sesión: devuelve la de ESA llave, sea de quien sea
  if (ruta === "/auth/v1/token" && url.searchParams.get("grant_type") === "refresh_token") {
    const cuerpo = JSON.parse((await leerCuerpo(req)).toString() || "{}");
    const previa = sesionesAbiertas.get(cuerpo.refresh_token);
    const cuenta = previa && cuentaPorId(previa.authId);
    if (!cuenta) return false;
    enviar(200, abrirSesion(cuenta, previa.metodo, 0, previa).sesion);
    return true;
  }

  // ---- entrada con contraseña (solo se valida a quien tiene una simulada)
  if (ruta === "/auth/v1/token" && url.searchParams.get("grant_type") === "password") {
    const cuerpo = JSON.parse((await leerCuerpo(req)).toString() || "{}");
    const correo = String(cuerpo.email ?? "").toLowerCase();
    const cuenta = cuentaPorCorreo(correo);
    const delLibro = cuentasLibro.some((c) => c.email === correo);
    if (cuenta && sinConfirmar.has(correo)) {
      enviar(400, { code: 400, error_code: "email_not_confirmed", msg: "Email not confirmed" });
      return true;
    }
    if (contrasenas.has(correo) || delLibro || !cuenta) {
      cuenta && contrasenas.get(correo) === cuerpo.password
        ? enviar(200, sesionCon(cuenta, "password"))
        : enviar(400, {
            code: 400,
            error_code: "invalid_credentials",
            msg: "Invalid login credentials",
          });
      return true;
    }
    // Cuenta del comité sin contraseña simulada: entra con cualquiera, como
    // siempre; la sesión queda anotada como abierta con contraseña.
    enviar(200, sesionCon(cuenta, "password"));
    return true;
  }

  // ---- almacén: permiso de subida y subida directa
  const PREFIJO_SUBIDA = "/storage/v1/object/upload/sign/";
  if (ruta.startsWith(PREFIJO_SUBIDA)) {
    const clave = decodeURIComponent(ruta.slice(PREFIJO_SUBIDA.length));
    if (req.method === "POST") {
      if (objetos.has(clave)) {
        enviar(409, { statusCode: "409", error: "Duplicate", message: "The resource already exists" });
        return true;
      }
      const token = crypto.randomBytes(24).toString("hex");
      permisosSubida.set(token, clave);
      enviar(200, { url: `/object/upload/sign/${clave}?token=${token}` });
      return true;
    }
    if (req.method === "PUT") {
      const token = url.searchParams.get("token");
      if (permisosSubida.get(token) !== clave) {
        enviar(400, { statusCode: "400", error: "InvalidSignature", message: "Invalid signature" });
        return true;
      }
      const cuerpo = await leerCuerpo(req);
      const tipoPeticion = req.headers["content-type"] ?? "";
      const archivo = /multipart\/form-data/i.test(tipoPeticion)
        ? partesMultipart(cuerpo, tipoPeticion).find((p) => p.esArchivo)
        : { tipo: tipoPeticion.split(";")[0], bytes: cuerpo };
      if (!archivo) {
        enviar(400, { statusCode: "400", error: "InvalidRequest", message: "Sin archivo" });
        return true;
      }
      if (clave.startsWith(`${BUCKET}/`)) {
        if (!MIME_PERMITIDOS.includes(archivo.tipo)) {
          enviar(415, {
            statusCode: "415",
            error: "invalid_mime_type",
            message: `mime type ${archivo.tipo} is not supported`,
          });
          return true;
        }
        if (archivo.bytes.length > LIMITE_BYTES) {
          enviar(413, {
            statusCode: "413",
            error: "Payload too large",
            message: "The object exceeded the maximum allowed size",
          });
          return true;
        }
      }
      permisosSubida.delete(token);
      objetos.set(clave, { bytes: Buffer.from(archivo.bytes), tipo: archivo.tipo });
      enviar(200, { Key: clave });
      return true;
    }
  }

  // ---- almacén: lectura por rangos (así se revisa el encabezado de un PDF
  //      sin bajarlo completo)
  if (ruta.startsWith("/storage/v1/object/") && req.method === "GET" && req.headers.range) {
    let clave = decodeURIComponent(ruta.slice("/storage/v1/object/".length));
    for (const prefijo of ["sign/", "authenticated/", "public/"])
      if (clave.startsWith(prefijo)) clave = clave.slice(prefijo.length);
    const objeto = objetos.get(clave);
    const rango = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range);
    if (!objeto || !rango) return false;
    const total = objeto.bytes.length;
    const inicio = Number(rango[1]);
    const fin = Math.min(rango[2] === "" ? total - 1 : Number(rango[2]), total - 1);
    if (inicio > fin) {
      res.writeHead(416, { "Content-Range": `bytes */${total}` });
      res.end();
      return true;
    }
    const trozo = objeto.bytes.subarray(inicio, fin + 1);
    res.writeHead(206, {
      "Content-Type": objeto.tipo,
      "Content-Length": trozo.length,
      "Content-Range": `bytes ${inicio}-${fin}/${total}`,
      "Accept-Ranges": "bytes",
    });
    res.end(trozo);
    return true;
  }

  return false;
}
