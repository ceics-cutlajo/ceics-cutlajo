/** Pruebas de las acciones del libro con Supabase simulado en memoria.
 * Ejecutar con node --test scripts/test-libro-centros.mjs. Sin red ni correo real. */
import assert from "node:assert/strict";
import {
  evaluacionFicticia,
  plantillaFicticia,
} from "./libro-editorial-prueba.mjs";
import { randomUUID, createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { Readable } from "node:stream";
import { test } from "node:test";
import ts from "typescript";
import { PDFDocument, PDFName } from "pdf-lib";
import { createClient } from "@supabase/supabase-js";
import { atenderFlujo } from "./flujo-fixture.mjs";
import { fixture } from "./performance-fixture.mjs";
import { fotoDeFirmaFicticia, codificarPng } from "./libro-imagenes-prueba.mjs";

const real = process.env.CEICS_PLANTILLA_CC;
const plantilla = real ? fs.readFileSync(real) : await plantillaFicticia();
const sha = (b) => createHash("sha256").update(b).digest("hex");
let fallaSegunda = false;
let archivoTemporal;
const BASE = "http://127.0.0.1:4319";
const LLAVE = "ceics-local-fixture";
const raiz = path.resolve(import.meta.dirname, "..");
const require = createRequire(import.meta.url);

// Adaptador del simulador HTTP a fetch. No se abre ningún socket.
async function simular(entrada, opciones) {
  const solicitud = new Request(entrada, opciones);
  const url = new URL(solicitud.url);
  assert.equal(url.origin, BASE);
  if (
    fallaSegunda &&
    solicitud.method === "POST" &&
    url.pathname.startsWith("/storage/v1/object/libro/actas/")
  ) {
    if (url.pathname.includes("/cc-"))
      return Response.json(
        { error: "prueba", message: "prueba" },
        { status: 400 },
      );
    archivoTemporal = url.pathname.split("/libro/")[1];
  }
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
      respuesta = new Response(
        status === 204 || req.method === "HEAD" ? null : bytes,
        {
          status,
          headers,
        },
      );
    },
  });
  assert.ok(respuesta, req.url);
  return respuesta;
}

function cliente() {
  return createClient(BASE, LLAVE, {
    global: { fetch: simular },
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
}

function acciones() {
  const buzon = [];
  const modulos = new Map();
  const admin = cliente();
  let navegador = cliente();
  const dobles = {
    ...(real
      ? {}
      : {
          "./acta/plantilla-editorial": { SHA256_PLANTILLA_CC: sha(plantilla) },
        }),
    react: { cache: (fn) => fn },
    "next/cache": { revalidatePath() {} },
    "next/navigation": {
      redirect(ruta) {
        throw Error("redirección " + ruta);
      },
    },
    "@/lib/supabase/server": { crearClienteLibro: async () => navegador },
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
      if (id.startsWith("."))
        return cargar(path.resolve(path.dirname(archivo), id) + ".ts");
      return require(id);
    };
    new Function("module", "exports", "require", js)(
      modulo,
      modulo.exports,
      importar,
    );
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
    ...libro("seguimiento"),
    ...libro("invitacion"),
    ...libro("constancia-actions"),
    ...libro("constancias"),
    archivo: cargar(
      "src/app/(libro)/libro_IC_DRCBE/(privado)/archivo/acta/[id]/route.ts",
    ).GET,
    verFirma: cargar(
      "src/app/(libro)/libro_IC_DRCBE/(privado)/archivo/firma/route.ts",
    ).GET,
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
  const confirmar = () => {
    const campos = new URL(a.buzon.at(-1).enlace).searchParams;
    if (campos.get("invitacion") === "1") campos.set("aceptar", "si");
    return a.confirmarAccesoAction(campos);
  };
  const entrar = async (email, destino = "bienvenida") => {
    const navegador = a.cambiar();
    assert.deepEqual(await pedir(email), { ok: true });
    assert.equal(a.buzon.at(-1).para, email);
    await assert.rejects(
      confirmar,
      { message: "redirección /libro_IC_DRCBE/" + destino },
    );
    return navegador;
  };
  let coordinacion, sesionRevisor;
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

  await t.test(
    "sin invitación no se envía el enlace, aun con registro abierto",
    async () => {
      for (const centro of [
        "cualtos",
        "academicos",
        "alumnos",
        "cutlajomulco",
      ]) {
        assert.deepEqual(await pedir(`sin.asignacion@${centro}.udg.mx`), {
          ok: true,
        });
      }
      assert.equal((await pedir("incorrecto@cualtos.udg")).ok, false);
      assert.equal(a.buzon.length, 0);
    },
  );
  await t.test(
    "coordinación asigna por lista y rechaza un lote con dominio incompleto",
    async () => {
      coordinacion = await entrar(fixture.libro_equipo[0].email, "coordinacion");
      assert.equal(
        (
          await a.admin.from("libro_capitulos").insert([
            {
              id: capituloId,
              numero: 1,
              titulo: "Lectura en la biblioteca (ejemplo ficticio)",
            },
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
        (await a.asignarAction({ texto: revisor + ": 1\notro@cualtos.udg: 2" }))
          .ok,
        false,
      );
      assert.equal(fixture.libro_asignaciones.length, 0);
      const asignado = await a.asignarAction({
        texto: revisor.toUpperCase() + ": 1\n" + otra + ": 2",
      });
      assert.equal(asignado.nuevas, 2);
    },
  );
  await t.test(
    "se vuelve a comprobar la asignación al abrir el enlace",
    async () => {
      a.cambiar();
      await pedir(otra);
      assert.equal(a.buzon.at(-1).para, otra);
      fixture.libro_asignaciones.find((x) => x.revisor_email === otra).activa =
        false;
      assert.equal((await confirmar()).ok, false);
      assert.equal(await a.obtenerSesionLibro(), null);
    },
  );
  await t.test(
    "perfil estable, firma y acceso limitado a su propio capítulo",
    async () => {
      fixture.libro_config[0].registro_abierto = false;
      const aceptaciones = () =>
        fixture.libro_eventos.filter((e) => e.tipo === a.EVENTO_ACEPTACION);
      assert.equal(aceptaciones().length, 0);
      sesionRevisor = await entrar(revisor);
      assert.equal(
        new URL(a.buzon.at(-1).enlace).searchParams.get("invitacion"),
        "1",
      );
      assert.equal(aceptaciones().length, 1);
      assert.equal(aceptaciones()[0].actor_email, revisor);
      assert.equal(
        aceptaciones()[0].detalle.declaracion,
        a.DECLARACION_INVITACION,
      );
      const sesion = await a.obtenerSesionLibro();
      assert.equal(
        await a.aceptarInvitacion(a.admin, revisor, sesion.authId),
        true,
      );
      assert.equal(aceptaciones().length, 1);
      assert.equal(
        await a.estadoInvitacion(a.admin, revisor, randomUUID()),
        "pendiente",
      );
      assert.equal(
        await a.estadoInvitacion(a.admin, revisor, sesion.authId),
        "aceptada",
      );
      assert.equal((await a.guardarMisDatosAction(datos)).ok, true);
      const u = await a.obtenerSesionLibro();
      assert.equal((await a.verFirma()).status, 404);
      assert.ok(u.usuarioId && u.perfil);
      assert.equal(u.esCoordinador, false);
      assert.equal((await a.guardarMisDatosAction(datos)).ok, true);
      assert.equal((await a.obtenerSesionLibro()).usuarioId, u.usuarioId);
      assert.equal(await a.puedeLeerCapitulo(u, capituloId), true);
      assert.equal(await a.puedeLeerCapitulo(u, otroId), false);
      assert.equal((await a.listarMisCapitulos(u)).length, 1);
      assert.equal(
        (await a.asignarAction({ texto: revisor + ": 2" })).ok,
        false,
      );
      const f = a.limpiarFirma(fotoDeFirmaFicticia(900, 420));
      const png = new Blob([codificarPng(f.datos, f.ancho, f.alto)], {
        type: "image/png",
      });
      assert.equal(
        (
          await a.subirFirmaAction(
            formulario({ firma: png, consentimiento: "si" }),
          )
        ).ok,
        true,
      );
      assert.deepEqual(fixture.usuarios, usuarios);
      assert.deepEqual(fixture.usuario_roles, roles);
    },
  );
  const archivo = (id, consulta = "") =>
    a.archivo(new Request(BASE + "/archivo/" + id + consulta), {
      params: Promise.resolve({ id }),
    });
  const borrador = {
    editorial: evaluacionFicticia(),
    dictamen: "aprobado_obs_menores",
    observaciones: [
      {
        ubicacion: "Página 1",
        texto: "Corregir la numeración de los cuadros.",
      },
    ],
    comentario_general: "",
    declaracion: true,
  };
  const verFirma = async () => {
    const respuesta = await a.verFirma();
    assert.equal(respuesta.status, 200);
    assert.equal(respuesta.headers.get("cache-control"), "private, no-store");
    assert.equal(respuesta.headers.get("content-type"), "image/png");
    const huella = respuesta.headers.get("x-firma-sha256");
    assert.equal(huella, sha(Buffer.from(await respuesta.arrayBuffer())));
    return huella;
  };
  const emitir = async () =>
    a.emitirRevisionAction({
      capituloId,
      versionId,
      borrador,
      firmaConfirmada: await verFirma(),
    });
  await t.test(
    "se restaura un borrador parcial y no se acepta una evaluación incompleta",
    async () => {
      const parcial = structuredClone(borrador);
      delete parcial.editorial.textos.meritos;
      const guardado = await a.guardarBorradorAction({
        capituloId,
        borrador: parcial,
      });
      assert.equal(guardado.ok, true);
      const rev = await a.obtenerRevision(
        fixture.libro_revisiones[0].asignacion_id,
      );
      assert.deepEqual(rev.revision.borrador.editorial, parcial.editorial);
      const intento = await a.emitirRevisionAction({
        capituloId,
        versionId,
        firmaConfirmada: await verFirma(),
        borrador: parcial,
      });
      assert.match(intento.error, /Méritos/);
      assert.equal(fixture.libro_actas.length, 0);
    },
  );
  await t.test(
    "la emisión requiere la firma vista y conserva el borrador si se cambia en otra pestaña",
    async () => {
      const anterior = await verFirma();
      const f = a.limpiarFirma(fotoDeFirmaFicticia(820, 400));
      const firma = new Blob([codificarPng(f.datos, f.ancho, f.alto)], {
        type: "image/png",
      });
      const cambio = await a.subirFirmaAction(
        formulario({ firma, consentimiento: "si" }),
      );
      assert.equal(cambio.ok, true);
      assert.notEqual(await verFirma(), anterior);
      for (const firmaConfirmada of [undefined, "", anterior]) {
        const intento = await a.emitirRevisionAction({
          capituloId,
          versionId,
          borrador,
          firmaConfirmada,
        });
        assert.equal(intento.ok, false);
        assert.match(intento.error, /vista previa/);
        assert.equal(fixture.libro_actas.length, 0);
        assert.equal(fixture.libro_revisiones[0].estado, "borrador");
        assert.deepEqual(
          fixture.libro_revisiones[0].borrador.editorial,
          borrador.editorial,
        );
      }
      a.cambiar();
      assert.equal((await a.verFirma()).status, 404);
      a.cambiar(sesionRevisor);
    },
  );
  await t.test(
    "sin plantilla válida se conserva el borrador y no se asigna folio",
    async () => {
      fixture.libro_config[0].formulario_editorial = {
        plantilla_cc: "ZmFsc2E=",
      };
      assert.match((await emitir()).error, /plantilla/);
      assert.equal(fixture.libro_actas.length, 0);
      assert.deepEqual(
        fixture.libro_revisiones[0].borrador.editorial,
        borrador.editorial,
      );
      fixture.libro_config[0].formulario_editorial = {
        plantilla_cc: plantilla.toString("base64"),
      };
    },
  );
  await t.test(
    "si falla el segundo PDF se retira el primero y se conserva el folio",
    async () => {
      fallaSegunda = true;
      try {
        assert.match((await emitir()).error, /guardar el dictamen editorial/);
      } finally {
        fallaSegunda = false;
      }
      assert.ok(archivoTemporal);
      assert.equal(
        (await a.admin.storage.from("libro").download(archivoTemporal)).data,
        null,
      );
      assert.equal(fixture.libro_actas[0].estado, "en_proceso");
      assert.equal(fixture.libro_revisiones[0].estado, "borrador");
    },
  );
  await t.test(
    "reintento, dos descargas privadas y un solo folio con su firma",
    async () => {
      const emitida = await emitir();
      assert.equal(emitida.ok, true, emitida.error);
      assert.match(emitida.data.folio, /^RP-IC\/\d{4}\/001$/);
      assert.equal(
        fixture.libro_revisiones[0].revisor_usuario_id,
        fixture.libro_perfiles[0].usuario_id,
      );
      assert.equal(fixture.libro_actas[0].estado, "vigente");
      assert.equal(fixture.libro_observaciones.length, 1);
      assert.deepEqual(await emitir(), emitida);
      assert.equal(fixture.libro_actas.length, 1);
      const acta = fixture.libro_actas[0];
      assert.deepEqual(acta.datos.editorial.respuestas, borrador.editorial);
      assert.deepEqual(
        fixture.libro_revisiones[0].formulario_respuestas,
        borrador.editorial,
      );
      for (const [tipo, ruta] of [
        ["UDG", acta.storage_path],
        ["CC", acta.datos.editorial.storage_path],
      ]) {
        const r = await archivo(
          acta.id,
          tipo === "CC" ? "?tipo=editorial&descargar=1" : "",
        );
        assert.equal(r.status, 302);
        assert.ok(r.headers.get("location").includes(ruta));
        const pdf = Buffer.from(
          await (
            await a.admin.storage.from("libro").download(ruta)
          ).data.arrayBuffer(),
        );
        assert.equal(pdf.subarray(0, 5).toString(), "%PDF-");
        if (tipo === "CC") assert.equal(sha(pdf), acta.datos.editorial.sha256);
        if (real && process.env.CEICS_MUESTRAS)
          fs.writeFileSync(
            path.join(process.env.CEICS_MUESTRAS, tipo + ".pdf"),
            pdf,
          );
      }
      const [propio] = await a.listarMisCapitulos(await a.obtenerSesionLibro());
      assert.equal(propio.acta.editorial, true);
      a.cambiar(coordinacion);
      const tablero = await a.obtenerTablero();
      assert.equal(
        tablero.filas.find((f) => f.capitulo.id === capituloId).revisores[0]
          .acta.editorial,
        true,
      );
      a.cambiar(sesionRevisor);
      const datos = acta.datos;
      acta.datos = {};
      assert.equal((await archivo(acta.id, "?tipo=editorial")).status, 404);
      assert.equal((await archivo(acta.id)).status, 302);
      acta.datos = datos;
    },
  );
  await t.test(
    "constancia por capítulo solo con autorización y plantilla aprobada",
    async () => {
      const acta = fixture.libro_actas[0];
      const emitir = () => a.emitirConstanciaAction(acta.id);
      assert.match((await emitir()).error, /coordinación/);
      assert.equal((await archivo(acta.id, "?tipo=constancia")).status, 404);
      a.cambiar(coordinacion);
      const claves = ["NEXT_PUBLIC_APP_URL", "LIBRO_CONSTANCIA_SHA256"];
      for (const key of claves) {
        const antes = process.env[key];
        t.after(() => {
          if (antes === undefined) delete process.env[key];
          else process.env[key] = antes;
        });
      }
      process.env.NEXT_PUBLIC_APP_URL = "https://prueba.invalid";
      delete process.env.LIBRO_CONSTANCIA_SHA256;
      assert.match((await emitir()).error, /plantilla/);
      const doc = await PDFDocument.create();
      doc.addPage([792, 612]).drawText("MUESTRA SIN VALIDEZ");
      doc.setSubject(acta.datos.obra_titulo);
      const anio = new Intl.DateTimeFormat("en-CA", {
        year: "numeric",
        timeZone: "America/Mexico_City",
      }).format(new Date());
      doc.setTitle("Constancia " + anio);
      const fondo = await doc.save();
      const guardado = await a.admin.storage
        .from("libro")
        .upload("plantillas/constancia-" + anio + ".pdf", fondo, {
          contentType: "application/pdf",
        });
      assert.equal(guardado.error, null);
      process.env.LIBRO_CONSTANCIA_SHA256 = "0".repeat(64);
      assert.match((await emitir()).error, /plantilla/);
      process.env.LIBRO_CONSTANCIA_SHA256 = sha(fondo);
      const original = acta.datos.capitulo.numero;
      acta.datos.capitulo.numero = 999;
      assert.equal((await emitir()).ok, false);
      acta.datos.capitulo.numero = original;
      const titulo = acta.datos.obra_titulo;
      acta.datos.obra_titulo = "Otra obra";
      assert.match((await emitir()).error, /plantilla/);
      acta.datos.obra_titulo = titulo;
      assert.deepEqual([...(await a.constanciasEmitidas([acta.id]))], []);
      a.cambiar(sesionRevisor);
    },
  );

  await t.test(
    "doble clic genera un único PDF, con folio y verificación sin datos personales",
    async () => {
      const acta = fixture.libro_actas[0];
      a.cambiar(coordinacion);
      const certificar = () => a.emitirConstanciaAction(acta.id);
      const [primera, segunda] = await Promise.all([
        certificar(),
        certificar(),
      ]);
      assert.equal(primera.ok, true, primera.error);
      assert.deepEqual(segunda, primera);
      assert.deepEqual(await certificar(), primera);
      assert.deepEqual(
        [...(await a.constanciasEmitidas([acta.id, randomUUID()]))],
        [acta.id],
      );
      const eventos = fixture.libro_eventos.filter(
        (e) => e.tipo === a.EMISION_CONSTANCIA,
      );
      assert.equal(eventos.length, 1);
      const { id: codigo, detalle } = eventos[0];
      assert.equal(codigo, a.codigoConstancia(acta.id));
      assert.equal(await a.verificarConstancia(randomUUID()), null);
      assert.equal(await a.verificarConstancia(acta.hash_folio), null);
      const blob = (
        await a.admin.storage.from("libro").download(detalle.storage_path)
      ).data;
      const bytes = new Uint8Array(await blob.arrayBuffer());
      const doc = await PDFDocument.load(bytes);
      assert.equal(doc.getPageCount(), 1);
      const link = doc.getPages()[0].node.Annots().lookup(0);
      const url = link
        .lookup(PDFName.of("A"))
        .lookup(PDFName.of("URI"))
        .decodeText();
      assert.equal(
        url,
        "https://prueba.invalid/libro_IC_DRCBE/v/constancia/" +
          codigo.toUpperCase(),
      );
      a.cambiar();
      const consulta = await a.verificarConstancia(codigo);
      assert.deepEqual(consulta, {
        folio: "CRP-" + acta.anio + "-001",
        fecha: detalle.fecha,
        numero: 1,
        estado: "vigente",
        sha256: sha(bytes),
      });
      assert.notEqual(
        sha(Buffer.concat([bytes, Buffer.from("cambio")])),
        consulta.sha256,
      );
      assert.notEqual((await archivo(acta.id, "?tipo=constancia")).status, 302);
      a.cambiar(sesionRevisor);
      const respuesta = await archivo(acta.id, "?tipo=constancia&descargar=1");
      assert.equal(respuesta.status, 302);
      assert.ok(
        respuesta.headers.get("location").includes(detalle.storage_path),
      );
    },
  );

  await t.test(
    "solo coordinación cierra correcciones menores sobre otro PDF con dos actas vigentes",
    async () => {
      const obtener = async () =>
        (await a.obtenerExpedienteCapitulo(capituloId)).menores;
      a.cambiar(coordinacion);
      assert.equal(await obtener(), null);
      const previa = fixture.libro_revisiones[0];
      const acta = fixture.libro_actas[0];
      const asignacion = {
        ...fixture.libro_asignaciones[0],
        id: randomUUID(),
        revisor_email: otra,
      };
      const revision = {
        ...previa,
        id: randomUUID(),
        asignacion_id: asignacion.id,
        revisor_usuario_id: randomUUID(),
        dictamen: "aprobado",
      };
      const segunda = {
        ...acta,
        id: randomUUID(),
        revision_id: revision.id,
        folio: "FICTICIO",
      };
      const version = {
        ...fixture.libro_capitulo_versiones[0],
        id: randomUUID(),
        version: 2,
      };
      fixture.libro_asignaciones.push(asignacion);
      assert.equal(await obtener(), null);
      fixture.libro_revisiones.push(revision);
      assert.equal(await obtener(), null);
      fixture.libro_actas.push(segunda);
      const sinPdf = await obtener();
      assert.equal(sinPdf.corregida, null);
      const validar = (cierreId, comprobado = true) =>
        a.validarMenoresAction({ capituloId, cierreId, comprobado });
      assert.equal((await validar(sinPdf.id)).ok, false);
      fixture.libro_capitulo_versiones.push(version);
      const listo = await obtener();
      assert.equal(listo.corregida, 2);
      assert.equal((await validar(sinPdf.id)).ok, false);
      assert.equal((await validar(listo.id, false)).ok, false);
      for (const dictamen of ["no_publicable", "aprobado_obs_mayores"]) {
        revision.dictamen = dictamen;
        assert.equal((await validar(listo.id)).ok, false);
      }
      revision.dictamen = "aprobado";
      revision.version_id = version.id;
      assert.equal(await obtener(), null);
      revision.version_id = versionId;
      a.cambiar(sesionRevisor);
      assert.equal((await validar(listo.id)).ok, false);
      assert.equal((await archivo(segunda.id)).status, 403);
      assert.equal((await archivo(segunda.id, "?tipo=editorial")).status, 403);
      fixture.libro_capitulos[0].autores = "Autor reservado";
      const propios = await a.listarMisCapitulos(await a.obtenerSesionLibro());
      assert.equal(propios.length, 1);
      assert.ok(!JSON.stringify(propios).includes(otra));
      assert.ok(!JSON.stringify(propios).includes("Autor reservado"));
      assert.deepEqual(Object.keys(propios[0].capitulo).sort(), [
        "id",
        "numero",
        "titulo",
        "version",
      ]);
      a.cambiar(coordinacion);
      assert.equal((await validar(listo.id)).ok, true);
      assert.equal((await validar(listo.id)).ok, true);
      assert.equal(
        fixture.libro_eventos.filter((e) => e.tipo === a.EVENTO_MENORES).length,
        1,
      );
      assert.equal(
        (await obtener()).aprobado.correo,
        fixture.libro_equipo[0].email,
      );
      assert.equal(
        (await a.quitarVersionAction({ versionId: version.id })).ok,
        false,
      );
      const fila = (await a.obtenerTablero()).filas.find(
        (f) => f.capitulo.id === capituloId,
      );
      assert.ok(fila.menores.aprobado);
      assert.ok(fila.revisores.find((r) => r.email === revisor).aceptadaAt);
      const constancias = a.revisionesParaConstancias([
        fila,
        { ...fila, capitulo: { numero: 999 } },
      ]);
      assert.equal(constancias.length, 2);
      assert.ok(
        constancias.every((p) => p.total === 1 && p.emitidas.length === 1),
      );
      segunda.estado = "anulada";
      assert.equal(await obtener(), null);
      const pendientes = a.revisionesParaConstancias(
        (await a.obtenerTablero()).filas,
      );
      assert.equal(pendientes.length, 1);
      segunda.estado = "vigente";
      segunda.id = randomUUID();
      assert.equal((await obtener()).aprobado, null);
      fixture.libro_capitulo_versiones.pop();
      fixture.libro_actas.pop();
      fixture.libro_revisiones.pop();
      fixture.libro_asignaciones.pop();
      a.cambiar(sesionRevisor);
    },
  );
  await t.test(
    "reabrir anula ambos documentos, conserva respuestas y requiere ratificar la declaración",
    async () => {
      a.cambiar(coordinacion);
      const acta = fixture.libro_actas[0];
      assert.equal((await archivo(acta.id, "?tipo=editorial")).status, 302);
      assert.equal(
        (
          await a.reabrirRevisionAction({
            revisionId: acta.revision_id,
            motivo: "Corrección de prueba",
          })
        ).ok,
        true,
      );
      a.cambiar(sesionRevisor);
      assert.equal((await archivo(acta.id)).status, 403);
      const anterior = a.codigoConstancia(acta.id);
      assert.equal((await a.verificarConstancia(anterior)).estado, "anulada");
      assert.equal((await archivo(acta.id, "?tipo=constancia")).status, 403);
      assert.equal((await archivo(acta.id, "?tipo=editorial")).status, 403);
      const rev = fixture.libro_revisiones[0];
      assert.deepEqual(rev.borrador.editorial, borrador.editorial);
      assert.equal(rev.borrador.declaracion, false);
      borrador.dictamen = "no_publicable";
      borrador.editorial.textos.recomendacion =
        "No. Ejemplo ficticio de una segunda emisión.";
      const nueva = await emitir();
      assert.match(nueva.data.folio, /002$/);
      assert.equal(rev.dictamen, "no_publicable");
      a.cambiar(coordinacion);
      assert.equal((await a.emitirConstanciaAction(acta.id)).ok, false);
      assert.equal((await archivo(acta.id, "?tipo=constancia")).status, 404);
      const vigente = fixture.libro_actas.find((a) => a.estado === "vigente");
      const codigo = a.codigoConstancia(vigente.id);
      assert.notEqual(codigo, anterior);
      assert.equal(await a.verificarConstancia(codigo), null);
      assert.match(
        (await a.emitirConstanciaAction(vigente.id)).data.folio,
        /-002$/,
      );
      assert.equal((await a.verificarConstancia(codigo)).estado, "vigente");
      assert.equal((await a.verificarConstancia(anterior)).estado, "anulada");
      a.cambiar(sesionRevisor);
    },
  );
  await t.test(
    "al retirar la última asignación deja de valer la sesión abierta",
    async () => {
      fixture.libro_asignaciones.find(
        (x) => x.revisor_email === revisor,
      ).activa = false;
      assert.equal(await a.obtenerSesionLibro(), null);
      assert.equal((await a.guardarMisDatosAction(datos)).ok, false);
      assert.deepEqual(fixture.usuarios, usuarios);
      assert.deepEqual(fixture.usuario_roles, roles);
    },
  );
  await t.test(
    "coordinación usa un perfil independiente aunque ya tenga ficha en el comité",
    async () => {
      const email = fixture.libro_equipo[0].email;
      a.cambiar(coordinacion);
      const previo = await a.obtenerSesionLibro();
      assert.equal(previo.perfil, null);
      assert.equal(previo.usuarioId, null);
      assert.ok(!("cuenta" in previo));
      assert.equal((await a.guardarMisDatosAction(datos)).ok, true);
      const perfil = fixture.libro_perfiles.find((p) => p.email === email);
      assert.equal(perfil.usuario_ceics_id, null);
      assert.notEqual(
        perfil.usuario_id,
        usuarios.find((u) => u.email === email).id,
      );
      assert.deepEqual(fixture.usuarios, usuarios);
      assert.deepEqual(fixture.usuario_roles, roles);
      assert.equal(
        (
          await a.agregarEquipoAction({
            email: "equipo@cucei.udg.mx",
            nota: "",
          })
        ).ok,
        true,
      );
      await entrar("equipo@cucei.udg.mx", "coordinacion");
      assert.equal((await a.obtenerSesionLibro()).esCoordinador, true);
    },
  );
  await t.test(
    "un perfil anterior del libro conserva su identidad y su firma al desvincularse",
    async () => {
      a.cambiar(coordinacion);
      const email = fixture.libro_equipo[0].email;
      const id = usuarios.find((u) => u.email === email).id;
      const anterior = fixture.libro_perfiles.find((p) => p.email === email);
      Object.assign(anterior, {
        usuario_id: id,
        usuario_ceics_id: id,
        firma_storage_path: "firmas/previa.png",
      });
      assert.equal((await a.guardarMisDatosAction(datos)).ok, true);
      const actual = fixture.libro_perfiles.find((p) => p.email === email);
      assert.equal(actual.usuario_ceics_id, null);
      assert.equal(actual.usuario_id, id);
      assert.equal(actual.firma_storage_path, "firmas/previa.png");
      assert.deepEqual(fixture.usuarios, usuarios);
      assert.deepEqual(fixture.usuario_roles, roles);
    },
  );
  await t.test(
    "un correo de académicos no crea usuario ni rol en CEICS",
    async () => {
      fixture.libro_config[0].registro_abierto = true;
      const email = "local.ficticio@academicos.udg.mx";
      fixture.libro_equipo.push({ email });
      await entrar(email, "coordinacion");
      assert.equal((await a.guardarMisDatosAction(datos)).ok, true);
      const u = await a.obtenerSesionLibro();
      assert.ok(u.perfil);
      assert.equal(
        fixture.libro_perfiles.find((p) => p.email === email).usuario_ceics_id,
        null,
      );
      assert.deepEqual(fixture.usuarios, usuarios);
      assert.deepEqual(fixture.usuario_roles, roles);
      fixture.libro_equipo.pop();
      assert.equal(await a.obtenerSesionLibro(), null);
    },
  );
  await t.test(
    "la sesión previa espera la aceptación y no permite firmar por otra cuenta",
    async () => {
      const email = "local.ficticio@academicos.udg.mx";
      assert.equal(await a.obtenerSesionLibro(), null);
      fixture.libro_asignaciones.push({
        id: randomUUID(),
        revisor_email: email,
        activa: true,
        capitulo_id: capituloId,
      });
      assert.equal(await a.obtenerSesionLibro(), null);
      await assert.rejects(a.obtenerUsuarioLibro, /aceptar$/);
      assert.equal((await a.guardarMisDatosAction(datos)).ok, false);
      const aceptar = (correo, valor) =>
        a.aceptarInvitacionAction(formulario({ correo, aceptar: valor }));
      await assert.rejects(aceptar(revisor, "si"), /redirección/);
      await assert.rejects(aceptar(email, "no"), /aceptar$/);
      assert.equal(await a.obtenerSesionLibro(), null);
      await assert.rejects(aceptar(email, "si"), /bienvenida$/);
      assert.equal((await a.obtenerSesionLibro()).email, email);
      assert.equal(await a.invitacionPendiente(), null);
    },
  );
  await t.test(
    "omitir la invitación del enlace no abre el capítulo ni registra aceptación",
    async () => {
      const email = "otro.ficticio@cualtos.udg.mx";
      fixture.libro_asignaciones.push({
        id: randomUUID(),
        revisor_email: email,
        activa: true,
        capitulo_id: capituloId,
      });
      a.cambiar();
      await pedir(email);
      const campos = new URL(a.buzon.at(-1).enlace).searchParams;
      assert.equal(campos.get("invitacion"), "1");
      campos.delete("invitacion");
      await assert.rejects(a.confirmarAccesoAction(campos), /aceptar$/);
      assert.equal(await a.obtenerSesionLibro(), null);
      assert.ok(
        !fixture.libro_eventos.some(
          (e) => e.actor_email === email && e.tipo === a.EVENTO_ACEPTACION,
        ),
      );
    },
  );
  for (const dominio of ["arizona.edu", "hcg.gob.mx"]) {
    await t.test("acceso directo al tablero sin perfil y baja inmediata en " + dominio, async () => {
      const email = "coordinacion.ficticia@" + dominio;
      const mensajes = a.buzon.length;
      a.cambiar(coordinacion);
      assert.equal((await a.asignarAction({ texto: email + ": 1" })).ok, false);
      assert.equal((await a.agregarEquipoAction({ email, nota: "" })).ok, false);
      fixture.libro_equipo.push({ email });
      assert.deepEqual(await pedir("otra.persona@" + dominio), { ok: true });
      assert.equal(a.buzon.length, mensajes);
      const navegador = await entrar(email, "coordinacion");
      const u = await a.exigirCoordinador();
      assert.equal(u.email, email);
      assert.equal(u.perfil, null);
      assert.equal(await a.puedeLeerCapitulo(u, capituloId), true);
      assert.equal(await a.puedeLeerCapitulo(u, otroId), true);
      assert.equal(await a.invitacionPendiente(), null);
      assert.deepEqual(fixture.usuarios, usuarios);
      assert.deepEqual(fixture.usuario_roles, roles);
      a.cambiar(coordinacion);
      assert.equal((await a.quitarEquipoAction({ email })).ok, true);
      a.cambiar(navegador);
      assert.equal(await a.obtenerSesionLibro(), null);
      await assert.rejects(a.exigirCoordinador, /ingresar$/);
    });
  }
  await t.test("retirar la coordinación externa invalida un enlace sin canjear", async () => {
    const email = "baja.ficticia@arizona.edu";
    fixture.libro_equipo.push({ email });
    a.cambiar();
    assert.deepEqual(await pedir("  " + email.toUpperCase() + " "), { ok: true });
    assert.equal(a.buzon.at(-1).para, email);
    fixture.libro_equipo.pop();
    assert.equal((await confirmar()).ok, false);
    assert.equal(await a.obtenerSesionLibro(), null);
  });
  assert.deepEqual(await (await simular(BASE + "/test/errores")).json(), []);
});
