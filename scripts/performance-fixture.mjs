/** Supabase sintético, SOLO loopback. No lee .env ni conecta servicios externos.
 * node scripts/performance-fixture.mjs
 * Para el build y next start: URL=http://127.0.0.1:4319, ambas keys=ceics-local-fixture.
 */
import http from "node:http";
import { pathToFileURL } from "node:url";

const uid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const date = new Date();
const year = date.getFullYear();
const stamp = `${year}-06-01T12:00:00Z`;
export const users = [
  "presidente",
  "comite_secretario",
  "comite_vocal",
  "investigador",
].map((rol, i) => ({
  id: uid(i + 1),
  authId: uid(i + 101),
  email: `${rol}.perf@academicos.udg.mx`,
  nombre: "Cuenta sintética",
  apellido_paterno: rol,
  apellido_materno: null,
  codigo_udg: "0000000",
  division: "Pruebas",
  departamento: "Pruebas",
  centro_universitario: "CUTLAJO",
  activo: true,
  email_verificado: true,
  rol,
}));
export const fixture = {
  usuarios: users,
  usuario_roles: users.map((u) => ({ usuario_id: u.id, rol: u.rol })),
  protocolos: Array.from({ length: 30 }, (_, i) => ({
    id: uid(i + 1000),
    clave: `${year}-${String(i + 1).padStart(3, "0")}`,
    titulo: `Protocolo sintético de rendimiento ${i + 1}`,
    resumen: "Datos exclusivamente sintéticos para verificación local.",
    estado: i === 29 ? "borrador" : i < 20 ? "en_revision_comite" : "aprobado",
    investigador_principal_id: users[3].id,
    numero_oficio: null,
    created_at: stamp,
    submitted_at: i === 29 ? null : stamp,
    dictaminado_at: i >= 20 && i < 29 ? stamp : null,
    fecha_aprobacion: null,
    fecha_vencimiento: null,
    ronda_actual: i === 0 ? 2 : 1,
    esperando_extraccion: false,
    extraccion_id: uid(3000 + i),
    objetivos_especificos: ["Objetivo sintético"],
    criterios_inclusion: [],
    criterios_exclusion: [],
    cronograma: [],
    objetivo_general: "Comprobar navegación local",
    metodologia: "Simulación sin participantes.",
    area_conocimiento_id: 3,
    tipo_investigacion_id: "ciencia_basica",
    clasificacion_riesgo: "sin_riesgo",
    involucra_humanos: false,
    involucra_menores: false,
    involucra_datos_geneticos: false,
    involucra_medicamento: false,
    solicita_dispensa_consentimiento: false,
    recomendacion_comite: null,
  })),
  protocolo_co_investigadores: [
    {
      id: uid(4000),
      protocolo_id: uid(1001),
      email: users[0].email.toUpperCase(),
      nombre: "Coautor sintético",
      apellido_paterno: "Prueba",
      orden: 1,
    },
  ],
  protocolo_documentos: [],
  protocolo_eventos: [],
  evaluaciones_bloques: [],
  extracciones_ia: Array.from({ length: 30 }, (_, i) => ({
    id: uid(3000 + i),
    protocolo_id: uid(1000 + i),
    estado: "completado",
    resultado_json: { campos: {}, alertas: [] },
  })),
  pre_informes: Array.from({ length: 29 }, (_, i) => ({
    id: uid(5000 + i),
    protocolo_id: uid(1000 + i),
    version: i === 0 ? 2 : 1,
    generado_at: stamp,
    modelo_usado: "simulacion-local",
    resumen_ejecutivo: "Análisis sintético ya completado.",
    contenido: { resumen_ejecutivo: "Análisis sintético.", bloques: {} },
    cumple_global: true,
    total_items_evaluados: 0,
    items_cumple: 0,
    items_no_cumple: 0,
    items_parcial: 0,
    items_no_aplica: 0,
    observaciones_criticas: [],
    sugerencias: [],
    duracion_segundos: 1,
  })),
  evaluaciones: [
    {
      id: uid(6000),
      protocolo_id: uid(1000),
      miembro_id: users[0].id,
      ronda: 2,
      voto_global: "aprobar",
      conflicto_interes: false,
      votado_at: stamp,
    },
    // La ronda histórica se coloca después: detecta mezclas no deterministas de rondas.
    {
      id: uid(6001),
      protocolo_id: uid(1000),
      miembro_id: users[0].id,
      ronda: 1,
      voto_global: "no_aprobar",
      conflicto_interes: false,
      votado_at: `${year}-05-01T12:00:00Z`,
    },
  ],
  actas: [],
  sesiones_comite: [
    {
      id: uid(7000),
      titulo: "Sesión sintética",
      fecha: `${year}-09-15`,
      hora_inicio: "12:00:00",
      hora_fin: "13:00:00",
      modalidad: "virtual",
      ubicacion: null,
      meet_link: "https://meet.example.test/prueba",
      meet_pin: "PIN-SOLO-COMITE",
      meet_telefono: "000",
      orden_del_dia: "ORDEN-INTERNA-SINTETICA",
      created_at: stamp,
    },
  ],
};

function authUser(u) {
  return {
    id: u.authId,
    email: u.email,
    aud: "authenticated",
    role: "authenticated",
    app_metadata: {},
    user_metadata: {},
    created_at: stamp,
  };
}
export function session(u) {
  const payload = Buffer.from(
    JSON.stringify({
      sub: u.authId,
      email: u.email,
      role: "authenticated",
      aud: "authenticated",
      exp: Math.floor(Date.now() / 1000) + 3600,
    }),
  ).toString("base64url");
  return {
    access_token: `eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.${payload}.fixture`,
    token_type: "bearer",
    refresh_token: "fixture",
    expires_in: 3600,
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    user: authUser(u),
  };
}
function matches(value, expression) {
  if (expression.startsWith("not."))
    return !matches(value, expression.slice(4));
  const n = expression.indexOf(".");
  const op = expression.slice(0, n);
  const arg = expression.slice(n + 1);
  if (op === "eq") return String(value) === arg;
  if (op === "neq") return String(value) !== arg;
  if (op === "is")
    return arg === "null" ? value == null : String(value) === arg;
  if (op === "in")
    return arg
      .slice(1, -1)
      .split(",")
      .map((x) => x.replaceAll('"', ""))
      .includes(String(value));
  if (op === "gte") return value != null && value >= arg;
  if (op === "lte") return value != null && value <= arg;
  if (op === "lt") return value != null && value < arg;
  if (op === "gt") return value != null && value > arg;
  throw new Error(`Operador de fixture no implementado: ${op}`);
}
export function queryRows(table, params) {
  if (!fixture[table])
    throw new Error(`Tabla de fixture desconocida: ${table}`);
  let rows = [...fixture[table]];
  for (const [key, expression] of params) {
    if (["select", "order", "limit", "offset"].includes(key)) continue;
    if (key === "or") {
      rows = rows.filter((row) =>
        expression
          .slice(1, -1)
          .split(",")
          .some((c) => {
            const n = c.indexOf(".");
            return matches(row[c.slice(0, n)], c.slice(n + 1));
          }),
      );
    } else rows = rows.filter((row) => matches(row[key], expression));
  }
  const order = params.get("order");
  if (order)
    rows.sort((a, b) => {
      for (const part of order.split(",")) {
        const [key, dir] = part.split(".");
        const d = String(a[key] ?? "").localeCompare(String(b[key] ?? ""));
        if (d) return dir === "desc" ? -d : d;
      }
      return 0;
    });
  const count = rows.length;
  rows = rows.slice(
    Number(params.get("offset") ?? 0),
    Number(params.get("offset") ?? 0) + Number(params.get("limit") ?? 1000),
  );
  // Campos relacionados empleados por las consultas reales.
  const select = params.get("select") ?? "*";
  rows = rows.map((row) => {
    const out = { ...row };
    if (
      select.includes("roles:usuario_roles!usuario_roles_usuario_id_fkey(rol)")
    )
      out.roles = fixture.usuario_roles
        .filter((r) => r.usuario_id === row.id)
        .map((r) => ({ rol: r.rol }));
    if (select.includes("usuarios:usuario_id("))
      out.usuarios = users.find((u) => u.id === row.usuario_id);
    if (select.includes("protocolo:protocolos("))
      out.protocolo = fixture.protocolos.find((p) => p.id === row.protocolo_id);
    return out;
  });
  return { rows, count };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  let calls = [];
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://127.0.0.1:4319");
    const send = (status, data) => {
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(data));
    };
    try {
      if (url.pathname === "/test/reset") {
        calls = [];
        return send(200, { ok: true });
      }
      if (url.pathname === "/test/calls") return send(200, calls);
      if (url.pathname === "/test/session")
        return send(
          200,
          session(
            users.find((u) => u.rol === url.searchParams.get("role")) ??
              users[0],
          ),
        );
      calls.push({ method: req.method, path: url.pathname, query: url.search });
      await new Promise((r) => setTimeout(r, 40)); // RTT idéntico antes/después; solo en este simulador.
      if (url.pathname === "/auth/v1/token") {
        let raw = "";
        for await (const chunk of req) raw += chunk;
        const body = JSON.parse(raw || "{}");
        const u = users.find((u) => u.email === body.email) ?? users[0];
        return send(200, session(u));
      }
      if (url.pathname === "/auth/v1/user") {
        const jwt = req.headers.authorization?.split(" ")[1];
        const payload = jwt?.split(".")[1];
        const id = payload
          ? JSON.parse(Buffer.from(payload, "base64url").toString()).sub
          : null;
        const u = users.find((u) => u.authId === id);
        return send(
          u ? 200 : 401,
          u ? authUser(u) : { message: "No autorizado" },
        );
      }
      if (url.pathname === "/auth/v1/logout") return send(200, {});
      if (url.pathname.startsWith("/rest/v1/")) {
        const table = url.pathname.slice("/rest/v1/".length);
        const { rows, count } = queryRows(table, url.searchParams);
        if (req.method === "PATCH") {
          if (!["protocolos", "sesiones_comite"].includes(table))
            return send(405, { message: "Escritura de fixture bloqueada" });
          let raw = "";
          for await (const chunk of req) raw += chunk;
          const body = JSON.parse(raw || "{}");
          // Solo guardado de formulario: prohibido cambiar estados, dictaminar o someter.
          if ("estado" in body || "ronda_actual" in body)
            return send(405, { message: "Proceso protegido" });
          for (const row of rows)
            Object.assign(
              fixture[table].find((p) => p.id === row.id),
              body,
            );
          return send(200, []);
        }
        if (!["GET", "HEAD"].includes(req.method))
          return send(405, { message: "Escritura de fixture bloqueada" });
        res.setHeader(
          "Content-Range",
          `0-${Math.max(rows.length - 1, 0)}/${count}`,
        );
        if (req.method === "HEAD") {
          res.writeHead(200);
          return res.end();
        }
        if (req.headers.accept?.includes("vnd.pgrst.object"))
          return rows.length === 1
            ? send(200, rows[0])
            : send(406, {
                code: "PGRST116",
                details: `The result contains ${rows.length} rows`,
              });
        return send(200, rows);
      }
      send(404, { message: "Ruta no implementada en fixture" });
    } catch (e) {
      send(500, { message: e.message });
    }
  });
  server.listen(4319, "127.0.0.1", () =>
    console.log(
      "Fixture CEICS en http://127.0.0.1:4319 (sin servicios externos)",
    ),
  );
}
