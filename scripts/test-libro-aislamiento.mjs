/** Dos sesiones del mismo correo. Next y el SDK SSR reales, sin red ni credenciales. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";

const require = createRequire(import.meta.url);
const { NextRequest } = require("next/server");
const origen = "https://prueba.invalid";
const raiz = path.resolve(import.meta.dirname, "../src");
const email = "prueba@academicos.udg.mx";
const libro = "/libro_IC_DRCBE";
const comite = "/dashboard";
const urlAuth = "https://prueba.supabase.invalid";

// Una petición nueva por cada operación. Simular solo las API de Next que
// requieren un servidor activo, conservando la gestión real de cookies SSR.
function aplicacion(cookies) {
  const dobles = {
    react: { cache: (fn) => fn },
    "next/headers": { cookies: async () => cookies },
    "next/navigation": {
      redirect: (url) => {
        throw Error("Destino " + url);
      },
    },
    "next/cache": { revalidatePath() {} },
    "./correo-acceso": {},
  };
  const cache = new Map();
  function cargar(ruta) {
    const archivo = path.resolve(raiz, ruta + ".ts");
    if (cache.has(archivo)) return cache.get(archivo);
    const modulo = { exports: {} };
    cache.set(archivo, modulo.exports);
    const js = ts.transpileModule(fs.readFileSync(archivo, "utf8"), {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        esModuleInterop: true,
      },
    }).outputText;
    const importar = (id) => {
      if (Object.hasOwn(dobles, id)) return dobles[id];
      if (id.startsWith("@/")) return cargar(id.slice(2));
      if (id.startsWith("."))
        return cargar(path.resolve(path.dirname(archivo), id));
      return require(id);
    };
    new Function("module", "exports", "require", js)(
      modulo,
      modulo.exports,
      importar,
    );
    return modulo.exports;
  }
  return {
    ...cargar("lib/supabase/server"),
    ...cargar("lib/supabase/middleware"),
    ...cargar("lib/supabase/proyectos"),
    ...cargar("lib/auth/actions"),
    ...cargar("lib/libro/acceso-actions"),
  };
}

test("dos proyectos en el mismo navegador con el mismo correo", async (t) => {
  const env = {
    NEXT_PUBLIC_SUPABASE_URL: urlAuth,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: "clave-de-prueba",
    SUPABASE_SERVICE_ROLE_KEY: "solo-para-datos-simulados",
    NODE_ENV: "production",
  };
  for (const [k, v] of Object.entries(env)) {
    const valor = process.env[k];
    t.after(() => {
      if (valor === undefined) delete process.env[k];
      else process.env[k] = valor;
    });
    process.env[k] = v;
  }
  const jar = new Map();
  const cookies = {
    getAll: () => [...jar.values()],
    set(name, value, options) {
      if (!value || options?.maxAge === 0) jar.delete(name);
      else jar.set(name, { name, value, options });
    },
  };
  const servicio = aplicacion(cookies);
  const delLibro = () =>
    cookies.getAll().filter((c) => servicio.esCookieLibro(c.name));
  const delComite = () =>
    cookies.getAll().filter((c) => servicio.esCookieComite(c.name));
  const usuario = {
    id: "cuenta-ficticia",
    email,
    app_metadata: {
      libro_acceso: { correo: email, sesiones: ["sesion-libro"] },
    },
    // Obliga a usar más de un fragmento por sesión.
    user_metadata: { texto: "a".repeat(3500) },
  };
  const consultas = [];
  const cierres = [];
  const recuperaciones = [];
  const renovaciones = [];
  const b64 = (v) => Buffer.from(JSON.stringify(v)).toString("base64url");
  function sesion(id) {
    const sub = usuario.id;
    const exp = Math.floor(Date.now() / 1000) + 3600;
    return {
      access_token: [
        b64({ alg: "HS256" }),
        b64({ sub, exp, session_id: id }),
        b64("prueba"),
      ].join("."),
      refresh_token: "refresco-" + id,
      expires_in: 3600,
      token_type: "bearer",
      user: usuario,
    };
  }
  t.mock.method(globalThis, "fetch", async (entrada, init) => {
    const req = new Request(entrada, init);
    const url = new URL(req.url);
    assert.equal(url.origin, urlAuth);
    if (url.pathname === "/rest/v1/usuarios") {
      assert.equal(req.method, "GET");
      assert.equal(url.searchParams.get("select"), "id");
      return Response.json(
        url.searchParams.get("email") === "eq." + email
          ? [{ id: "id-comite" }]
          : [],
      );
    }
    if (url.pathname === "/auth/v1/recover") {
      recuperaciones.push((await req.json()).email);
      return Response.json({});
    }
    if (url.pathname === "/auth/v1/token") {
      if (url.searchParams.get("grant_type") === "refresh_token") {
        const { refresh_token } = await req.json();
        const id = refresh_token.replace(/^refresco-/, "");
        renovaciones.push(id);
        return Response.json(sesion(id));
      }
      assert.equal(url.searchParams.get("grant_type"), "password");
      return Response.json(sesion("sesion-comite"));
    }
    if (url.pathname === "/auth/v1/verify")
      return Response.json(sesion("sesion-libro"));
    const token = req.headers.get("authorization").split(".")[1];
    const id = JSON.parse(Buffer.from(token, "base64url")).session_id;
    if (url.pathname === "/auth/v1/user") {
      consultas.push(id);
      return Response.json(usuario);
    }
    if (url.pathname === "/auth/v1/logout") {
      cierres.push([id, url.searchParams.get("scope")]);
      return new Response(null, { status: 204 });
    }
    assert.fail(url.pathname);
  });

  async function entrarComite() {
    const datos = new FormData();
    datos.set("email", email);
    datos.set("password", "ejemplo-ficticio");
    await assert.rejects(servicio.loginAction(datos), /Destino \/dashboard$/);
  }
  async function entrarLibro() {
    const cliente = await servicio.crearClienteLibro();
    const { error } = await cliente.auth.verifyOtp({
      token_hash: "enlace-ficticio",
      type: "magiclink",
    });
    assert.equal(error, null);
  }
  async function abrir(ruta, enviadas = cookies.getAll()) {
    const cookie = enviadas.map((c) => c.name + "=" + c.value).join("; ");
    const peticion = new NextRequest(origen + ruta, { headers: { cookie } });
    consultas.length = 0;
    const respuesta = await servicio.actualizarSesion(peticion);
    const ubicacion = respuesta.headers.get("location");
    return {
      destino: ubicacion ? new URL(ubicacion).pathname : null,
      respuesta,
      reenviadas: peticion.cookies.getAll().map((c) => c.name),
    };
  }

  await t.test(
    "los retornos de alta y recuperación de CEICS permanecen en el comité",
    () => {
      const destino = servicio.destinoComite;
      assert.equal(destino("/crear-contrasena"), "/crear-contrasena");
      assert.equal(destino("/presidencia"), "/presidencia");
      assert.equal(destino(libro + "/coordinacion"), comite);
      assert.equal(destino(libro.toLowerCase()), comite);
      assert.equal(destino(null), comite);
    },
  );
  await t.test(
    "solo las fichas de CEICS reciben su recuperación de contraseña",
    async () => {
      const datos = new FormData();
      datos.set("email", "solo.libro@academicos.udg.mx");
      assert.deepEqual(await servicio.recuperarContrasenaAction(datos), {
        ok: true,
      });
      assert.deepEqual(recuperaciones, []);
      datos.set("email", email);
      assert.deepEqual(await servicio.recuperarContrasenaAction(datos), {
        ok: true,
      });
      assert.deepEqual(recuperaciones, [email]);
      jar.clear();
    },
  );
  await t.test("solo CEICS no abre el libro ni revela el correo", async () => {
    await entrarComite();
    assert.ok(delComite().length > 1);
    assert.equal(delLibro().length, 0);
    assert.equal((await abrir(libro)).destino, libro + "/ingresar");
    assert.deepEqual(consultas, []);
    assert.equal((await abrir(libro + "/ingresar")).destino, null);
    assert.deepEqual(consultas, []);
    assert.equal(
      (await (await servicio.crearClienteLibro()).auth.getSession()).data
        .session,
      null,
    );
  });
  await t.test(
    "el enlace abre el libro y conserva todos los fragmentos de CEICS",
    async () => {
      const antes = delComite();
      await entrarLibro();
      assert.deepEqual(delComite(), antes);
      assert.ok(delLibro().length > 1);
      for (const { options } of delLibro()) {
        assert.equal(options.path, libro);
        assert.equal(options.httpOnly, true);
        assert.equal(options.secure, true);
        assert.equal(options.sameSite, "lax");
      }
      const a = await abrir(libro + "/coordinacion");
      assert.equal(a.destino, null);
      assert.deepEqual(consultas, ["sesion-libro"]);
      assert.ok(a.reenviadas.every(servicio.esCookieLibro));
      const b = await abrir(comite);
      assert.equal(b.destino, null);
      assert.deepEqual(consultas, ["sesion-comite"]);
      assert.ok(b.reenviadas.every(servicio.esCookieComite));
      assert.equal((await abrir("/login")).destino, comite);
    },
  );
  await t.test(
    "si ambas sesiones necesitan renovarse, cada tablero renueva solo la propia",
    async () => {
      const vencidas = [
        {
          name: "sb-prueba-auth-token",
          value: "base64-" + b64({ ...sesion("sesion-comite"), expires_at: 1 }),
        },
        {
          name: servicio.COOKIE_LIBRO.name,
          value: "base64-" + b64({ ...sesion("sesion-libro"), expires_at: 1 }),
        },
      ];
      for (const ruta of [libro, comite]) {
        const { respuesta, destino } = await abrir(ruta, vencidas);
        assert.equal(destino, null);
        const propias =
          ruta === libro ? servicio.esCookieLibro : servicio.esCookieComite;
        const nuevas = respuesta.cookies.getAll();
        assert.ok(nuevas.length > 1);
        assert.ok(
          nuevas.every(
            (c) => propias(c.name) && c.path === (ruta === libro ? libro : "/"),
          ),
        );
      }
      assert.deepEqual(renovaciones, ["sesion-libro", "sesion-comite"]);
    },
  );
  await t.test(
    "una sesión antigua del libro en la raíz no entra en CEICS",
    async () => {
      const anteriores = delLibro().map((c) => ({
        ...c,
        name: c.name.replace(
          servicio.COOKIE_LIBRO.name,
          "sb-prueba-auth-token",
        ),
      }));
      const r = await abrir(comite, anteriores);
      assert.equal(r.destino, "/login");
      assert.deepEqual(r.reenviadas, []);
      assert.equal(r.respuesta.cookies.getAll().length, anteriores.length);
      assert.ok(r.respuesta.cookies.getAll().every((c) => !c.value));
      assert.equal((await abrir("/login", anteriores)).destino, null);
      assert.equal(
        (await abrir(libro, anteriores)).destino,
        libro + "/ingresar",
      );
    },
  );
  await t.test(
    "salir de CEICS deja el libro abierto y no permite volver al comité",
    async () => {
      const antes = delLibro();
      await assert.rejects(servicio.logoutAction, /Destino \/login$/);
      assert.deepEqual(cierres, [["sesion-comite", "local"]]);
      assert.deepEqual(delLibro(), antes);
      assert.equal(delComite().length, 0);
      assert.equal((await abrir(comite)).destino, "/login");
      assert.deepEqual(consultas, []);
      assert.equal((await abrir(libro)).destino, null);
      assert.deepEqual(consultas, ["sesion-libro"]);
      assert.equal(
        (await (await servicio.createClient()).auth.getSession()).data.session,
        null,
      );
    },
  );
  await t.test(
    "salir del libro deja abierto CEICS y los QR siguen siendo públicos",
    async () => {
      const antes = delLibro();
      await entrarComite();
      assert.deepEqual(delLibro(), antes);
      const previas = delComite();
      await assert.rejects(
        servicio.salirLibroAction,
        /Destino \/libro_IC_DRCBE\/ingresar$/,
      );
      assert.deepEqual(cierres.at(-1), ["sesion-libro", "local"]);
      assert.deepEqual(delComite(), previas);
      assert.equal(delLibro().length, 0);
      assert.equal((await abrir(libro)).destino, libro + "/ingresar");
      assert.equal((await abrir(libro + "/v/prueba")).destino, null);
      assert.deepEqual(consultas, []);
      assert.equal((await abrir(comite)).destino, null);
      assert.deepEqual(consultas, ["sesion-comite"]);
    },
  );
});
