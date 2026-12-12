/** Pruebas de las acciones del libro con Supabase simulado en memoria.
 * Ejecutar con node --test scripts/test-libro-centros.mjs. Sin red ni correo real. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { Readable } from "node:stream";
import { test } from "node:test";
import ts from "typescript";
import { createClient } from "@supabase/supabase-js";
import { atenderFlujo } from "./flujo-fixture.mjs";
import { fixture } from "./performance-fixture.mjs";
import { fotoDeFirmaFicticia, codificarPng } from "./libro-imagenes-prueba.mjs";

const BASE = "http://127.0.0.1:4319";
const LLAVE = "ceics-local-fixture";
const raiz = path.resolve(import.meta.dirname, "..");
const require = createRequire(import.meta.url);

// Adaptador del simulador HTTP a fetch. No se abre ningún socket.
async function simular(entrada, opciones) {
  const solicitud = new Request(entrada, opciones);
  const url = new URL(solicitud.url);
  assert.equal(url.origin, BASE);
  const req = Readable.from([Buffer.from(await solicitud.arrayBuffer())]);
  req.method = solicitud.method;
  req.headers = Object.fromEntries(solicitud.headers);
  req.url = url.pathname + url.search;
  const headers = new Headers();
  let status, respuesta;
  await atenderFlujo(req, {
    setHeader: (k, v) => headers.set(k, v),
    writeHead(s, h = {}) {
      status = s;
      for (const [k, v] of Object.entries(h)) headers.set(k, v);
    },
    end(bytes) {
      respuesta = new Response(status === 204 || req.method === "HEAD" ? null : bytes, {
        status,
        headers,
      });
    },
  });
  assert.ok(respuesta, req.url);
  return respuesta;
}

function cliente() {
  return createClient(BASE, LLAVE, {
    global: { fetch: simular },
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

function acciones() {
  const buzon = [];
  const modulos = new Map();
  const admin = cliente();
  let navegador = cliente();
  const dobles = {
    react: { cache: (fn) => fn },
    "next/cache": { revalidatePath() {} },
    "next/navigation": {
      redirect(ruta) {
        throw Error("redirección " + ruta);
      },
    },
    "@/lib/supabase/server": { createClient: async () => navegador },
    "@/lib/supabase/admin": { createAdminClient: () => admin },
    "./correo-acceso": {
      async enviarCorreoAcceso({ enlace, para }) {
        buzon.push({ para, enlace });
        return { ok: true, enviado: true };
      },
    },
  };
  function cargar(ruta) {
    const archivo = path.resolve(raiz, ruta);
    if (modulos.has(archivo)) return modulos.get(archivo);
    const modulo = { exports: {} };
    modulos.set(archivo, modulo.exports);
    const js = ts.transpileModule(fs.readFileSync(archivo, "utf8"), {
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.CommonJS,
        esModuleInterop: true,
      },
    }).outputText;
    const importar = (id) => {
      if (Object.hasOwn(dobles, id)) return dobles[id];
      if (id.startsWith("@/")) return cargar("src/" + id.slice(2) + ".ts");
      if (id.startsWith(".")) return cargar(path.resolve(path.dirname(archivo), id) + ".ts");
      return require(id);
    };
    new Function("module", "exports", "require", js)(modulo, modulo.exports, importar);
    return modulo.exports;
  }
  const libro = (nombre) => cargar("src/lib/libro/" + nombre + ".ts");
  return {
    buzon,
    admin,
    cambiar: (previo = cliente()) => {
      navegador = previo;
      return navegador;
    },
    ...libro("acceso-actions"),
    ...libro("coordinacion-actions"),
    ...libro("perfil-actions"),
    ...libro("sesion"),
    ...libro("revision-actions"),
    ...libro("queries"),
    ...libro("firma-imagen"),
  };
}

function formulario(campos) {
  const f = new FormData();
  for (const [k, v] of Object.entries(campos)) f.set(k, v);
  return f;
}

test("centros: del enlace al acta firmada y al retiro de la asignación, sin alta en el CEICS", async (t) => {
  const anterior = process.env.SUPABASE_SERVICE_ROLE_KEY;
  process.env.SUPABASE_SERVICE_ROLE_KEY = LLAVE;
  t.after(() => {
    if (anterior === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = anterior;
  });
  await simular(BASE + "/test/reset?esquema=con029");
  const a = acciones();
  const pedir = (email) => a.solicitarEnlaceAction(formulario({ email }));
  const confirmar = () => a.confirmarAccesoAction(new URL(a.buzon.at(-1).enlace).searchParams);
  const entrar = async (email) => {
    const navegador = a.cambiar();
    assert.deepEqual(await pedir(email), { ok: true });
    assert.equal(a.buzon.at(-1).para, email);
    await assert.rejects(confirmar, /redirección \/libro_IC_DRCBE$/);
    return navegador;
  };
  let coordinacion;
  const revisor = "ficticio@cualtos.udg.mx";
  const otra = "ficticia@cucs.udg.mx";
  const capituloId = randomUUID(),
    otroId = randomUUID(),
    versionId = randomUUID();
  const usuarios = structuredClone(fixture.usuarios);
  const roles = structuredClone(fixture.usuario_roles);
  const datos = formulario({
    grado: "Dr.",
    nombre: "Revisor",
    apellido_paterno: "Ficticio",
    codigo_udg: "2000011",
  });

  await t.test("sin invitación no se envía el enlace, aun con registro abierto", async () => {
    assert.deepEqual(await pedir("sin.asignacion@cualtos.udg.mx"), { ok: true });
    assert.equal((await pedir("incorrecto@cualtos.udg")).ok, false);
    assert.equal(a.buzon.length, 0);
  });
  await t.test(
    "coordinación asigna por lista y rechaza un lote con dominio incompleto",
    async () => {
      coordinacion = await entrar(fixture.libro_equipo[0].email);
      assert.equal(
        (
          await a.admin.from("libro_capitulos").insert([
            { id: capituloId, numero: 1, titulo: "Primero" },
            { id: otroId, numero: 2, titulo: "Segundo" },
          ])
        ).error,
        null,
      );
      assert.equal(
        (
          await a.admin.from("libro_capitulo_versiones").insert({
            id: versionId,
            capitulo_id: capituloId,
            version: 1,
            storage_path: "capitulos/ficticio.pdf",
          })
        ).error,
        null,
      );
      assert.equal(
        (await a.asignarAction({ texto: revisor + ": 1\notro@cualtos.udg: 2" })).ok,
        false,
      );
      assert.equal(fixture.libro_asignaciones.length, 0);
      const asignado = await a.asignarAction({
        texto: revisor.toUpperCase() + ": 1\n" + otra + ": 2",
      });
      assert.equal(asignado.nuevas, 2);
    },
  );
  await t.test("se vuelve a comprobar la asignación al abrir el enlace", async () => {
    a.cambiar();
    await pedir(otra);
    assert.equal(a.buzon.at(-1).para, otra);
    fixture.libro_asignaciones.find((x) => x.revisor_email === otra).activa = false;
    assert.equal((await confirmar()).ok, false);
    assert.equal(await a.obtenerSesionLibro(), null);
  });
  await t.test("perfil estable, firma y acceso limitado a su propio capítulo", async () => {
    fixture.libro_config[0].registro_abierto = false;
    await entrar(revisor);
    assert.equal((await a.guardarMisDatosAction(datos)).ok, true);
    const u = await a.obtenerSesionLibro();
    assert.ok(u.usuarioId && u.perfil);
    assert.equal(u.esCoordinador, false);
    assert.equal((await a.guardarMisDatosAction(datos)).ok, true);
    assert.equal((await a.obtenerSesionLibro()).usuarioId, u.usuarioId);
    assert.equal(await a.puedeLeerCapitulo(u, capituloId), true);
    assert.equal(await a.puedeLeerCapitulo(u, otroId), false);
    assert.equal((await a.listarMisCapitulos(u)).length, 1);
    assert.equal((await a.asignarAction({ texto: revisor + ": 2" })).ok, false);
    const f = a.limpiarFirma(fotoDeFirmaFicticia(900, 420));
    const png = new Blob([codificarPng(f.datos, f.ancho, f.alto)], { type: "image/png" });
    assert.equal(
      (await a.subirFirmaAction(formulario({ firma: png, consentimiento: "si" }))).ok,
      true,
    );
    assert.deepEqual(fixture.usuarios, usuarios);
    assert.deepEqual(fixture.usuario_roles, roles);
  });
  await t.test("acta con folio y vínculo al perfil del libro", async () => {
    const borrador = {
      dictamen: "aprobado_obs_menores",
      observaciones: [{ ubicacion: "Página 1", texto: "Corregir la numeración de los cuadros." }],
      comentario_general: "",
      declaracion: true,
    };
    const emitida = await a.emitirRevisionAction({ capituloId, versionId, borrador });
    assert.equal(emitida.ok, true, emitida.error);
    assert.match(emitida.data.folio, /^RP-IC\/\d{4}\/001$/);
    assert.equal(
      fixture.libro_revisiones[0].revisor_usuario_id,
      fixture.libro_perfiles[0].usuario_id,
    );
    assert.equal(fixture.libro_actas[0].estado, "vigente");
    assert.equal(fixture.libro_observaciones.length, 1);
  });
  await t.test("al retirar la última asignación deja de valer la sesión abierta", async () => {
    fixture.libro_asignaciones.find((x) => x.revisor_email === revisor).activa = false;
    assert.equal(await a.obtenerSesionLibro(), null);
    assert.equal((await a.guardarMisDatosAction(datos)).ok, false);
    assert.deepEqual(fixture.usuarios, usuarios);
    assert.deepEqual(fixture.usuario_roles, roles);
  });
  await t.test("el perfil de coordinación previo conserva su cuenta y rol originales", async () => {
    const email = fixture.libro_equipo[0].email;
    a.cambiar(coordinacion);
    assert.equal((await a.guardarMisDatosAction(datos)).ok, true);
    const perfil = fixture.libro_perfiles.find((p) => p.email === email);
    assert.equal(perfil.usuario_ceics_id, usuarios.find((u) => u.email === email).id);
    assert.deepEqual(fixture.usuarios, usuarios);
    assert.deepEqual(fixture.usuario_roles, roles);
    assert.equal(
      (await a.agregarEquipoAction({ email: "equipo@cucei.udg.mx", nota: "" })).ok,
      true,
    );
    await entrar("equipo@cucei.udg.mx");
    assert.equal((await a.obtenerSesionLibro()).esCoordinador, true);
  });
  await t.test("alta de un dominio original con el registro abierto", async () => {
    fixture.libro_config[0].registro_abierto = true;
    const email = "local.ficticio@academicos.udg.mx";
    await entrar(email);
    assert.equal((await a.guardarMisDatosAction(datos)).ok, true);
    const u = await a.obtenerSesionLibro();
    assert.ok(u.perfil);
    assert.equal(u.usuarioId, fixture.usuarios.find((v) => v.email === email).id);
    assert.ok(
      fixture.usuario_roles.some((r) => r.usuario_id === u.usuarioId && r.rol === "investigador"),
    );
  });
  assert.deepEqual(await (await simular(BASE + "/test/errores")).json(), []);
});
