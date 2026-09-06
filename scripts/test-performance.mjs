/** Pruebas de consultas con las mismas fixtures del benchmark. No hay red ni credenciales. */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { test } from "node:test";
import { fixture, users, queryRows } from "./performance-fixture.mjs";
const require = createRequire(import.meta.url);
const ts = require("typescript");
const root = path.resolve(import.meta.dirname, "..");
let calls = [];
let current = users[0];
let failTable = null;

test("fecha del voto: servidor UTC y navegador en otra zona muestran la misma hora de Jalisco", () => {
  const previous = process.env.TZ;
  const outputs = [];
  try {
    for (const zone of ["UTC", "America/Mexico_City", "Asia/Tokyo"]) {
      process.env.TZ = zone;
      loaded.delete(path.resolve(root, "src/lib/evaluaciones/formato-fecha.ts"));
      const { formatearFechaVoto } = loadTs("src/lib/evaluaciones/formato-fecha.ts");
      outputs.push(formatearFechaVoto("2026-06-01T12:00:00Z"));
    }
    assert.equal(new Set(outputs).size, 1);
    assert.match(outputs[0], /6:00/);
  } finally {
    if (previous === undefined) delete process.env.TZ;
    else process.env.TZ = previous;
  }
});

test("fecha del voto: un timestamp UTC de madrugada conserva el día anterior en Jalisco", () => {
  const { formatearFechaVoto } = loadTs("src/lib/evaluaciones/formato-fecha.ts");
  assert.match(formatearFechaVoto("2026-06-01T03:00:00Z"), /31 de mayo de 2026/);
});

function admin() {
  return {
    from(table) {
      const params = new URLSearchParams();
      let object = false;
      const builder = {
        select(value) {
          params.set("select", value);
          return this;
        },
        eq(k, v) {
          params.append(k, `eq.${v}`);
          return this;
        },
        in(k, v) {
          params.append(k, `in.(${v.join(",")})`);
          return this;
        },
        not(k, op, v) {
          params.append(k, `not.${op}.${v}`);
          return this;
        },
        gte(k, v) {
          params.append(k, `gte.${v}`);
          return this;
        },
        or(v) {
          params.append("or", `(${v})`);
          return this;
        },
        order(k, opts = {}) {
          params.set(
            "order",
            [
              params.get("order"),
              `${k}.${opts.ascending === false ? "desc" : "asc"}`,
            ]
              .filter(Boolean)
              .join(","),
          );
          return this;
        },
        limit(n) {
          params.set("limit", n);
          return this;
        },
        range(from, to) {
          params.set("offset", from);
          params.set("limit", to - from + 1);
          return this;
        },
        single() {
          object = true;
          return this;
        },
        maybeSingle() {
          object = true;
          return this;
        },
        then(resolve, reject) {
          calls.push({ table, params: new URLSearchParams(params) });
          if (table === failTable)
            return Promise.resolve({
              data: null,
              error: { message: "Fallo sintético" },
            }).then(resolve, reject);
          try {
            const { rows, count } = queryRows(table, params);
            return Promise.resolve({
              data: object ? (rows[0] ?? null) : rows,
              error: null,
              count,
            }).then(resolve, reject);
          } catch (e) {
            return Promise.reject(e).then(resolve, reject);
          }
        },
      };
      return builder;
    },
  };
}
const loaded = new Map();
function loadTs(filename) {
  const absolute = path.resolve(root, filename);
  if (loaded.has(absolute)) return loaded.get(absolute).exports;
  const output = ts.transpileModule(fs.readFileSync(absolute, "utf8"), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
  }).outputText;
  const module = { exports: {} };
  loaded.set(absolute, module);
  const localRequire = (specifier) => {
    if (specifier === "next/navigation")
      return {
        redirect: (path) => {
          throw new Error("redirect:" + path);
        },
      };
    if (specifier === "@/lib/supabase/server")
      return {
        createClient: async () => ({
          auth: {
            getUser: async () => ({
              data: { user: { id: current.authId, email: current.email } },
            }),
          },
        }),
      };
    if (specifier === "react") return { cache: (fn) => fn }; // RSC real se comprueba en el benchmark HTTP.
    if (specifier === "@/lib/supabase/admin")
      return { createAdminClient: admin };
    if (specifier === "@/lib/auth/usuario-actual")
      return {
        obtenerUsuarioActual: async () => ({
          ...current,
          usuarioId: current.id,
          roles: [current.rol],
        }),
        esMiembroComite: (roles) => roles.some((r) => r !== "investigador"),
      };
    if (specifier.startsWith("@/") || specifier.startsWith(".")) {
      const target = specifier.startsWith("@/")
        ? path.join(root, "src", specifier.slice(2))
        : path.resolve(path.dirname(absolute), specifier);
      return loadTs(target + ".ts");
    }
    return require(specifier);
  };
  new Function("require", "module", "exports", output)(
    localRequire,
    module,
    module.exports,
  );
  return module.exports;
}
const transparency = loadTs("src/lib/evaluaciones/transparencia.ts");
const queries = loadTs("src/lib/protocolos/queries.ts");
const members = users
  .slice(0, 3)
  .map((u) => ({
    id: u.id,
    email: u.email,
    nombre: u.nombre,
    apellidoPaterno: u.apellido_paterno,
    esPresidente: u.rol === "presidente",
  }));
const context = fixture.protocolos
  .slice(0, 20)
  .map((p) => ({
    id: p.id,
    ronda_actual: p.ronda_actual,
    estado: p.estado,
    emailsConflicto:
      p.id === fixture.protocolos[1].id ? [users[0].email.toUpperCase()] : [],
  }));

test("20 expedientes con contexto reutilizado requieren una sola consulta de votos", async () => {
  calls = [];
  const result = await transparency.resumenVotacionProtocolos(
    context.map((c) => c.id),
    members,
    context,
  );
  assert.equal(result.size, 20);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].table, "evaluaciones");
  assert.equal(result.get(context[0].id)[0].voto, "aprobar");
  assert.equal(result.get(context[1].id)[0].estado, "conflicto");
  assert.equal(result.get(context[2].id)[0].estado, "pendiente");
});
test("sin contexto previo: cuatro consultas para todo el lote, nunca cuatro por expediente", async () => {
  calls = [];
  const result = await transparency.resumenVotacionProtocolos(
    context.map((c) => c.id),
    members,
  );
  assert.equal(result.size, 20);
  assert.equal(calls.length, 4);
});
test("IDs vacíos o repetidos no disparan consultas inútiles", async () => {
  calls = [];
  assert.equal(
    (await transparency.resumenVotacionProtocolos([], members)).size,
    0,
  );
  assert.equal(calls.length, 0);
  const result = await transparency.resumenVotacionProtocolos(
    [context[0].id, context[0].id],
    members,
    [context[0]],
  );
  assert.equal(result.size, 1);
  assert.equal(calls.length, 1);
});
test("no mezcla votos históricos con la ronda vigente ni cuenta votos futuros", () => {
  const c = { ...context[0], ronda_actual: 3 };
  const result = transparency.construirResumenVotos(
    c,
    members,
    fixture.evaluaciones,
  );
  assert.ok(result.every((v) => v.estado === "pendiente"));
  const future = [
    ...fixture.evaluaciones,
    { ...fixture.evaluaciones[0], ronda: 4, voto_global: "no_aprobar" },
  ];
  assert.equal(
    transparency.construirResumenVotos(context[0], members, future)[0].voto,
    "aprobar",
  );
});
test("correcciones menores y acta ratificada conservan la última ronda de votación completa", () => {
  for (const estado of ["correcciones_menores", "aprobado"]) {
    const result = transparency.construirResumenVotos(
      { ...context[0], ronda_actual: 3, estado },
      members,
      fixture.evaluaciones,
    );
    assert.equal(result[0].voto, "aprobar");
    assert.equal(result[1].estado, "pendiente");
  }
});
test("un fallo de lectura no se presenta como votos pendientes", async () => {
  failTable = "evaluaciones";
  try {
    await assert.rejects(
      transparency.resumenVotacionProtocolos([context[0].id], members, [
        context[0],
      ]),
      /No se pudo cargar/,
    );
  } finally {
    failTable = null;
  }
});
test("lectura ligera omite historial y extracción; la lectura por defecto los conserva", async () => {
  calls = [];
  await queries.obtenerProtocolo(context[0].id, {
    incluirEventos: false,
    incluirExtraccion: false,
  });
  assert.ok(
    !calls.some((c) =>
      ["protocolo_eventos", "extracciones_ia"].includes(c.table),
    ),
  );
  assert.ok(!calls.some((c) => c.table === "usuarios"));
  calls = [];
  await queries.obtenerProtocolo(context[0].id);
  assert.ok(calls.some((c) => c.table === "protocolo_eventos"));
  assert.ok(calls.some((c) => c.table === "extracciones_ia"));
});
test("investigador no ve bandeja ni borradores de otra cuenta", async () => {
  const previous = current;
  current = { ...users[3], id: "otra-cuenta" };
  try {
    calls = [];
    assert.deepEqual(await queries.listarBandejaComite(), []);
    assert.equal(calls.length, 0);
    assert.equal(
      await queries.obtenerProtocolo(fixture.protocolos[29].id),
      null,
    );
  } finally {
    current = previous;
  }
});
test("comité tampoco abre borradores ajenos; el propietario sí", async () => {
  assert.equal(await queries.obtenerProtocolo(fixture.protocolos[29].id), null);
  const previous = current;
  current = users[3];
  try {
    assert.equal(
      (await queries.obtenerProtocolo(fixture.protocolos[29].id)).esPropietario,
      true,
    );
  } finally {
    current = previous;
  }
});
test("la lectura paginada no trunca evaluaciones cuando exceden 1000 filas", async () => {
  const original = fixture.evaluaciones;
  fixture.evaluaciones = Array.from({ length: 1001 }, (_, i) => ({
    ...original[0],
    id: String(i).padStart(5, "0"),
    ronda: i + 1,
  }));
  try {
    calls = [];
    await transparency.resumenVotacionProtocolos([context[0].id], members, [
      context[0],
    ]);
    assert.equal(calls.length, 2);
    assert.equal(calls[1].params.get("offset"), "1000");
  } finally {
    fixture.evaluaciones = original;
  }
});

test("correo: se mantienen 600 ms entre envíos y un solo reintento de 1200 ms ante 429", async () => {
  const source = ts.transpileModule(
    fs.readFileSync(path.join(root, "src/lib/email/throttle.ts"), "utf8"),
    { compilerOptions: { module: ts.ModuleKind.CommonJS } },
  ).outputText;
  const mod = { exports: {} };
  const waits = [];
  new Function("module", "exports", "setTimeout", source)(
    mod,
    mod.exports,
    (fn, ms) => {
      waits.push(ms);
      fn();
    },
  );
  assert.equal(mod.exports.PAUSA_ENTRE_CORREOS_MS, 600);
  let sent = 0;
  assert.deepEqual(
    await mod.exports.enviarConReintento(async () =>
      ++sent === 1 ? { ok: false, error: "Resend HTTP 429" } : { ok: true },
    ),
    { ok: true },
  );
  assert.equal(sent, 2);
  assert.deepEqual(waits, [1200]);
  waits.length = 0;
  sent = 0;
  await mod.exports.enviarConReintento(async () => {
    sent++;
    return { ok: false, error: "Resend HTTP 500" };
  });
  assert.equal(sent, 1);
  assert.deepEqual(waits, []);
});

test("perfil y roles usan una sola consulta y mantienen distintos los dos IDs", async () => {
  const auth = loadTs("src/lib/auth/usuario-actual.ts");
  calls = [];
  const result = await auth.obtenerUsuarioActual();
  assert.equal(calls.length, 1);
  assert.equal(result.usuarioId, users[0].id);
  assert.equal(result.authId, users[0].authId);
  assert.deepEqual(result.roles, ["presidente"]);
  assert.ok(
    calls[0].params.get("select").includes("usuario_roles_usuario_id_fkey"),
  );
});
test("roles cambiados entre peticiones se vuelven a leer, sin heredar otra identidad", async () => {
  const auth = loadTs("src/lib/auth/usuario-actual.ts");
  const previous = current;
  current = users[3];
  try {
    const result = await auth.obtenerUsuarioActual();
    assert.deepEqual(result.roles, ["investigador"]);
    assert.equal(result.rolPrincipal, "investigador");
  } finally {
    current = previous;
  }
});

test("el lote conserva conflictos cuando hay más de 1000 coautores", async () => {
  const original = fixture.protocolo_co_investigadores;
  fixture.protocolo_co_investigadores = Array.from(
    { length: 1001 },
    (_, i) => ({
      id: String(i).padStart(5, "0"),
      protocolo_id: context[2].id,
      email: i === 1000 ? users[0].email : `sintetico${i}@example.test`,
    }),
  );
  try {
    calls = [];
    const result = await transparency.resumenVotacionProtocolos(
      [context[2].id],
      members,
    );
    assert.equal(result.get(context[2].id)[0].estado, "conflicto");
    assert.equal(
      calls.filter((c) => c.table === "protocolo_co_investigadores").length,
      2,
    );
  } finally {
    fixture.protocolo_co_investigadores = original;
  }
});

test("la bandeja reutiliza todos los coautores, incluidos los de la segunda página", async () => {
  const original = fixture.protocolo_co_investigadores;
  fixture.protocolo_co_investigadores = Array.from(
    { length: 1001 },
    (_, i) => ({
      id: String(i).padStart(5, "0"),
      protocolo_id: context[2].id,
      email: i === 1000 ? users[0].email : `sintetico${i}@example.test`,
    }),
  );
  try {
    calls = [];
    const bandeja = await queries.listarBandejaComite();
    const protocolo = bandeja.find((p) => p.id === context[2].id);
    assert.equal(protocolo.conflictoInteres, true);
    assert.ok(protocolo.emailsConflicto.includes(users[0].email));
    assert.equal(
      calls.filter((c) => c.table === "protocolo_co_investigadores").length,
      2,
    );
    const result = await transparency.resumenVotacionProtocolos(
      [protocolo.id],
      members,
      [protocolo],
    );
    assert.equal(result.get(protocolo.id)[0].estado, "conflicto");
  } finally {
    fixture.protocolo_co_investigadores = original;
  }
});

test("la bandeja no interpreta un fallo de coautores como ausencia de conflicto", async () => {
  failTable = "protocolo_co_investigadores";
  try {
    await assert.rejects(queries.listarBandejaComite(), /co-investigadores/);
  } finally {
    failTable = null;
  }
});
