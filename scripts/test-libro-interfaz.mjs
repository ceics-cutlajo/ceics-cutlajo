/** Componentes reales renderizados en memoria, sin cuentas ni red. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import React from "react";
import { renderToStaticMarkup as render } from "react-dom/server";
import ts from "typescript";
import { evaluacionFicticia } from "./libro-editorial-prueba.mjs";

const require = createRequire(import.meta.url);
const raiz = path.resolve(import.meta.dirname, "../src");
const base = path.join(raiz, "app/(libro)/libro_IC_DRCBE");
const h = React.createElement;
let usuario = {};
const dobles = {
  "@/lib/libro/sesion": {
    obtenerUsuarioLibro: async () => usuario,
    obtenerSesionLibro: async () => null,
    invitacionPendiente: async () => ({ email: "prueba@cualtos.udg.mx" }),
    tienePerfil: (u) => !!u.perfil,
  },
  "@/lib/libro/revision-actions": {},
  "@/lib/libro/perfil-actions": {},
  "@/lib/libro/acceso-actions": {
    aceptarInvitacionAction() {},
    salirLibroAction() {},
  },
  "@/lib/actas/formatos": { fechaLarga: () => "Fecha de prueba" },
  "@/lib/libro/queries": {
    obtenerActaPorHash: async () => ({
      estado: "vigente",
      folio: "RP/001",
      hash_folio: "1010101010101010",
      datos: {
        capitulo: { numero: 1, titulo: "Texto ficticio" },
        revisor: { nombre: "Nombre reservado" },
      },
    }),
  },
  "@/components/ui/toast": { useToast: () => ({}) },
  "@/lib/auth/actions": { logoutAction() {} },
  "next/image": {
    __esModule: true,
    default: ({ src, alt }) => h("img", { src, alt }),
  },
  "next/link": {
    __esModule: true,
    default: "a",
    useLinkStatus: () => ({ pending: false }),
  },
  "next/navigation": {
    useRouter: () => ({}),
    usePathname: () => ruta,
    useSelectedLayoutSegment: () => segmento,
  },
  "@vercel/analytics/next": { Analytics: () => "analitica" },
};
let ruta = "/libro_IC_DRCBE";
let segmento = "(libro)";
const modulos = new Map();
function cargar(ruta) {
  const archivo = [".ts", ".tsx"]
    .map((ext) => ruta + ext)
    .find((f) => fs.existsSync(f));
  assert.ok(archivo, ruta);
  if (modulos.has(archivo)) return modulos.get(archivo);
  const modulo = { exports: {} };
  const js = ts.transpileModule(fs.readFileSync(archivo, "utf8"), {
    fileName: archivo,
    compilerOptions: {
      jsx: ts.JsxEmit.ReactJSX,
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
  }).outputText;
  const importar = (id) => {
    if (Object.hasOwn(dobles, id)) return dobles[id];
    if (id.startsWith("@/")) return cargar(path.resolve(raiz, id.slice(2)));
    if (id.startsWith("."))
      return cargar(path.resolve(path.dirname(archivo), id));
    return require(id);
  };
  new Function("module", "exports", "require", js)(
    modulo,
    modulo.exports,
    importar,
  );
  modulos.set(archivo, modulo.exports);
  return modulo.exports;
}
test("la analítica del comité excluye todo el grupo de rutas del libro", () => {
  const { AnaliticaComite } = cargar(
    raiz + "/components/layout/AnaliticaComite",
  );
  assert.equal(render(h(AnaliticaComite)), "");
  for (segmento of ["(app)", "(auth)", "transparencia", "v"]) {
    assert.equal(render(h(AnaliticaComite)), "analitica");
  }
  segmento = "(libro)";
});

test("los menús de CEICS y del libro no se enlazan y el acceso no precarga la otra identidad", () => {
  const { Sidebar } = cargar(raiz + "/components/layout/Sidebar");
  const { NavLibro } = cargar(base + "/(privado)/nav-libro");
  const { FormularioAcceso } = cargar(
    base + "/(publico)/ingresar/formulario-acceso",
  );
  const marco = cargar(base + "/(publico)/layout").default;
  const acceso = render(h(marco, null, h(FormularioAcceso)));
  assert.match(acceso, /Acceso exclusivo/);
  assert.match(acceso, /type="email"[^>]*value=""/);
  assert.doesNotMatch(acceso, /CEICS|comité|sesión abierta|type="password"/i);
  for (const esCoordinador of [false, true]) {
    const menu = render(h(NavLibro, { esCoordinador }));
    assert.doesNotMatch(menu, /CEICS|comité|protocolo/i);
    const enlaces = [...menu.matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
    assert.equal(enlaces.length, esCoordinador ? 7 : 3);
    assert.ok(
      enlaces.every((url) => url === ruta || url.startsWith(ruta + "/")),
    );
    assert.equal(menu.includes("Asignar revisores"), esCoordinador);
  }
  ruta = "/dashboard";
  const usuario = { nombre: "Prueba", cargo: "Prueba", iniciales: "P" };
  for (const rol of [
    "presidente",
    "comite_secretario",
    "comite_vocal",
    "investigador",
    "admin_sistema",
  ]) {
    const menu = render(h(Sidebar, { usuario, rol }));
    assert.match(menu, /CEICS/);
    assert.doesNotMatch(menu, /libro|capítulos|revisión por pares/i);
  }
  ruta = "/libro_IC_DRCBE";
});

const bienvenida = cargar(base + "/(privado)/bienvenida/page").default;
const { PanelRevision } = cargar(
  base + "/(privado)/capitulo/[id]/panel-revision",
);
const { Documentos } = cargar(base + "/_ui/documentos");
const { BORRADOR_VACIO } = cargar(raiz + "/lib/libro/reglas");
const { PREGUNTAS_CC, ABIERTAS_CC } = cargar(raiz + "/lib/libro/editorial");
const firmante = {
  nombre: "Revisor de prueba",
  codigoUdg: "1234567",
  firmaActualizadaAt: "2026-12-12T12:00:00Z",
};
const panel = (borradorInicial, perfil = firmante) =>
  render(
    h(PanelRevision, {
      capituloId: "prueba",
      numero: 999,
      borradorInicial,
      declaracion: "Declaración ficticia",
      firmante: perfil,
      hayArchivo: true,
      versionId: "version-ficticia",
    }),
  );
test("bienvenida tras confirmar el enlace, guía por sección y siguiente paso según perfil", async () => {
  usuario = { esCoordinador: false };
  const nuevo = render(await bienvenida());
  assert.match(
    nuevo,
    /<h1 class="[^"]*\btext-white\b[^"]*">Gracias por revisar esta obra<\/h1>/,
  );
  assert.match(nuevo, /Comunicación Científica/);
  assert.match(nuevo, /revisor externo/);
  assert.match(nuevo, /El PDF puede incluir los nombres de los autores/);
  assert.match(nuevo, /no verán tu identidad ni tu dictamen/);
  assert.match(nuevo, /href="\/libro_IC_DRCBE\/mis-datos"/);
  assert.doesNotMatch(nuevo, /\/coordinacion/);
  assert.equal(nuevo.match(/<details/g).length, 9);
  for (const titulo of [
    "Base",
    "Clínico",
    "Experto",
    "Actuar",
    "Decidir",
    "Comprender y diferenciar",
    "Confirmar",
    "Tratar y reevaluar",
    "Profundizar",
    "Aprender del caso",
    "Comprobar y ampliar",
  ])
    assert.ok(nuevo.includes(titulo));
  usuario = { esCoordinador: true, perfil: {} };
  const html = render(await bienvenida());
  assert.match(html, /href="\/libro_IC_DRCBE"/);
  assert.match(html, /href="\/libro_IC_DRCBE\/coordinacion"/);
  if (process.env.CEICS_MUESTRAS)
    fs.writeFileSync(
      path.join(process.env.CEICS_MUESTRAS, "guia.fragment"),
      nuevo,
    );
});
test("formulario completo, sin puntuación ni respuestas preseleccionadas y con restauración de negativos", () => {
  const inicio = panel(BORRADOR_VACIO);
  assert.equal(inicio.match(/type="radio"/g).length, 26);
  assert.doesNotMatch(inicio, /checked=""/);
  assert.match(inicio, /No publicable/);
  assert.match(inicio, /ambos PDF/);
  for (const [id] of [...PREGUNTAS_CC, ...ABIERTAS_CC])
    assert.ok(inicio.includes('id="cc-' + id + '"'));
  const guardado = panel({
    ...BORRADOR_VACIO,
    editorial: evaluacionFicticia(),
  });
  assert.match(guardado, /18 de 18 campos/);
  assert.match(guardado, /El ejercicio plantea/);
  assert.equal(guardado.match(/checked=""/g).length, 9);
  assert.match(
    guardado,
    /<input[^>]+name="cc-referencias"[^>]+checked=""[^>]+value="no"/,
  );
  if (process.env.CEICS_MUESTRAS)
    fs.writeFileSync(
      path.join(process.env.CEICS_MUESTRAS, "formulario.fragment"),
      inicio,
    );
});
test("la primera carga se ofrece en el capítulo y la firma guardada solo se pide al confirmar", () => {
  const sinFirma = panel(BORRADOR_VACIO, {
    ...firmante,
    firmaActualizadaAt: null,
  });
  assert.match(sinFirma, /Falta tu firma/);
  assert.match(sinFirma, /Elegir la foto de mi firma/);
  assert.match(
    sinFirma,
    /disabled=""[^>]*>Emitir revisión y generar ambos PDF/,
  );
  const conFirma = panel(BORRADOR_VACIO);
  assert.doesNotMatch(
    conFirma,
    /archivo\/firma|Cambiar mi firma|Confirmar y firmar|Falta tu firma/,
  );
});
test("la confirmación empieza bloqueada mientras se carga la firma privada", () => {
  const { ConfirmarFirma } = cargar(
    base + "/(privado)/capitulo/[id]/confirmar-firma",
  );
  const { EditorFirma } = cargar(base + "/(privado)/mis-datos/editor-firma");
  const html = render(
    h(EditorFirma, {
      ...firmante,
      vistaVigente: (cambiarFoto) =>
        h(ConfirmarFirma, {
          ...firmante,
          cambiarFoto,
          emitiendo: false,
        }),
    }),
  );
  assert.match(html, /Cargando tu firma/);
  assert.match(html, /Cambiar mi firma/);
  assert.match(html, /disabled=""[^>]*>Confirmar y firmar/);
  assert.match(html, /Todavía no/);
  assert.doesNotMatch(html, /<img|archivo\/firma/);
});
test("ambos enlaces de consulta y de descarga, con compatibilidad para actas anteriores", () => {
  const docs = (editorial) =>
    render(h(Documentos, { id: "ejemplo", folio: "ficticio", editorial }));
  assert.equal(docs(true).match(/href=/g).length, 4);
  assert.match(docs(true), /tipo=editorial&amp;descargar=1/);
  assert.equal(docs(false).match(/href=/g).length, 2);
  assert.doesNotMatch(docs(false), /tipo=editorial/);
});

test("solo la primera invitación muestra la declaración y el botón de aceptar", async () => {
  const confirmar = cargar(base + "/(publico)/confirmar/page").default;
  const sesion = cargar(base + "/(publico)/aceptar/page").default;
  const enlace = { token_hash: "ficticio", k: "sello", type: "magiclink" };
  const normal = render(
    await confirmar({ searchParams: Promise.resolve(enlace) }),
  );
  assert.match(normal, /Confirmar mi correo y entrar/);
  assert.doesNotMatch(normal, /Aceptar invitación/);
  const primera = render(
    await confirmar({
      searchParams: Promise.resolve({ ...enlace, invitacion: "1" }),
    }),
  );
  const abierta = render(await sesion({ searchParams: Promise.resolve({}) }));
  for (const html of [primera, abierta]) {
    assert.match(html, /Acepto participar/);
    assert.match(html, /confidencialidad/);
    assert.match(html, /Aceptar invitación y entrar/);
    assert.match(html, /name="aceptar" value="si"/);
  }
  assert.match(abierta, /Salir sin aceptar/);
});

test("el QR permite cotejar el acta sin publicar la identidad del revisor", async () => {
  const verificar = cargar(base + "/(publico)/v/[hash]/page").default;
  const html = render(
    await verificar({ params: Promise.resolve({ hash: "1010101010101010" }) }),
  );
  assert.match(html, /Acta auténtica y vigente/);
  assert.match(html, /RP\/001/);
  assert.doesNotMatch(html, /Nombre reservado/);
});

test("el QR de constancia muestra la vigencia y solo permite cotejar el PDF vigente", async () => {
  const id = "10101010-1111-8888-8888-eeeeeeeeeeee";
  let estado = "vigente";
  dobles["@/lib/libro/constancias"] = {
    async verificarConstancia(codigo) {
      if (codigo !== id) return null;
      if (estado === "error") throw Error("incidencia simulada");
      return {
        estado,
        folio: "CRP-2026-001",
        numero: 1,
        fecha: "2026-12-12",
        sha256: "a".repeat(64),
        nombre: "Nombre reservado",
        dictamen: "no_publicable",
      };
    },
  };
  const pagina = cargar(base + "/(publico)/v/constancia/[codigo]/page").default;
  const ver = async (codigo = id.toUpperCase()) =>
    render(await pagina({ params: Promise.resolve({ codigo }) }));
  const activa = await ver();
  assert.match(activa, /Constancia vigente/);
  assert.match(activa, /CRP-2026-001/);
  assert.match(activa, /Comprobar el PDF/);
  assert.doesNotMatch(activa, /Nombre reservado|no_publicable|archivo\/acta/);
  estado = "anulada";
  const anulada = await ver();
  assert.match(anulada, /Constancia anulada/);
  assert.doesNotMatch(anulada, /Comprobar el PDF/);
  assert.match(await ver("inexistente"), /Constancia no encontrada/);
  estado = "error";
  assert.match(await ver(), /Consulta no disponible/);
});

test("la descarga de constancia solo aparece al registrarla en el expediente", () => {
  const { Documentos } = cargar(base + "/_ui/documentos");
  const props = { id: "ejemplo", folio: "Folio", editorial: true };
  assert.doesNotMatch(render(h(Documentos, props)), /tipo=constancia/);
  for (const compacto of [false, true]) {
    const html = render(
      h(Documentos, { ...props, compacto, constancia: true }),
    );
    assert.match(html, /tipo=constancia&amp;descargar=1/);
    assert.match(html, /tipo=editorial/);
    assert.match(html, /Acta UDG/);
  }
});

test("la carga permite PDF con autoría y conserva sus bytes", async () => {
  const { PDFDocument } = require("pdf-lib");
  const pdf = await PDFDocument.create();
  pdf.setAuthor("Autora ficticia");
  pdf.addPage();
  const archivo = new File([await pdf.save()], "Cap 01 - Prueba.pdf", {
    type: "application/pdf",
  });
  let recibido;
  dobles["@supabase/supabase-js"] = {
    createClient: (_url, _clave, { auth }) => {
      assert.equal(auth.persistSession, false);
      assert.equal(auth.autoRefreshToken, false);
      assert.equal(auth.detectSessionInUrl, false);
      return {
        storage: {
          from: () => ({
            async uploadToSignedUrl(_ruta, _token, blob) {
              recibido = await blob.arrayBuffer();
              return { error: null };
            },
          }),
        },
      };
    },
  };
  dobles["@/lib/libro/coordinacion-actions"] = {
    prepararSubidaAction: async () => ({ ok: true, data: { version: 1 } }),
    confirmarSubidaAction: async () => ({ ok: true, data: { version: 1 } }),
  };
  const { subirPdfCapitulo } = cargar(base + "/_ui/subir-pdf");
  const resultado = await subirPdfCapitulo({
    archivo,
    numero: 1,
    titulo: "Prueba",
  });
  assert.equal(resultado.ok, true);
  assert.deepEqual(recibido, await archivo.arrayBuffer());
  assert.equal(
    (await PDFDocument.load(recibido)).getAuthor(),
    "Autora ficticia",
  );
});
