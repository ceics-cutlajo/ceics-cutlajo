/**
 * Pruebas de las reglas del ciclo de observaciones (re-sometimiento →
 * verificación del comité → acta de la nueva ronda). Solo módulos puros y la
 * lectura local de PDF: no hay red, base de datos ni credenciales.
 *
 *   node --test scripts/test-reevaluacion.mjs
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { test } from "node:test";

const require = createRequire(import.meta.url);
const ts = require("typescript");
const root = path.resolve(import.meta.dirname, "..");
const cargados = new Map();
/** Paquetes sin red ni credenciales que un módulo bajo prueba sí puede usar. */
const PAQUETES_LOCALES = new Set(["pdf-parse/lib/pdf-parse.js"]);

/** Transpila un módulo .ts puro a CommonJS y lo evalúa (resuelve `@/…`). */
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
    throw new Error(
      `El módulo ${archivo} importa "${especificador}": debe ser puro para probarse aquí.`,
    );
  };
  new Function("module", "exports", "require", salida)(modulo, modulo.exports, requerir);
  return modulo.exports;
}

const reglas = cargar("src/lib/reevaluacion/reglas.ts");
const nota = cargar("src/lib/actas/nota-reevaluacion.ts");
const bandeja = cargar("src/lib/protocolos/clasificar-bandeja.ts");
const timeline = cargar("src/lib/timeline/derivar-etapa.ts");
const promptBorrador = cargar("src/lib/ia/prompt-resumen-observaciones.ts");

// ---------------------------------------------------------------------------
// Observaciones del acta
// ---------------------------------------------------------------------------

test("observaciones: lista numerada, una por renglón", () => {
  const r = reglas.parsearObservacionesActa(
    "1. Corregir el consentimiento.\n2. Anexar carta del sitio.\n3) Ajustar el cronograma.",
  );
  assert.deepEqual(r, [
    { numero: 1, texto: "Corregir el consentimiento." },
    { numero: 2, texto: "Anexar carta del sitio." },
    { numero: 3, texto: "Ajustar el cronograma." },
  ]);
});

test("observaciones: renglones de continuación se unen a su observación", () => {
  const r = reglas.parsearObservacionesActa(
    "1. Corregir el consentimiento\r\n   en la sección de riesgos.\r\n\r\n2. Anexar carta.",
  );
  assert.equal(r.length, 2);
  assert.equal(r[0].texto, "Corregir el consentimiento en la sección de riesgos.");
  assert.equal(r[1].numero, 2);
});

test("observaciones: texto sin numerar se numera en secuencia", () => {
  const r = reglas.parsearObservacionesActa("Corregir el título\nAnexar carta");
  assert.deepEqual(
    r.map((o) => [o.numero, o.texto]),
    [
      [1, "Corregir el título"],
      [2, "Anexar carta"],
    ],
  );
});

test("observaciones: numeración repetida o con huecos se renumera 1..n", () => {
  const r = reglas.parsearObservacionesActa("1. 1. Doble número\n5. Salto de número");
  assert.deepEqual(
    r.map((o) => [o.numero, o.texto]),
    [
      [1, "Doble número"],
      [2, "Salto de número"],
    ],
  );
});

test("observaciones: vacío, nulo o solo espacios → lista vacía", () => {
  assert.deepEqual(reglas.parsearObservacionesActa(null), []);
  assert.deepEqual(reglas.parsearObservacionesActa(undefined), []);
  assert.deepEqual(reglas.parsearObservacionesActa("  \n \r\n"), []);
});

// ---------------------------------------------------------------------------
// Modalidad de la ronda
// ---------------------------------------------------------------------------

test("modalidad: la ronda 1 siempre es inicial", () => {
  assert.equal(reglas.derivarTipoRonda(1, null), "inicial");
  assert.equal(reglas.derivarTipoRonda(1, "condicionado"), "inicial");
  assert.equal(reglas.derivarTipoRonda(0, undefined), "inicial");
});

test("modalidad: acta previa condicionada → re-evaluación; con observaciones menores → verificación", () => {
  assert.equal(reglas.derivarTipoRonda(2, "condicionado"), "reevaluacion");
  assert.equal(
    reglas.derivarTipoRonda(2, "aprobado_con_observaciones"),
    "verificacion_menores",
  );
  // Sin acta previa conocida se evalúa completo (lo más conservador).
  assert.equal(reglas.derivarTipoRonda(3, null), "reevaluacion");
});

test("modalidad: el registro guardado (migración 028) manda sobre la derivación", () => {
  assert.equal(
    reglas.derivarTipoRonda(2, "condicionado", "verificacion_menores"),
    "verificacion_menores",
  );
  // 'inicial' guardado en ronda 2 es el valor por omisión de la columna: no manda.
  assert.equal(reglas.derivarTipoRonda(2, "condicionado", "inicial"), "reevaluacion");
});

// ---------------------------------------------------------------------------
// Documentos por ronda
// ---------------------------------------------------------------------------

test("documentos: al corregir se prepara la ronda siguiente", () => {
  assert.equal(reglas.rondaEnPreparacion("borrador", 1), 1);
  assert.equal(reglas.rondaEnPreparacion("observaciones", 1), 2);
  assert.equal(reglas.rondaEnPreparacion("aprobado_con_observaciones", 2), 3);
  assert.equal(reglas.rondaEnPreparacion("en_revision_comite", 2), 2);
});

test("documentos: lo que el comité ya evaluó no se puede eliminar", () => {
  // Borrador: todo es de la ronda 1 y se puede quitar.
  assert.equal(reglas.puedeEliminarDocumento("borrador", 1, 1), true);
  // Corrigiendo tras el acta de la ronda 1: la versión evaluada (ronda 1) no.
  assert.equal(reglas.puedeEliminarDocumento("observaciones", 1, 1), false);
  // …pero la versión nueva que se prepara (ronda 2) sí.
  assert.equal(reglas.puedeEliminarDocumento("observaciones", 1, 2), true);
  assert.equal(reglas.puedeEliminarDocumento("aprobado_con_observaciones", 1, 2), true);
  assert.equal(reglas.puedeEliminarDocumento("aprobado_con_observaciones", 1, 1), false);
  // En evaluación o dictaminado: nada.
  assert.equal(reglas.puedeEliminarDocumento("en_revision_comite", 2, 2), false);
  assert.equal(reglas.puedeEliminarDocumento("aprobado", 1, 1), false);
  // Documentos antiguos sin ronda cuentan como ronda 1.
  assert.equal(reglas.puedeEliminarDocumento("observaciones", 1, null), false);
});

test("documentos: vigentes vs. historial; los anexos nunca se sustituyen", () => {
  const docs = [
    { id: "c2", tipo_documento_id: "consentimiento", ronda: 2 },
    { id: "a2", tipo_documento_id: "anexo", ronda: 2 },
    { id: "c1", tipo_documento_id: "consentimiento", ronda: 1 },
    { id: "f1", tipo_documento_id: "formato_protocolo", ronda: 1 },
    { id: "a1", tipo_documento_id: "anexo", ronda: 1 },
  ];
  const { vigentes, historial } = reglas.clasificarDocumentosPorRonda(docs);
  assert.deepEqual(vigentes.map((d) => d.id), ["c2", "a2", "f1", "a1"]);
  assert.deepEqual(historial.map((d) => d.id), ["c1"]);
});

test("documentos: 'nuevo en ronda' solo desde la ronda 2", () => {
  assert.equal(reglas.esNuevoEnRonda(1, 1), false);
  assert.equal(reglas.esNuevoEnRonda(2, 2), true);
  assert.equal(reglas.esNuevoEnRonda(1, 2), false);
  assert.equal(reglas.esNuevoEnRonda(null, 2), false);
});

// ---------------------------------------------------------------------------
// Apertura de ronda y avisos
// ---------------------------------------------------------------------------

test("nueva ronda: incrementa y reinicia aviso a Presidencia y recomendación", () => {
  const c = reglas.construirActualizacionNuevaRonda({
    rondaPrevia: 1,
    ahoraIso: "2026-12-10T18:00:00.000Z",
    estadoDestino: "en_evaluacion_ia",
  });
  assert.deepEqual(c, {
    estado: "en_evaluacion_ia",
    submitted_at: "2026-12-10T18:00:00.000Z",
    ronda_actual: 2,
    notificacion_presidente_at: null,
    recomendacion_comite: null,
  });
  // Ronda previa inválida (dato viejo) se trata como 1.
  assert.equal(
    reglas.construirActualizacionNuevaRonda({
      rondaPrevia: 0,
      ahoraIso: "2026-12-10T18:00:00.000Z",
      estadoDestino: "correcciones_menores",
    }).ronda_actual,
    2,
  );
});

test("aviso a Presidencia: una marca anterior al envío vigente es de otra ronda", () => {
  // Marca de la ronda 1; el protocolo se reenvió después → no vigente.
  assert.equal(
    reglas.avisoPresidenciaVigente("2026-11-01T10:00:00Z", "2026-12-01T10:00:00Z"),
    false,
  );
  // Marca posterior al envío vigente → ya se avisó en esta ronda.
  assert.equal(
    reglas.avisoPresidenciaVigente("2026-12-05T10:00:00Z", "2026-12-01T10:00:00Z"),
    true,
  );
  assert.equal(reglas.avisoPresidenciaVigente(null, "2026-12-01T10:00:00Z"), false);
  // Sin fecha de envío no se puede descartar la marca.
  assert.equal(reglas.avisoPresidenciaVigente("2026-12-05T10:00:00Z", null), true);
});

test("emitir dictamen: procede si la ronda en curso cerró y aún no tiene acta", () => {
  const base = { estado: "listo_dictamen", modoBanner: "presidente" };
  // Ronda 1 sin acta.
  assert.equal(
    reglas.debeMostrarBannerEmitir({ ...base, rondaActual: 1, rondaUltimaActa: null }),
    true,
  );
  // Ronda 2 con acta solo de la ronda 1 (antes esto lo ocultaba).
  assert.equal(
    reglas.debeMostrarBannerEmitir({ ...base, rondaActual: 2, rondaUltimaActa: 1 }),
    true,
  );
  // La ronda ya tiene acta.
  assert.equal(
    reglas.debeMostrarBannerEmitir({ ...base, rondaActual: 2, rondaUltimaActa: 2 }),
    false,
  );
  // Quien mira no puede dictaminar, o la votación sigue abierta.
  assert.equal(
    reglas.debeMostrarBannerEmitir({
      estado: "listo_dictamen",
      modoBanner: null,
      rondaActual: 1,
      rondaUltimaActa: null,
    }),
    false,
  );
  assert.equal(
    reglas.debeMostrarBannerEmitir({
      estado: "en_revision_comite",
      modoBanner: "presidente",
      rondaActual: 1,
      rondaUltimaActa: null,
    }),
    false,
  );
});

test("etiquetas y asuntos distinguen protocolo nuevo, re-evaluación y verificación", () => {
  assert.equal(reglas.etiquetaRonda("inicial", 1), null);
  assert.equal(reglas.etiquetaRonda("reevaluacion", 2), "Re-evaluación · ronda 2");
  assert.equal(
    reglas.etiquetaRonda("verificacion_menores", 3),
    "Verificación de observaciones · ronda 3",
  );
  assert.match(
    reglas.asuntoAvisoComite({ clave: "CEICS-2026-011", ronda: 1, tipoRonda: "inicial" }),
    /^Nuevo protocolo sometido/,
  );
  assert.match(
    reglas.asuntoAvisoComite({ clave: "CEICS-2026-011", ronda: 2, tipoRonda: "reevaluacion" }),
    /Re-evaluación \(ronda 2\).*CEICS-2026-011/,
  );
  assert.match(
    reglas.asuntoAvisoComite({
      clave: "CEICS-2026-011",
      ronda: 2,
      tipoRonda: "verificacion_menores",
    }),
    /Verificación de observaciones \(ronda 2\)/,
  );
});

test("texto para la IA: manda el archivo si es posterior a la extracción inicial", () => {
  const f = reglas.elegirFuenteTexto;
  // Flujo inicial: el archivo se subió antes de la extracción → vale el texto guardado.
  assert.equal(
    f({
      hayDocumento: true,
      documentoSubidoAt: "2026-11-01T10:00:00Z",
      hayTextoExtraccion: true,
      extraccionCreadaAt: "2026-11-01T10:00:05Z",
    }),
    "extraccion",
  );
  // Versión corregida (o archivo reemplazado) después de la extracción → el archivo.
  assert.equal(
    f({
      hayDocumento: true,
      documentoSubidoAt: "2026-12-01T10:00:00Z",
      hayTextoExtraccion: true,
      extraccionCreadaAt: "2026-11-01T10:00:05Z",
    }),
    "documento",
  );
  // Protocolo capturado a mano (sin extracción) → el archivo.
  assert.equal(
    f({
      hayDocumento: true,
      documentoSubidoAt: "2026-11-01T10:00:00Z",
      hayTextoExtraccion: false,
      extraccionCreadaAt: null,
    }),
    "documento",
  );
  assert.equal(
    f({ hayDocumento: false, documentoSubidoAt: null, hayTextoExtraccion: true, extraccionCreadaAt: null }),
    "extraccion",
  );
  assert.equal(
    f({ hayDocumento: false, documentoSubidoAt: null, hayTextoExtraccion: false, extraccionCreadaAt: null }),
    "ninguna",
  );
  // Fechas ilegibles: no se puede afirmar que la extracción corresponde → el archivo.
  assert.equal(
    f({ hayDocumento: true, documentoSubidoAt: "x", hayTextoExtraccion: true, extraccionCreadaAt: "y" }),
    "documento",
  );
});

// ---------------------------------------------------------------------------
// Respuestas del investigador y verificación del comité
// ---------------------------------------------------------------------------

const OBS = [
  { numero: 1, texto: "Corregir el consentimiento." },
  { numero: 2, texto: "Anexar carta del sitio." },
];

test("respuestas: el investigador debe responder todas las observaciones", () => {
  assert.deepEqual(
    reglas.validarRespuestasInvestigador(OBS, [
      { numero: 1, respuesta: "Se corrigió la sección 4 del consentimiento." },
    ]),
    { ok: false, faltantes: [2] },
  );
  assert.deepEqual(
    reglas.validarRespuestasInvestigador(OBS, [
      { numero: 1, respuesta: "Se corrigió la sección 4 del consentimiento." },
      { numero: 2, respuesta: "   ok   " },
    ]),
    { ok: false, faltantes: [2] },
  );
  assert.deepEqual(
    reglas.validarRespuestasInvestigador(OBS, [
      { numero: 1, respuesta: "Se corrigió la sección 4 del consentimiento." },
      { numero: 2, respuesta: "Se anexa la carta firmada por la dirección." },
    ]),
    { ok: true },
  );
  assert.deepEqual(reglas.validarRespuestasInvestigador([], []), { ok: true });
});

test("respuestas: el aviso de faltantes nombra las observaciones pendientes", () => {
  assert.match(reglas.mensajeRespuestasFaltantes([2]), /responde la observación 2 del acta/);
  assert.match(
    reglas.mensajeRespuestasFaltantes([2, 3]),
    /responde las observaciones 2 y 3 del acta/,
  );
  assert.match(reglas.mensajeRespuestasFaltantes([1, 2, 5]), /las observaciones 1, 2 y 5/);
});

test("respuestas: la IA recibe cada observación con lo que respondió el investigador", () => {
  const texto = reglas.textoObservacionesConRespuestas(
    [
      { numero: 1, texto: "Detallar el cronograma." },
      { numero: 2, texto: "Anexar la carta del sitio." },
    ],
    [{ numero: 1, respuesta: "  Se agregó en la sección 7.  " }],
  );
  assert.equal(
    texto,
    "1. Detallar el cronograma.\n   Respuesta del investigador: Se agregó en la sección 7.\n" +
      "2. Anexar la carta del sitio.\n   Respuesta del investigador: (sin respuesta)",
  );
});

test("borrador del acta: lo que el comité marcó como no atendido va con su explicación", () => {
  const base = {
    titulo: "Protocolo ficticio",
    clave: "2026-001",
    resolucion: "CONDICIONADO A MODIFICACIONES MAYORES",
    voces: [],
    preDictamen: null,
  };
  const sin = promptBorrador.buildUserMessageResumenObservaciones(base);
  assert.ok(!sin.includes("CONSIDERA NO ATENDIDAS"));
  const con = promptBorrador.buildUserMessageResumenObservaciones({
    ...base,
    pendientes: [
      {
        numero: 2,
        texto: "Anexar la carta del sitio.",
        respuesta: "",
        noAtendidas: 3,
        verificaron: 4,
        comentarios: ["La carta no trae firma."],
      },
    ],
  });
  assert.ok(con.includes("CONSIDERA NO ATENDIDAS"));
  assert.ok(con.includes("Observación 2 · no atendida según 3 de 4 miembros"));
  assert.ok(con.includes("Respuesta del investigador: (sin respuesta)"));
  assert.ok(con.includes("Qué falta: La carta no trae firma."));
});

test("verificación: cada observación se marca una vez y lo no atendido se explica", () => {
  const base = { observaciones: OBS, modalidad: "verificacion_menores" };
  assert.equal(
    reglas.validarVerificacion({
      ...base,
      marcas: [{ numero: 1, atendida: true }],
      voto: "aprobar",
    }).ok,
    false,
  );
  assert.equal(
    reglas.validarVerificacion({
      ...base,
      marcas: [
        { numero: 1, atendida: true },
        { numero: 1, atendida: true },
      ],
      voto: "aprobar",
    }).ok,
    false,
  );
  assert.equal(
    reglas.validarVerificacion({
      ...base,
      marcas: [
        { numero: 1, atendida: true },
        { numero: 9, atendida: true },
      ],
      voto: "aprobar",
    }).ok,
    false,
  );
  assert.equal(
    reglas.validarVerificacion({
      ...base,
      marcas: [
        { numero: 1, atendida: true },
        { numero: 2, atendida: false, comentario: "no" },
      ],
      voto: "aprobar_con_observaciones",
    }).ok,
    false,
  );
});

test("verificación ligera: la conformidad debe ser coherente con las marcas", () => {
  const base = { observaciones: OBS, modalidad: "verificacion_menores" };
  const todas = [
    { numero: 1, atendida: true },
    { numero: 2, atendida: true },
  ];
  const unaFalta = [
    { numero: 1, atendida: true },
    { numero: 2, atendida: false, comentario: "La carta no trae firma de la dirección." },
  ];
  assert.deepEqual(reglas.validarVerificacion({ ...base, marcas: todas, voto: "aprobar" }), {
    ok: true,
  });
  // Conformidad plena con una observación sin atender: no.
  assert.equal(
    reglas.validarVerificacion({ ...base, marcas: unaFalta, voto: "aprobar" }).ok,
    false,
  );
  assert.deepEqual(
    reglas.validarVerificacion({ ...base, marcas: unaFalta, voto: "aprobar_con_observaciones" }),
    { ok: true },
  );
  // "Persisten observaciones" sin señalar cuál ni explicarlo: no.
  assert.equal(
    reglas.validarVerificacion({ ...base, marcas: todas, voto: "aprobar_con_observaciones" }).ok,
    false,
  );
  assert.deepEqual(
    reglas.validarVerificacion({
      ...base,
      marcas: todas,
      voto: "aprobar_con_observaciones",
      comentarioGlobal: "Falta actualizar la versión en el pie de página.",
    }),
    { ok: true },
  );
  // En la verificación ligera no existe "No aprobar".
  assert.equal(
    reglas.validarVerificacion({ ...base, marcas: unaFalta, voto: "no_aprobar" }).ok,
    false,
  );
  // Abstención sin marcas es válida.
  assert.deepEqual(reglas.validarVerificacion({ ...base, marcas: [], voto: "abstener" }), {
    ok: true,
  });
});

test("re-evaluación completa: las marcas documentan; el voto lo sustentan los bloques", () => {
  const r = reglas.validarVerificacion({
    observaciones: OBS,
    modalidad: "reevaluacion",
    marcas: [
      { numero: 1, atendida: true },
      { numero: 2, atendida: false, comentario: "La carta no trae firma de la dirección." },
    ],
    voto: "no_aprobar",
  });
  assert.deepEqual(r, { ok: true });
});

test("verificación: voto sugerido y matriz para Presidencia", () => {
  assert.equal(
    reglas.sugerirVotoVerificacion([
      { numero: 1, atendida: true },
      { numero: 2, atendida: true },
    ]),
    "aprobar",
  );
  assert.equal(
    reglas.sugerirVotoVerificacion([
      { numero: 1, atendida: true },
      { numero: 2, atendida: false },
    ]),
    "aprobar_con_observaciones",
  );
  assert.equal(reglas.sugerirVotoVerificacion([]), "aprobar_con_observaciones");

  const matriz = reglas.resumirVerificacion(OBS, [
    { numero: 1, atendida: true },
    { numero: 1, atendida: true },
    { numero: 2, atendida: true },
    { numero: 2, atendida: false, comentario: "  Falta la firma.  " },
  ]);
  assert.deepEqual(matriz, [
    { numero: 1, texto: OBS[0].texto, atendidas: 2, noAtendidas: 0, comentarios: [] },
    {
      numero: 2,
      texto: OBS[1].texto,
      atendidas: 1,
      noAtendidas: 1,
      comentarios: ["Falta la firma."],
    },
  ]);
});

// ---------------------------------------------------------------------------
// Redacción del acta
// ---------------------------------------------------------------------------

const DATOS_NOTA = {
  resolucionPrevia: "CONDICIONADO A MODIFICACIONES MAYORES",
  oficioPrevio: "CEICS/011/2026",
  fechaPreviaLarga: "3 de noviembre de 2026",
  claveProtocolo: "CEICS-2026-011",
};

test("acta: la nota de re-evaluación corresponde a la resolución", () => {
  const aprobado = nota.textoNotaReevaluacion({ ...DATOS_NOTA, resolucion: "APROBADO" });
  assert.match(aprobado, /consideradas satisfactorias/);

  for (const resolucion of ["CONDICIONADO A MODIFICACIONES MAYORES", "NO APROBADO"]) {
    const t = nota.textoNotaReevaluacion({ ...DATOS_NOTA, resolucion });
    // Un acta que condiciona o no aprueba no puede decir que las correcciones
    // fueron satisfactorias.
    assert.doesNotMatch(t, /consideradas satisfactorias/, resolucion);
    assert.match(t, /versión corregida/, resolucion);
  }
  assert.match(
    nota.textoNotaReevaluacion({ ...DATOS_NOTA, resolucion: "APROBADO CON OBSERVACIONES MENORES" }),
    /subsisten las observaciones menores/,
  );
});

test("acta: la nota siempre cita el oficio previo y conserva la clave", () => {
  for (const resolucion of [
    "APROBADO",
    "APROBADO CON OBSERVACIONES MENORES",
    "CONDICIONADO A MODIFICACIONES MAYORES",
    "NO APROBADO",
    "OTRA COSA",
  ]) {
    const t = nota.textoNotaReevaluacion({ ...DATOS_NOTA, resolucion });
    assert.match(t, /oficio CEICS\/011\/2026 de fecha 3 de noviembre de 2026/, resolucion);
    assert.match(t, /misma clave de protocolo \(CEICS-2026-011\)/, resolucion);
    assert.match(t, /«CONDICIONADO A MODIFICACIONES MAYORES»/, resolucion);
  }
  // Resolución desconocida: no califica las correcciones.
  assert.doesNotMatch(
    nota.textoNotaReevaluacion({ ...DATOS_NOTA, resolucion: "OTRA COSA" }),
    /satisfactorias|suficientes|subsisten/,
  );
});

test("acta: el párrafo de consideración no afirma 'cumple' si no se aprueba", () => {
  const original =
    "Tras la deliberación correspondiente, este Comité considera que el protocolo cumple con los principios bioéticos de autonomía, beneficencia, no maleficencia y justicia, y se apega al marco normativo nacional e internacional vigente en materia de investigación para la salud.";
  // La redacción vigente se conserva íntegra cuando el acta aprueba.
  assert.equal(nota.textoConsideracion("APROBADO"), original);
  assert.equal(nota.textoConsideracion("APROBADO CON OBSERVACIONES MENORES"), original);
  assert.doesNotMatch(
    nota.textoConsideracion("CONDICIONADO A MODIFICACIONES MAYORES"),
    /el protocolo cumple con/,
  );
  assert.match(nota.textoConsideracion("NO APROBADO"), /no acredita el cumplimiento/);
});

test("acta: desde la ronda 2 la fecha de sometimiento es la de la versión corregida", () => {
  assert.equal(nota.etiquetaFechaSometimiento(undefined), "Fecha de sometimiento: ");
  assert.equal(nota.etiquetaFechaSometimiento(1), "Fecha de sometimiento: ");
  assert.equal(
    nota.etiquetaFechaSometimiento(2),
    "Fecha de sometimiento de la versión corregida: ",
  );
});

// ---------------------------------------------------------------------------
// Línea de tiempo por ronda
// ---------------------------------------------------------------------------

test("línea de tiempo: la ronda 2 en análisis previo ya es re-validación", () => {
  // Recién reenviado: aún no existe el pre-dictamen de la ronda 2.
  const t = timeline.derivarTimeline({
    estado: "en_evaluacion_ia",
    submitted_at: "2026-12-01T10:00:00Z",
    versionMaxPreInforme: 1,
    rondaActual: 2,
  });
  assert.equal(t.rondaComite, 2);
  assert.equal(t.etapaActual, 5);
});

test("línea de tiempo: la ronda 1 conserva su recorrido", () => {
  assert.equal(
    timeline.derivarTimeline({
      estado: "en_evaluacion_ia",
      submitted_at: "2026-12-01T10:00:00Z",
      versionMaxPreInforme: 0,
      rondaActual: 1,
    }).etapaActual,
    2,
  );
  assert.equal(
    timeline.derivarTimeline({
      estado: "en_revision_comite",
      submitted_at: "2026-12-01T10:00:00Z",
      versionMaxPreInforme: 1,
    }).etapaActual,
    3,
  );
  assert.equal(
    timeline.derivarTimeline({
      estado: "en_revision_comite",
      submitted_at: "2026-12-01T10:00:00Z",
      versionMaxPreInforme: 2,
      rondaActual: 2,
    }).etapaActual,
    5,
  );
});

test("línea de tiempo: con observaciones menores la etapa en curso es «Correcciones»", () => {
  const t = timeline.derivarTimeline({
    estado: "aprobado_con_observaciones",
    submitted_at: "2026-12-01T10:00:00Z",
    versionMaxPreInforme: 1,
    rondaActual: 1,
  });
  assert.equal(t.etapaActual, 4);
  const estado = (n) => t.etapas.find((e) => e.numero === n).estado;
  assert.equal(estado(3), "completada");
  assert.equal(estado(4), "actual");
  // Falta la verificación del comité y el acta final: nada de eso está hecho.
  assert.equal(estado(5), "pendiente");
  assert.equal(estado(6), "pendiente");
  assert.equal(estado(7), "pendiente");
});

test("línea de tiempo: la verificación de observaciones menores es la etapa 5 y conserva su modalidad", () => {
  const t = timeline.derivarTimeline({
    estado: "en_revision_comite",
    submitted_at: "2026-12-05T10:00:00Z",
    versionMaxPreInforme: 1,
    rondaActual: 2,
    tipoRonda: "verificacion_menores",
  });
  assert.equal(t.etapaActual, 5);
  assert.equal(t.tipoRonda, "verificacion_menores");
  assert.equal(t.etapas.find((e) => e.numero === 4).estado, "completada");
  // Quien no informa la modalidad no rompe nada.
  assert.equal(
    timeline.derivarTimeline({
      estado: "aprobado",
      submitted_at: null,
      versionMaxPreInforme: 1,
    }).tipoRonda,
    null,
  );
});

test("línea de tiempo: un protocolo aprobado sin ciclo de correcciones no muestra las etapas 4 y 5", () => {
  const t = timeline.derivarTimeline({
    estado: "aprobado",
    submitted_at: "2026-12-01T10:00:00Z",
    versionMaxPreInforme: 1,
    rondaActual: 1,
  });
  assert.equal(t.etapaActual, 7);
  assert.equal(t.etapas.find((e) => e.numero === 4).estado, "no_aplica");
  assert.equal(t.etapas.find((e) => e.numero === 5).estado, "no_aplica");
  assert.equal(t.etapas.find((e) => e.numero === 6).estado, "completada");
});

// ---------------------------------------------------------------------------
// "Protocolos en evaluación"
// ---------------------------------------------------------------------------

test("lista: cada protocolo cae en la sección de lo que requiere de quien mira", () => {
  const c = bandeja.clasificarParaBandeja;
  assert.equal(
    c({ estado: "en_revision_comite", conflictoInteres: false, miVoto: "pendiente" }),
    "requiere_voto",
  );
  assert.equal(
    c({ estado: "en_revision_comite", conflictoInteres: false, miVoto: "voto" }),
    "ya_votaste",
  );
  assert.equal(
    c({ estado: "en_evaluacion_ia", conflictoInteres: false, miVoto: "pendiente" }),
    "analisis_previo",
  );
  assert.equal(
    c({ estado: "listo_dictamen", conflictoInteres: false, miVoto: "voto" }),
    "espera_dictamen",
  );
  assert.equal(
    c({ estado: "correcciones_menores", conflictoInteres: false, miVoto: "voto" }),
    "espera_dictamen",
  );
  assert.equal(
    c({ estado: "observaciones", conflictoInteres: false, miVoto: "voto" }),
    "espera_investigador",
  );
  assert.equal(
    c({ estado: "aprobado_con_observaciones", conflictoInteres: false, miVoto: "voto" }),
    "espera_investigador",
  );
  // El conflicto de interés manda sobre cualquier estado.
  assert.equal(
    c({ estado: "en_revision_comite", conflictoInteres: true, miVoto: "conflicto" }),
    "conflicto",
  );
});

test("lista: incluye los protocolos que esperan correcciones (siguen activos)", () => {
  for (const estado of [
    "en_evaluacion_ia",
    "en_revision_comite",
    "listo_dictamen",
    "observaciones",
    "aprobado_con_observaciones",
    "correcciones_menores",
  ]) {
    assert.ok(bandeja.ESTADOS_EN_EVALUACION.includes(estado), estado);
  }
  for (const estado of ["borrador", "aprobado", "rechazado", "retirado"]) {
    assert.ok(!bandeja.ESTADOS_EN_EVALUACION.includes(estado), estado);
  }
  // Todas las secciones tienen título, y el orden las cubre todas una vez.
  assert.equal(new Set(bandeja.ORDEN_SECCIONES).size, 6);
  for (const s of bandeja.ORDEN_SECCIONES) {
    assert.ok(bandeja.textosSeccion(s, false).titulo.length > 0);
    assert.ok(bandeja.textosSeccion(s, true).titulo.length > 0);
  }
  assert.equal(bandeja.textosSeccion("espera_dictamen", true).titulo, "Listos para tu dictamen");
});

// ---------------------------------------------------------------------------
// Lectura del documento que evalúa la IA
// ---------------------------------------------------------------------------

test("lectura de PDF: un archivo pequeño se lee completo, una y otra vez", async () => {
  // Los PDF de pocas páginas caben en la reserva compartida de memoria de Node;
  // el lector los devolvía vacíos o con error de estructura (ver `leerPdf`).
  const { PDFDocument, StandardFonts } = require("pdf-lib");
  const { extraerTextoDeBuffer } = cargar("src/lib/protocolos/extraccion.ts");

  async function pdfDePrueba(renglones, marca) {
    const pdf = await PDFDocument.create();
    const fuente = await pdf.embedFont(StandardFonts.Helvetica);
    let pagina = null;
    for (let i = 0; i < renglones; i++) {
      if (i % 40 === 0) pagina = pdf.addPage([612, 792]);
      pagina.drawText(`Renglon ${i + 1} del documento ficticio ${marca}`, {
        x: 56,
        y: 740 - (i % 40) * 17,
        size: 11,
        font: fuente,
      });
    }
    return Buffer.from(await pdf.save());
  }

  for (const renglones of [1, 30, 200]) {
    const marca = `MARCA-${renglones}`;
    const buffer = await pdfDePrueba(renglones, marca);
    for (let vuelta = 1; vuelta <= 3; vuelta++) {
      const r = await extraerTextoDeBuffer(buffer, "application/pdf");
      assert.equal(
        r.requiereOcr,
        undefined,
        `PDF de ${renglones} renglón(es), lectura ${vuelta}: se tomó por escaneado`,
      );
      assert.equal(
        r.texto.split(marca).length - 1,
        renglones,
        `PDF de ${renglones} renglón(es), lectura ${vuelta}: texto incompleto`,
      );
    }
  }
});
