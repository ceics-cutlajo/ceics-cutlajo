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
    tienePerfil: (u) => !!u.perfil,
  },
  "@/lib/libro/revision-actions": {},
  "@/components/ui/toast": { useToast: () => ({}) },
  "next/link": { __esModule: true, default: "a" },
  "next/navigation": { useRouter: () => ({}) },
};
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
const bienvenida = cargar(base + "/(privado)/bienvenida/page").default;
const { PanelRevision } = cargar(
  base + "/(privado)/capitulo/[id]/panel-revision",
);
const { Documentos } = cargar(base + "/_ui/documentos");
const { BORRADOR_VACIO } = cargar(raiz + "/lib/libro/reglas");
const { PREGUNTAS_CC, ABIERTAS_CC } = cargar(raiz + "/lib/libro/editorial");
const panel = (borradorInicial) =>
  render(
    h(PanelRevision, {
      capituloId: "prueba",
      numero: 999,
      borradorInicial,
      declaracion: "Declaración ficticia",
      tieneFirma: true,
      hayArchivo: true,
      versionId: "version-ficticia",
    }),
  );
test("bienvenida tras confirmar el enlace, guía por sección y siguiente paso según perfil", async () => {
  usuario = { esCoordinador: false };
  const nuevo = render(await bienvenida());
  assert.match(nuevo, /<h1 class="[^"]*\btext-white\b[^"]*">Gracias por revisar esta obra<\/h1>/);
  assert.match(nuevo, /Comunicación Científica/);
  assert.match(nuevo, /revisor externo/);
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
test("ambos enlaces de consulta y de descarga, con compatibilidad para actas anteriores", () => {
  const docs = (editorial) =>
    render(h(Documentos, { id: "ejemplo", folio: "ficticio", editorial }));
  assert.equal(docs(true).match(/href=/g).length, 4);
  assert.match(docs(true), /tipo=editorial&amp;descargar=1/);
  assert.equal(docs(false).match(/href=/g).length, 2);
  assert.doesNotMatch(docs(false), /tipo=editorial/);
});
