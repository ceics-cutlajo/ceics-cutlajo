/**
 * Pruebas del texto del acta en PDF: símbolos científicos («≥», letras
 * griegas), texto pegado desde Word o PDF y caracteres imposibles de imprimir.
 * Genera actas FICTICIAS en memoria y las vuelve a leer: no hay red, base de
 * datos ni credenciales.
 *
 *   node --test scripts/test-acta-pdf.mjs
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { test } from "node:test";

const require = createRequire(import.meta.url);
const ts = require("typescript");
const root = path.resolve(import.meta.dirname, "..");
// El generador busca el escudo en `public/` a partir de la carpeta de trabajo.
process.chdir(root);

const cargados = new Map();
/** Paquetes sin red ni credenciales que el generador del acta sí usa. */
const PAQUETES_LOCALES = new Set(["pdf-lib", "qrcode", "node:fs", "node:path"]);

/** Transpila un módulo .ts a CommonJS y lo evalúa (resuelve `@/…` y relativos). */
function cargar(archivo) {
  const absoluto = path.resolve(root, archivo);
  if (cargados.has(absoluto)) return cargados.get(absoluto).exports;
  const salida = ts.transpileModule(fs.readFileSync(absoluto, "utf8"), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
  }).outputText;
  const modulo = { exports: {} };
  cargados.set(absoluto, modulo);
  const requerir = (especificador) => {
    if (especificador.startsWith("@/")) {
      return cargar(path.join("src", especificador.slice(2)) + ".ts");
    }
    if (especificador.startsWith(".")) {
      return cargar(
        path.relative(root, path.resolve(path.dirname(absoluto), especificador)) + ".ts",
      );
    }
    if (PAQUETES_LOCALES.has(especificador)) return require(especificador);
    throw new Error(`El módulo ${archivo} importa "${especificador}", que no está permitido aquí.`);
  };
  new Function("module", "exports", "require", salida)(modulo, modulo.exports, requerir);
  return modulo.exports;
}

const texto = cargar("src/lib/actas/texto-pdf.ts");
const { generarActaPdf } = cargar("src/lib/actas/generar-pdf.ts");
const { PDFDocument, PDFDict, PDFName, StandardFonts } = require("pdf-lib");
const leerPdf = require("pdf-parse/lib/pdf-parse.js");

/** Carácter a partir de su código: los invisibles no se escriben a mano. */
const c = (...codigos) => String.fromCodePoint(...codigos);

/** Acta ficticia mínima; `cambios` sustituye lo que cada prueba necesita. */
function datosActa(cambios = {}) {
  const base = {
    numero_oficio: "CEICS-CUTLAJO/2026/999",
    anio_oficio: 2026,
    consecutivo_oficio: "999",
    fecha_emision_iso: "2026-12-11",
    fecha_emision_larga: "11 de diciembre de 2026",
    ip: {
      titulo: "Dra.",
      nombre_completo: "Persona Ficticia De Prueba",
      codigo_udg: "0000000",
      adscripcion: "Departamento Ficticio de Ciencias de la Salud",
    },
    protocolo: {
      clave: "2026-999",
      titulo: "Protocolo ficticio para probar la emisión del acta",
      tipo_investigacion: "Investigación clínica",
      clasificacion_riesgo: "Riesgo mínimo",
      area_conocimiento: "Medicina y Ciencias de la Salud",
      fecha_sometimiento: "2026-12-01",
      fecha_sometimiento_larga: "1 de diciembre de 2026",
    },
    sesion: { tipo: "ordinaria", numero: 1, fecha_iso: "2026-12-10", fecha_larga: "10 de diciembre de 2026" },
    resolucion: {
      estado: "CONDICIONADO A MODIFICACIONES MAYORES",
      tiene_observaciones: true,
      observaciones: ["Precisar los criterios de inclusión."],
      vigencia_meses: 12,
      fecha_vencimiento_larga: "11 de diciembre de 2027",
    },
    marco_normativo: ["Ley General de Salud.", "Declaración de Helsinki."],
    votacion: {
      total_miembros: 3,
      presentes: 3,
      favor: 2,
      contra: 0,
      abstencion: 1,
      miembros: [
        { cargo: "Presidente", nombre: "Presidente Ficticio", codigo_udg: "1111111", voto: "A favor" },
        { cargo: "Secretaria", nombre: "Secretaria Ficticia", codigo_udg: "2222222", voto: "A favor" },
        { cargo: "Vocal", nombre: "Vocal Ficticio", codigo_udg: "3333333", voto: "Abstención" },
      ],
    },
    presidente: { titulo: "Dr.", nombre: "Presidente Ficticio", codigo_udg: "1111111" },
    firmante: {
      titulo: "Dr.",
      nombre: "Presidente Ficticio",
      codigo_udg: "1111111",
      rol: "presidente",
      cargo: "Presidente",
      cargo_lineas: ["Presidente del Comité de Ética en Investigación", "en Ciencias de la Salud (CEICS)"],
      por_delegacion: false,
    },
    folio: { hash: "0123456789abcdef", url_verificacion: "https://ejemplo.invalid/v/0123456789abcdef" },
  };
  return { ...base, ...cambios };
}

const conObservaciones = (observaciones) =>
  datosActa({ resolucion: { ...datosActa().resolucion, observaciones } });

/**
 * Texto del PDF sin espacios ni saltos: el lector los coloca a su manera.
 * Se le entrega una copia con memoria propia (ver `leerPdf` en
 * src/lib/protocolos/extraccion.ts): con un Buffer pequeño falla a ratos.
 */
async function textoCompacto(buffer) {
  return (await leerPdf(new Uint8Array(buffer))).text
    .replace(/\s+/g, "")
    // El lector devuelve «incremento», «ohmio» y «micro» donde el acta dibuja
    // las letras griegas Δ, Ω y μ (son el mismo dibujo en la tipografía).
    .replaceAll(c(0x2206), "Δ")
    .replaceAll(c(0x2126), "Ω")
    .replaceAll(c(0xb5), "μ");
}

/** Nombres de las tipografías incrustadas en el PDF. */
async function tipografias(buffer) {
  const doc = await PDFDocument.load(buffer);
  const nombres = new Set();
  for (const [, objeto] of doc.context.enumerateIndirectObjects()) {
    if (!(objeto instanceof PDFDict)) continue;
    const base = objeto.get(PDFName.of("BaseFont"));
    if (base) nombres.add(String(base).replace(/^\//, ""));
  }
  return [...nombres].sort();
}

/** Qué puede dibujar cada tipografía, leído de la propia biblioteca de PDF. */
async function fuentesReales() {
  const doc = await PDFDocument.create();
  return [StandardFonts.TimesRoman, StandardFonts.Symbol, StandardFonts.ZapfDingbats].map((f) => {
    const juego = new Set(doc.embedStandardFont(f).getCharacterSet());
    return (codigo) => juego.has(codigo);
  });
}

// ---------------------------------------------------------------------------
// Normalización
// ---------------------------------------------------------------------------

test("normalizar: conserva los símbolos que sí se pueden dibujar", () => {
  for (const s of ["Edad ≥ 18 años", "IMC ≤ 30 kg/m²", "p < 0.05 ± 2", "TNF-α y β-lactámicos", "5 μg/dL", "«cita» — nota"]) {
    assert.equal(texto.normalizarTextoActa(s), s);
  }
});

test("normalizar: equivalencias que no cambian el sentido", () => {
  const casos = [
    ["IMC ⩾ 30 y edad ⩽ 65", "IMC ≥ 30 y edad ≤ 65"],
    ["1 × 10⁻⁶ mol", "1 × 10^-6 mol"],
    ["10⁶ UFC", "10^6 UFC"],
    ["área en m² y mm³", "área en m² y mm³"],
    ["SpO₂ y CO₂", "SpO2 y CO2"],
    ["ﬁbrosis y reﬂujo", "fibrosis y reflujo"],
    ["37 ℃", "37 °C"],
    ["fase Ⅲ", "fase III"],
    ["‘simples’ y “dobles”…", "'simples' y \"dobles\"..."],
    ["rango 5–10", "rango 5-10"],
    ["no‑separable", "no-separable"],
    [c(0xf0b7) + " viñeta de Word", "• viñeta de Word"],
  ];
  for (const [entrada, esperado] of casos) {
    assert.equal(texto.normalizarTextoActa(entrada), esperado, entrada);
  }
});

test("normalizar: espacios raros, invisibles y acentos descompuestos del copiar y pegar", () => {
  // Espacio de no separación, espacio fino y estrecho, tabulador
  assert.equal(
    texto.normalizarTextoActa(`a${c(0xa0)}b${c(0x2009)}c${c(0x202f)}d\te`),
    "a b c d e",
  );
  // Ancho cero, marca de orden de bytes, guion opcional: desaparecen
  assert.equal(texto.normalizarTextoActa(`eva${c(0x200b)}lua${c(0xfeff)}ci${c(0xad)}on`), "evaluacion");
  // «o» + acento suelto (así llega el texto copiado de muchos PDF) → «ó»
  const descompuesto = `evaluacio${c(0x301)}n e${c(0x301)}tica`;
  assert.notEqual(descompuesto, "evaluación ética");
  assert.equal(texto.normalizarTextoActa(descompuesto), "evaluación ética");
  // Saltos de línea de Windows y separadores Unicode → salto simple
  assert.equal(texto.normalizarTextoActa(`uno\r\ndos\rtres${c(0x2028)}cuatro`), "uno\ndos\ntres\ncuatro");
});

// ---------------------------------------------------------------------------
// Reparto entre tipografías
// ---------------------------------------------------------------------------

test("segmentar: cada tramo va con la primera tipografía que lo puede dibujar", async () => {
  const fuentes = await fuentesReales();
  assert.deepEqual(texto.segmentarPorFuente("Edad ≥ 18 y TNF-α", fuentes), [
    { texto: "Edad ", fuente: 0 },
    { texto: "≥", fuente: 1 },
    { texto: " 18 y TNF-", fuente: 0 },
    { texto: "α", fuente: 1 },
  ]);
  assert.deepEqual(texto.segmentarPorFuente("Cumple ✓", fuentes), [
    { texto: "Cumple ", fuente: 0 },
    { texto: "✓", fuente: 2 },
  ]);
  // Lo que Times ya tiene se queda en Times aunque Symbol también lo tenga.
  assert.deepEqual(texto.segmentarPorFuente("5 ± 2 µg × 3°", fuentes), [
    { texto: "5 ± 2 µg × 3°", fuente: 0 },
  ]);
  assert.throws(() => texto.segmentarPorFuente("hola 😀", fuentes), /no puede imprimir: «😀»/);
});

test("no imprimibles: uno por carácter, con el fragmento donde aparece", async () => {
  const fuentes = await fuentesReales();
  assert.deepEqual(texto.caracteresNoImprimibles(["Edad ≥ 18, CO₂, 10⁻⁶, ✓"], fuentes), []);
  const lista = texto.caracteresNoImprimibles(
    ["Revisar el consentimiento 😀 antes de iniciar", "otra 😀 vez y 漢"],
    fuentes,
  );
  assert.deepEqual(lista.map((x) => x.caracter), ["😀", "漢"]);
  assert.equal(lista[0].codigo, "U+1F600");
  assert.match(lista[0].contexto, /consentimiento 😀 antes/);
  assert.match(texto.mensajeNoImprimibles(lista), /caracteres que el acta no puede imprimir: «😀» \(en «.*»\), «漢»/);
  assert.match(texto.mensajeNoImprimibles(lista.slice(0, 1)), /un carácter que el acta no puede imprimir/);
});

test("recolectar: junta todo el texto de un acta, a cualquier profundidad", () => {
  const todos = texto.recolectarTextos(conObservaciones(["Observación A", "Observación B"]));
  assert.ok(todos.includes("Observación A") && todos.includes("Observación B"));
  assert.ok(todos.includes("Vocal Ficticio") && todos.includes("2026-999"));
  assert.ok(todos.every((t) => typeof t === "string"));
});

// ---------------------------------------------------------------------------
// El acta completa
// ---------------------------------------------------------------------------

test("acta: una observación con «≥» ya no impide emitir (caso real del 11 dic 2026)", async () => {
  const pdf = await generarActaPdf(
    conObservaciones(["Incluir únicamente participantes con edad ≥ 18 años."]),
  );
  assert.equal(pdf.subarray(0, 5).toString("latin1"), "%PDF-");
  assert.ok((await textoCompacto(pdf)).includes("edad≥18años"));
  assert.deepEqual(await tipografias(pdf), ["Symbol", "Times-Bold", "Times-Roman"]);
});

test("acta: símbolos científicos, griego, superíndices y marcas de verificación", async () => {
  const pdf = await generarActaPdf(
    conObservaciones([
      "Criterios: edad ≥ 18 y ≤ 65 años; IMC ≠ 0; diferencia ≈ 5 ± 2 %.",
      "Dosis de 5 μg/kg; marcadores TNF-α, IL-1β e interferón-γ; cambio Δ > 10 %.",
      "Concentración 1 × 10⁻⁶ mol/L; saturación SpO₂ ≥ 92 %; flujo → destino.",
      "Lista de cotejo: ✓ consentimiento, ✗ carta de confidencialidad.",
    ]),
  );
  const leido = await textoCompacto(pdf);
  for (const fragmento of ["edad≥18y≤65años", "IMC≠0", "≈5±2%", "5μg/kg", "TNF-α", "IL-1β", "interferón-γ", "Δ>10%", "10^-6mol/L", "SpO2≥92%", "flujo→destino"]) {
    assert.ok(leido.includes(fragmento), `falta «${fragmento}» en el PDF`);
  }
  assert.deepEqual(await tipografias(pdf), ["Symbol", "Times-Bold", "Times-Roman", "ZapfDingbats"]);
});

test("acta: símbolos también en el título, la adscripción y los nombres", async () => {
  const base = datosActa();
  const pdf = await generarActaPdf(
    datosActa({
      protocolo: { ...base.protocolo, titulo: "Efecto de la vitamina D₃ sobre TNF-α en adultos ≥ 60 años con IMC ≥ 30 kg/m²" },
      ip: { ...base.ip, adscripcion: `Laboratorio de Inmunologi${c(0x301)}a${c(0xa0)}Cli${c(0x301)}nica` },
    }),
  );
  const leido = await textoCompacto(pdf);
  assert.ok(leido.includes("vitaminaD3sobreTNF-αenadultos≥60años"));
  assert.ok(leido.includes("LaboratoriodeInmunologíaClínica"));
  assert.ok(leido.includes("LABORATORIODEINMUNOLOGÍACLÍNICA"));
});

test("acta: una observación larga llena de símbolos se ajusta al renglón sin perder texto", async () => {
  const frase = "la mediana fue ≥ 12 μg/dL (α = 0.05, β = 0.20) y la diferencia Δ ≤ 3 ± 1";
  const larga = Array.from({ length: 12 }, (_, i) => `(${i + 1}) ${frase}`).join("; ") + ".";
  const pdf = await generarActaPdf(conObservaciones([larga]));
  const leido = await textoCompacto(pdf);
  for (let i = 1; i <= 12; i++) {
    assert.ok(leido.includes(`(${i})lamedianafue≥12μg/dL(α=0.05,β=0.20)yladiferenciaΔ≤3±1`), `falta la repetición ${i}`);
  }
});

test("acta: sin símbolos, no se incrusta ninguna tipografía adicional", async () => {
  const pdf = await generarActaPdf(datosActa());
  assert.deepEqual(await tipografias(pdf), ["Times-Bold", "Times-Roman"]);
  assert.ok((await textoCompacto(pdf)).includes("Precisarloscriteriosdeinclusión."));
});

test("acta: un carácter imposible se rechaza diciendo cuál es y dónde está", async () => {
  await assert.rejects(
    generarActaPdf(conObservaciones(["Corregir el formato 😀 de consentimiento."])),
    (e) => {
      assert.match(e.message, /el texto contiene un carácter que el acta no puede imprimir: «😀»/);
      assert.match(e.message, /rregir el formato 😀 de consentimiento/);
      assert.match(e.message, /Sustitúyelo por texto y vuelve a emitir\.$/);
      return true;
    },
  );
});
