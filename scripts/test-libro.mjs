/**
 * Pruebas del módulo de revisión por pares del libro: direcciones, reglas,
 * limpieza de la firma y acta en PDF. Todo es FICTICIO y en memoria: no hay
 * red, base de datos ni credenciales.
 *
 *   node --test scripts/test-libro.mjs
 */
import assert from "node:assert/strict";
import { evaluacionFicticia, plantillaFicticia } from "./libro-editorial-prueba.mjs";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { test } from "node:test";
import zlib from "node:zlib";
import { codificarPng, fotoDeFirmaFicticia } from "./libro-imagenes-prueba.mjs";

const require = createRequire(import.meta.url);
const ts = require("typescript");
const root = path.resolve(import.meta.dirname, "..");
// El generador busca el escudo en `public/` a partir de la carpeta de trabajo.
process.chdir(root);

const cargados = new Map();
/** Paquetes sin red ni credenciales que estos módulos sí usan. */
const PAQUETES_LOCALES = new Set([
  "zod",
  "pdf-lib",
  "qrcode",
  "node:fs",
  "node:path",
  "node:crypto",
  "node:zlib",
]);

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

const rutas = cargar("src/lib/libro/rutas.ts");
const cc = cargar("src/lib/libro/editorial.ts");
const reglas = cargar("src/lib/libro/reglas.ts");
const { esCorreoLibro, esCentroAdicional } = cargar("src/lib/libro/correos.ts");
const { esEmailUdgValido } = cargar("src/lib/auth/dominios-udg.ts");
const { consultarAccesoLibro, rolLibro } = cargar("src/lib/libro/invitacion.ts");
const confianza = cargar("src/lib/libro/confianza.ts");
const constantes = cargar("src/lib/libro/constantes.ts");
const formatos = cargar("src/lib/libro/acta/formatos.ts");
const { limpiarFirma } = cargar("src/lib/libro/firma-imagen.ts");
const { revisarFirmaPng } = cargar("src/lib/libro/firma-png.ts");
const { generarDictamenEditorialPdf }=cargar("src/lib/libro/acta/generar-dictamen-editorial.ts");
const { generarActaRevisionPdf } = cargar("src/lib/libro/acta/generar-acta-revision.ts");
const { construirCorreoAcceso, remitenteLibro } = cargar("src/lib/libro/correo-acceso-texto.ts");

test("el libro conserva el buzón verificado y lleva su propio remitente", () => {
  const previsto = "Revisión por pares · Departamento de Clínicas <pruebas@example.org>";
  assert.equal(remitenteLibro("CEICS <pruebas@example.org>"), previsto);
  assert.equal(remitenteLibro("pruebas@example.org"), previsto);
  assert.equal(remitenteLibro("a@b.mx\r\nOtra: c@d.mx"), remitenteLibro());
});
const { PDFDocument, PDFDict, PDFName, PDFStream } = require("pdf-lib");
const leerPdf = require("pdf-parse/lib/pdf-parse.js");

const R = rutas.RUTA_LIBRO;

// ---------------------------------------------------------------------------
// Direcciones
// ---------------------------------------------------------------------------

test("las direcciones del comité no pasan por las reglas del libro", () => {
  const delComite = [
    "/", "/login", "/signup", "/verifica-correo", "/crear-contrasena", "/recuperar",
    "/dashboard", "/protocolo/nuevo", "/protocolo/abc", "/protocolo/abc/editar",
    "/protocolo/abc/procesando", "/comite/bandeja", "/comite/protocolo/abc",
    "/comite/calendario", "/comite/integrantes", "/presidencia", "/presidencia/actas",
    "/presidencia/comite", "/presidencia/dictamen/abc", "/normatividad", "/requisitos",
    "/transparencia", "/v/0123456789abcdef", "/api/auth/callback", "/api/auth/confirm",
    "/api/actas/abc", "/api/documentos/abc", "/api/cron/recordatorio-reuniones",
    "/api/cron/recordatorio-votos-protocolo", "/api/cron/limpieza-huerfanos",
    "/api/ia/procesar-extraccion", "/api/ia/pre-dictamen", "/api/ia/resumen-observaciones",
    "/libro", "/libros", "/libro_IC", "/libro_IC_DRCBEX", "/libro_ic_drcbe2/x",
    "/x/libro_IC_DRCBE", "/LIBRO", "/_next/data/x.json", "/favicon.ico",
  ];
  for (const p of delComite) {
    assert.equal(rutas.resolverRutaLibro(p), null, p);
  }
});

test("la dirección del libro se reconoce en cualquier combinación de mayúsculas", () => {
  assert.deepEqual(rutas.resolverRutaLibro(R), { canonica: R, publica: false });
  assert.deepEqual(rutas.resolverRutaLibro("/libro_ic_drcbe"), { canonica: R, publica: false });
  assert.deepEqual(rutas.resolverRutaLibro("/LIBRO_IC_DRCBE/coordinacion"), {
    canonica: `${R}/coordinacion`,
    publica: false,
  });
  assert.deepEqual(rutas.resolverRutaLibro("/Libro_Ic_Drcbe/ingresar"), {
    canonica: `${R}/ingresar`,
    publica: true,
  });
});

test("solo ingresar, confirmar y la verificación de actas son públicas", () => {
  for (const p of ["/ingresar", "/confirmar", "/v/0123456789abcdef"]) {
    assert.equal(rutas.resolverRutaLibro(R + p).publica, true, p);
  }
  for (const p of [
    "", "/", "/mis-datos", "/capitulo/x", "/coordinacion", "/coordinacion/cargar",
    "/archivo/capitulo/x", "/archivo/acta/x", "/ingresarx", "/vx", "/confirmar-otra",
  ]) {
    assert.equal(rutas.resolverRutaLibro(R + p).publica, false, p);
  }
});

test("después de entrar solo se envía a direcciones internas y privadas del libro", () => {
  const ok = [R, `${R}/mis-datos`, `${R}/capitulo/abc`, `${R}/coordinacion?filtro=x`];
  for (const v of ok) assert.equal(rutas.destinoSeguroLibro(v), v, v);
  const sustituidos = [
    undefined, null, 5, "", "/dashboard", "/presidencia", "//otro.sitio", "https://otro.sitio",
    `${R}x`, `${R}//otro.sitio`, `${R}/\\otro`, `${R}/ingresar`, `${R}/confirmar?token_hash=x`,
    `${R}/a b`, "/libro_ic_drcbe/mis-datos",
    // «..» sacaría de la sección al resolverse (también escrito con %).
    `${R}/../dashboard`, `${R}/capitulo/../../presidencia`, `${R}/%2e%2e/dashboard`,
    `${R}/..%2fdashboard`, `${R}/capitulo/x?volver=../..`,
  ];
  for (const v of sustituidos) assert.equal(rutas.destinoSeguroLibro(v), R, String(v));
});

// ---------------------------------------------------------------------------
// Confianza en la sesión (qué sesiones valen en la sección)
// ---------------------------------------------------------------------------
const credencial = (carga) =>
  `cabecera.${Buffer.from(JSON.stringify(carga)).toString("base64url")}.firma`;

test("de la credencial se lee de quién es y qué sesión es; una ilegible no da nada", () => {
  assert.deepEqual(
    confianza.leerCredencial(
      credencial({ sub: "cuenta-1", session_id: "ses-1", amr: [{ method: "password", timestamp: 1700 }] }),
    ),
    { cuentaId: "cuenta-1", sesionId: "ses-1" },
  );
  // Formas incompletas del dato: se lee lo que haya, sin inventar.
  assert.deepEqual(confianza.leerCredencial(credencial({ sub: "c" })), { cuentaId: "c", sesionId: null });
  assert.deepEqual(confianza.leerCredencial(credencial({ sub: "c", session_id: 7 })), { cuentaId: "c", sesionId: null });
  assert.deepEqual(confianza.leerCredencial(credencial({ sub: "c", session_id: "" })), { cuentaId: "c", sesionId: null });
  // Sin cuenta legible no hay credencial.
  for (const mala of [undefined, null, "", "sin-puntos", "a.b", "a.%%%.c", credencial({ session_id: "s" }), credencial({ sub: "" }), credencial(null), credencial([]), 5]) {
    assert.equal(confianza.leerCredencial(mala), null, String(mala));
  }
});

test("el sello del enlace solo lo calcula quien tiene la llave del servidor, y ata el enlace a una cuenta y un correo", () => {
  const anterior = process.env.SUPABASE_SERVICE_ROLE_KEY;
  try {
    process.env.SUPABASE_SERVICE_ROLE_KEY = "llave-ficticia-de-prueba";
    const m = cargar("src/lib/libro/sello.ts");
    const token = "0123456789abcdef0123456789abcdef0123456789abcdef01234567";
    const CUENTA = "11111111-1111-4111-8111-111111111111";
    const UNO = "uno@academicos.udg.mx";
    const sello = m.selloDeEnlace(token, CUENTA, UNO);
    assert.match(sello, /^[A-Za-z0-9_-]{43}\.[A-Za-z0-9_-]{43}$/);
    const [delEnlace, deLaCuenta] = sello.split(".");
    assert.notEqual(delEnlace, deLaCuenta);

    // Antes de canjear: el enlace es de la sección.
    assert.equal(m.selloPropio(token, sello), true);
    assert.equal(m.selloPropio(token.replace("0", "1"), sello), false);
    const alterar = (t) => t.slice(0, -1) + (t.endsWith("A") ? "B" : "A");
    for (const malo of ["", ".", delEnlace, `${delEnlace}.`, `.${deLaCuenta}`, `${alterar(delEnlace)}.${deLaCuenta}`, `${delEnlace.slice(0, -1)}.${deLaCuenta}`, `${sello}.x`]) {
      assert.equal(m.selloPropio(token, malo), false, malo);
    }

    // Después de canjear: la sesión es de esa cuenta y con ese correo.
    assert.equal(m.selloDeLaCuenta(token, CUENTA, UNO, sello), true);
    assert.equal(m.selloDeLaCuenta(token, CUENTA, " Uno@Academicos.UDG.mx ", sello), true);
    // Otra cuenta, o la misma cuenta con otro correo: no.
    assert.equal(m.selloDeLaCuenta(token, "22222222-2222-4222-8222-222222222222", UNO, sello), false);
    assert.equal(m.selloDeLaCuenta(token, CUENTA, "otra@academicos.udg.mx", sello), false);
    assert.equal(m.selloDeLaCuenta(token.replace("0", "1"), CUENTA, UNO, sello), false);
    for (const malo of ["", delEnlace, `${delEnlace}.${alterar(deLaCuenta)}`, `${delEnlace}.${delEnlace}`, `${deLaCuenta}.${delEnlace}`]) {
      assert.equal(m.selloDeLaCuenta(token, CUENTA, UNO, malo), false, malo);
    }
    // La parte del enlace sola no dice nada de la cuenta: quien altere la otra
    // mitad pasa la primera comprobación, pero no la segunda.
    assert.equal(m.selloPropio(token, `${delEnlace}.${alterar(deLaCuenta)}`), true);

    // Con otra llave el sello es otro: no se puede calcular desde fuera.
    process.env.SUPABASE_SERVICE_ROLE_KEY = "otra-llave";
    assert.notEqual(m.selloDeEnlace(token, CUENTA, UNO), sello);
    assert.equal(m.selloPropio(token, sello), false);
    assert.equal(m.selloDeLaCuenta(token, CUENTA, UNO, sello), false);
  } finally {
    if (anterior === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = anterior;
  }
});

test("lo anotado en la cuenta se interpreta con cuidado: sin correo no vale nada", () => {
  assert.deepEqual(
    confianza.leerMarca({ correo: " Uno@Academicos.udg.mx ", sesiones: ["a", 5, "", "b"], clave: 1_765_000_000 }),
    { correo: "uno@academicos.udg.mx", sesiones: ["a", "b"] },
  );
  assert.deepEqual(confianza.leerMarca({ correo: "uno@academicos.udg.mx" }), {
    correo: "uno@academicos.udg.mx",
    sesiones: [],
  });
  assert.deepEqual(confianza.leerMarca({ correo: "uno@academicos.udg.mx", sesiones: "a" }).sesiones, []);
  for (const mala of [undefined, null, 5, "texto", [], {}, { sesiones: ["a"] }, { correo: "" }, { correo: 7 }]) {
    assert.equal(confianza.leerMarca(mala), null, JSON.stringify(mala));
  }
});

test("solo entra la sesión que la sección abrió con su enlace; ninguna otra, tampoco con contraseña", () => {
  const UNO = "uno@academicos.udg.mx";
  const sesion = (sesionId) => ({ cuentaId: "cuenta-1", sesionId });
  const marca = { correo: UNO, sesiones: ["ses-1", "ses-3"] };
  const entra = confianza.sesionDeConfianza;

  // La sesión anotada entra; mayúsculas en el correo no cambian nada.
  assert.equal(entra(sesion("ses-1"), marca, UNO), true);
  assert.equal(entra(sesion("ses-3"), marca, " Uno@Academicos.UDG.mx"), true);
  // Cualquier otra sesión de la misma cuenta (abierta con contraseña, con un
  // enlace de otro trámite, adivinando un código…) no está anotada: no entra.
  assert.equal(entra(sesion("ses-2"), marca, UNO), false);
  assert.equal(entra(sesion(null), marca, UNO), false);
  // Sin nada anotado no entra nadie.
  assert.equal(entra(sesion("ses-1"), null, UNO), false);
  assert.equal(entra(sesion("ses-1"), { correo: UNO, sesiones: [] }, UNO), false);
  assert.equal(entra(null, marca, UNO), false);
  // Una anotación antigua que dijera «contraseña confirmada» no abre nada:
  // ese dato ya no se lee.
  const antigua = confianza.leerMarca({ correo: UNO, sesiones: [], clave: 1_765_000_000 });
  assert.equal(entra(sesion("ses-9"), antigua, UNO), false);
  // Y el módulo ya no ofrece ninguna regla de contraseña.
  assert.equal("claveConfirmadaEn" in confianza, false);
  assert.equal("marcaConClave" in confianza, false);
});

test("si la cuenta cambia de correo, lo anotado deja de valer y se empieza de cero", () => {
  const UNO = "uno@academicos.udg.mx";
  const OTRA = "otra@academicos.udg.mx";
  const previa = { correo: UNO, sesiones: ["ses-1"] };
  const sesion = (sesionId) => ({ cuentaId: "cuenta-1", sesionId });
  // La misma cuenta, ahora con otro correo: su sesión anotada ya no entra.
  assert.equal(confianza.sesionDeConfianza(sesion("ses-1"), previa, OTRA), false);
  // Al entrar la dueña del correo nuevo con su enlace se anota desde cero.
  const nueva = confianza.marcaConSesion(previa, OTRA, "ses-2");
  assert.deepEqual(nueva, { correo: OTRA, sesiones: ["ses-2"] });
  assert.equal(confianza.sesionDeConfianza(sesion("ses-1"), nueva, OTRA), false);
  assert.equal(confianza.sesionDeConfianza(sesion("ses-2"), nueva, OTRA), true);
});

test("al anotar se conserva lo vigente, sin repetir sesiones y recordando solo las más recientes", () => {
  const UNO = "uno@academicos.udg.mx";
  assert.deepEqual(confianza.marcaConSesion(null, " Uno@Academicos.udg.mx", "a"), { correo: UNO, sesiones: ["a"] });
  assert.deepEqual(confianza.marcaConSesion({ correo: UNO, sesiones: ["a"] }, UNO, "b"), { correo: UNO, sesiones: ["a", "b"] });
  assert.deepEqual(confianza.marcaConSesion({ correo: UNO, sesiones: ["a", "b"] }, UNO, "a").sesiones, ["b", "a"]);
  let marca = null;
  for (let i = 1; i <= confianza.SESIONES_DE_ENLACE_MAX + 3; i++) marca = confianza.marcaConSesion(marca, UNO, `s${i}`);
  assert.equal(marca.sesiones.length, confianza.SESIONES_DE_ENLACE_MAX);
  assert.equal(marca.sesiones.at(-1), `s${confianza.SESIONES_DE_ENLACE_MAX + 3}`);
  assert.equal(marca.sesiones.includes("s1"), false);
});

// ---------------------------------------------------------------------------
// Reglas de la revisión
// ---------------------------------------------------------------------------

const borrador = (cambios = {}) => ({
  editorial: evaluacionFicticia(),
  dictamen: "aprobado_obs_menores",
  observaciones: [{ ubicacion: "Página 3", texto: "Precisar la dosis pediátrica." }],
  comentario_general: "",
  declaracion: true,
  ...cambios,
});
const emitir = (b, requiereDeclaracion = true) =>
  reglas.validarParaEmitir(b, { requiereDeclaracion });

test("editorial: las 16 respuestas se requieren sin convertir un no en un dato faltante", () => {
  assert.equal(cc.faltaCC(evaluacionFicticia()), null);
  assert.equal(cc.PREGUNTAS_CC.length,8);
  assert.equal(cc.ABIERTAS_CC.length,8);
  for(const [clave,preguntas] of [["textos",cc.ABIERTAS_CC],["criterios",cc.PREGUNTAS_CC]]) {
    for (const [id] of preguntas){
      const editorial=evaluacionFicticia();
      editorial[clave][id]=clave==="criterios"?"false":"  ";
      assert.equal(cc.faltaCC(cc.normalizarCC(editorial)).campo,id);
      assert.equal(emitir(borrador({editorial})).ok,false);
    }
  }
  assert.equal(emitir(borrador({editorial:undefined})).ok,false);
  assert.equal(emitir(borrador({editorial:{...evaluacionFicticia(),area:"  "}})).ok,false);
});
test("editorial: escala entera de 5 a 10 y traducción de las cuatro decisiones", () => {
  for(const valor of [null,"8",4,9.5,11,NaN]) assert.equal(cc.normalizarCC({valor}).valor,null);
  for(const valor of [5,6,7,8,9,10]) assert.equal(cc.normalizarCC({valor}).valor,valor);
  assert.equal(emitir(borrador({dictamen:"no_publicable",observaciones:[]})).ok,true);
  assert.equal(cc.DECISION_CC.no_publicable,"No publicable");
  assert.equal(cc.DECISION_CC.aprobado,"Publicable");
  for(const k of ["aprobado_obs_menores","aprobado_obs_mayores"])
    assert.equal(cc.DECISION_CC[k],"Publicable con modificaciones");
});

test("un dictamen con observaciones exige al menos una observación escrita", () => {
  assert.deepEqual(emitir(borrador()), { ok: true });
  assert.equal(emitir(borrador({ observaciones: [] })).ok, false);
  // Las filas que el revisor dejó vacías no cuentan.
  assert.equal(emitir(borrador({ observaciones: [{ ubicacion: "", texto: "   " }] })).ok, false);
  assert.equal(
    emitir(borrador({ dictamen: "aprobado_obs_mayores", observaciones: [] })).ok,
    false,
  );
});

test("«aprobado tal como está» no admite observaciones", () => {
  assert.deepEqual(emitir(borrador({ dictamen: "aprobado", observaciones: [] })), { ok: true });
  const r = emitir(borrador({ dictamen: "aprobado" }));
  assert.equal(r.ok, false);
  assert.match(r.error, /no lleva observaciones/);
});

test("sin dictamen, con una observación muy breve o sin declaración no se emite", () => {
  assert.match(emitir(borrador({ dictamen: null })).error, /dictamen/);
  assert.match(
    emitir(borrador({ observaciones: [{ ubicacion: "", texto: "corto" }] })).error,
    /observación 1 es demasiado breve/,
  );
  assert.match(emitir(borrador({ declaracion: false })).error, /declaración/);
  // Si la coordinación no configuró declaración, no se exige.
  assert.deepEqual(emitir(borrador({ declaracion: false }), false), { ok: true });
});

test("un borrador mal formado se normaliza sin lanzar", () => {
  assert.deepEqual(reglas.normalizarBorrador(null), reglas.BORRADOR_VACIO);
  assert.deepEqual(reglas.normalizarBorrador("x"), reglas.BORRADOR_VACIO);
  const n = reglas.normalizarBorrador({
    dictamen: "inventado",
    observaciones: [{ texto: 5 }, "x", { ubicacion: "a".repeat(500), texto: "b".repeat(9000) }],
    comentario_general: 7,
    declaracion: "sí",
    extra: 1,
  });
  assert.equal(n.dictamen, null);
  assert.equal(n.observaciones.length, 3);
  assert.deepEqual(n.observaciones[0], { ubicacion: "", texto: "" });
  assert.equal(n.observaciones[2].ubicacion.length, constantes.UBICACION_MAX);
  assert.equal(n.observaciones[2].texto.length, constantes.OBSERVACION_MAX);
  assert.equal(n.comentario_general, "");
  assert.equal(n.declaracion, false);
  assert.equal("extra" in n, false);
  const muchas = reglas.normalizarBorrador({
    observaciones: Array.from({ length: 200 }, () => ({ ubicacion: "", texto: "x" })),
  });
  assert.equal(muchas.observaciones.length, constantes.OBSERVACIONES_MAX);
});

test("el número y el título del capítulo salen del nombre del archivo", () => {
  const casos = [
    ["Cap 04 - Neumonías adquiridas en la comunidad.pdf", 4, "Neumonías adquiridas en la comunidad"],
    ["Capítulo 12_Sepsis y choque séptico.pdf", 12, "Sepsis y choque séptico"],
    ["capitulo 7. Dengue.PDF", 7, "Dengue"],
    ["07 Dengue.pdf", 7, "Dengue"],
    ["Cap 00 - Cómo está hecho este libro.pdf.pdf", 0, "Cómo está hecho este libro"],
    ["Cap50.pdf", 50, ""],
    ["Cap. 3 — VIH.pdf", 3, "VIH"],
  ];
  for (const [nombre, numero, titulo] of casos) {
    assert.deepEqual(reglas.parsearNumeroCapitulo(nombre), { numero, titulo }, nombre);
  }
  assert.equal(reglas.parsearNumeroCapitulo("Guía para autores.pdf"), null);
  assert.equal(reglas.parsearNumeroCapitulo("Cap 1234 - Demasiados dígitos.pdf"), null);
});

test("la lista pegada de asignaciones se entiende y dice qué renglón está mal", () => {
  const esCorreoValido = (c) => c.endsWith("@academicos.udg.mx");
  const numerosExistentes = new Set([1, 2, 3, 4, 5, 6, 7, 20, 21, 22]);
  const { asignaciones, errores } = reglas.parsearAsignaciones(
    [
      "Uno@Academicos.udg.mx: 4, 5, 20-22",
      "",
      "dos@academicos.udg.mx 1 2",
      "uno@academicos.udg.mx; 5, 6",
      "tres@gmail.com: 1",
      "cuatro@academicos.udg.mx: 99",
      "sin correo: 1",
      "cinco@academicos.udg.mx: 7-3",
      "seis@academicos.udg.mx: uno",
    ].join("\n"),
    { esCorreoValido, numerosExistentes },
  );
  assert.deepEqual(asignaciones, [
    { correo: "uno@academicos.udg.mx", capitulos: [4, 5, 6, 20, 21, 22] },
    { correo: "dos@academicos.udg.mx", capitulos: [1, 2] },
  ]);
  assert.deepEqual(
    errores.map((e) => e.linea),
    [5, 6, 7, 8, 9],
  );
  assert.match(errores[0].motivo, /institucional/);
  assert.match(errores[1].motivo, /99/);
});

test("centros de la UDG: se amplía solo el libro y se conserva la normalización", () => {
  for (const centro of ["cualtos", "cucs", "cucei", "cuci", "cuc", "cucosta", "cugdl", "cunorte"]) {
    const correo = "revisor@" + centro + ".udg.mx";
    assert.equal(esCorreoLibro(" " + correo.toUpperCase() + " "), true);
    assert.equal(esCentroAdicional(correo), true);
    assert.equal(esEmailUdgValido(correo), false);
  }
  for (const dominio of ["alumnos", "cutlajomulco", "academicos"]) {
    const correo = "revisor@" + dominio + ".udg.mx";
    assert.equal(esCorreoLibro(correo), true);
    assert.equal(esCentroAdicional(correo), false);
    assert.equal(esEmailUdgValido(correo), true);
  }
});

test("solo dominios completos y autorizados, sin alias ni correos mal formados", () => {
  for (const correo of [
    "ana@cualtos.udg", "ana@udg.mx", "ana@cualtos.udg.mx.ejemplo.org",
    "ana@cualtos-udg.mx", "ana@otro.udg.mx", "ana@cuinventado.udg.mx",
    "ana+otra@cualtos.udg.mx", "ana@@cualtos.udg.mx", "ana b@cualtos.udg.mx",
    "ana@sub.cualtos.udg.mx", "ana@cualtos.udg.mx.", "@cualtos.udg.mx",
  ]) assert.equal(esCorreoLibro(correo), false, correo);
});

test("la lista admite centros y detecta en qué renglón falta el dominio completo", () => {
  const r = reglas.parsearAsignaciones(
    " Uno@CUAltos.UDG.mx: 1-2\nuno@cualtos.udg.mx: 2, 3\ndos@cualtos.udg: 4\ntres@cucs.udg.mx: 4",
    { esCorreoValido: esCorreoLibro, numerosExistentes: new Set([1,2,3,4]) },
  );
  assert.deepEqual(r.errores.map((e) => e.linea), [3]);
  assert.deepEqual(r.asignaciones, [
    { correo: "uno@cualtos.udg.mx", capitulos: [1,2,3] },
    { correo: "tres@cucs.udg.mx", capitulos: [4] },
  ]);
});

test("el perfil por sí solo no da acceso en ningún centro de la UDG", async () => {
  const correo = "revisor@cualtos.udg.mx";
  const filas = { libro_perfiles: [{email: correo}], libro_equipo: [],
    libro_asignaciones: [{ revisor_email: correo, activa: false }] };
  const admin = { from(tabla) {
    let datos = filas[tabla];
    return {
      select() { return this; },
      eq(c, v) { datos = datos.filter((fila) => fila[c] === v); return this; },
      maybeSingle() { return { data: datos[0] ?? null }; },
      limit(n) { return { data: datos.slice(0, n) }; },
    };
  }};
  for (const dominio of ["academicos", "alumnos", "cutlajomulco", "cualtos"]) {
    const email = `revisor@${dominio}.udg.mx`;
    filas.libro_perfiles[0].email = email;
    filas.libro_asignaciones[0].revisor_email = email;
    assert.equal(await consultarAccesoLibro(admin, email), null);
    filas.libro_asignaciones[0].activa = true;
    assert.equal(await consultarAccesoLibro(admin, email), "revisor");
    assert.equal(await consultarAccesoLibro(admin, "otro@cualtos.udg.mx"), null);
    filas.libro_asignaciones[0].activa = false;
    filas.libro_equipo.push({ email });
    assert.equal(await consultarAccesoLibro(admin, email), "coordinacion");
    filas.libro_equipo.pop();
  }
});

test("coordinación externa requiere alta expresa y no amplía el padrón de revisores o CEICS", () => {
  for (const dominio of ["arizona.edu", "hcg.gob.mx"]) {
    const email = "prueba.ficticia@" + dominio;
    assert.equal(esEmailUdgValido(email), false);
    assert.equal(esCorreoLibro(email), false);
    assert.equal(rolLibro(email, false, false), null);
    assert.equal(rolLibro(email, false, true), null);
    assert.equal(rolLibro(email, true, false), "coordinacion");
    for (const ajeno of [email + ".example.org", "prueba@sub." + dominio,
      "prueba+alias@" + dominio, "prueba@example.org"]) {
      assert.equal(rolLibro(ajeno, true, true), null);
    }
  }
});

test("el estado de cada revisor en el tablero", () => {
  const e = reglas.estadoAsignacion;
  assert.equal(e({ registrado: false, revision: null }), "sin_registro");
  assert.equal(e({ registrado: true, revision: null }), "pendiente");
  assert.equal(e({ registrado: true, revision: { estado: "borrador", tieneContenido: false } }), "pendiente");
  assert.equal(e({ registrado: true, revision: { estado: "borrador", tieneContenido: true } }), "borrador");
  assert.equal(e({ registrado: true, revision: { estado: "emitida", tieneContenido: true } }), "emitida");
  assert.equal(reglas.borradorTieneContenido(reglas.BORRADOR_VACIO), false);
  assert.equal(reglas.borradorTieneContenido(borrador()), true);
});

test("nombres, correos y proporciones", () => {
  assert.equal(reglas.normalizarCorreo("  Persona@Academicos.UDG.mx "), "persona@academicos.udg.mx");
  // Un solo «@» y sin «+etiqueta» (las variantes llegan al mismo buzón).
  assert.equal(reglas.correoSinAlias("persona@academicos.udg.mx"), true);
  assert.equal(reglas.correoSinAlias("persona.apellido-2@alumnos.udg.mx"), true);
  for (const malo of [
    "persona+1@academicos.udg.mx", "persona@academicos.udg.mx@otro.sitio", "@academicos.udg.mx",
    "persona@", "sin-arroba",
  ]) {
    assert.equal(reglas.correoSinAlias(malo), false, malo);
  }
  assert.equal(reglas.componerNombre(" Ana  María ", "Pérez", null), "Ana María Pérez");
  assert.equal(reglas.componerNombre("Ana", "Pérez", " López "), "Ana Pérez López");
  assert.equal(reglas.nombreConGrado("Dra.", "Ana Pérez"), "Dra. Ana Pérez");
  assert.equal(reglas.nombreConGrado(null, "Ana Pérez"), "Ana Pérez");
  assert.deepEqual(reglas.ajustarEnCaja(600, 200, 150, 100), { ancho: 150, alto: 50 });
  assert.deepEqual(reglas.ajustarEnCaja(100, 400, 150, 100), { ancho: 25, alto: 100 });
  assert.deepEqual(reglas.ajustarEnCaja(0, 10, 150, 100), { ancho: 0, alto: 0 });
});

// ---------------------------------------------------------------------------
// Folio, huella y rutas de almacenamiento
// ---------------------------------------------------------------------------

test("folio, huella de verificación y rutas de archivos", () => {
  assert.equal(formatos.folioActaLibro("RP-IC", 2026, 7), "RP-IC/2026/007");
  assert.equal(formatos.folioActaLibro("RP-IC", 2027, 123), "RP-IC/2027/123");
  const base = {
    folio: "RP-IC/2026/007",
    capitulo_numero: 4,
    codigo_udg: "0000000",
    fecha_emision_iso: "2026-12-11",
    dictamen: "aprobado_obs_menores",
    observaciones: [{ ubicacion: "p. 3", texto: "Precisar la dosis." }],
    comentario_general: "",
  };
  const h = formatos.hashFolioLibro(base);
  assert.match(h, /^[0-9a-f]{16}$/);
  assert.equal(formatos.hashFolioLibro({ ...base }), h);
  assert.notEqual(formatos.hashFolioLibro({ ...base, dictamen: "aprobado_obs_mayores" }), h);
  assert.notEqual(
    formatos.hashFolioLibro({ ...base, observaciones: [{ ubicacion: "p. 3", texto: "Otra." }] }),
    h,
  );
  assert.notEqual(formatos.hashFolioLibro({ ...base, folio: "RP-IC/2026/008" }), h);

  const cap = "11111111-2222-3333-4444-555555555555";
  const otro = "99999999-2222-3333-4444-555555555555";
  const ruta = formatos.pathCapitulo(cap, 2, "abc123xyz");
  assert.equal(ruta, `capitulos/${cap}/v2-abc123xyz.pdf`);
  assert.equal(formatos.esPathDeCapitulo(ruta, cap, 2), true);
  assert.equal(formatos.esPathDeCapitulo(ruta, otro, 2), false);
  assert.equal(formatos.esPathDeCapitulo(ruta, cap, 3), false);
  assert.equal(formatos.esPathDeCapitulo(`capitulos/${cap}/../firmas/x.pdf`, cap, 2), false);
  assert.equal(formatos.esPathDeCapitulo(`actas/${cap}/v2-abc123xyz.pdf`, cap, 2), false);
  // La ruta del acta lleva parte de la huella: otro contenido, otro archivo.
  assert.equal(
    formatos.pathActaLibro(cap, "RP-IC/2026/007", "0123456789abcdef"),
    `actas/${cap}/rp-ic-2026-007-0123456789ab.pdf`,
  );
  assert.notEqual(
    formatos.pathActaLibro(cap, "RP-IC/2026/007", "0123456789abcdef"),
    formatos.pathActaLibro(cap, "RP-IC/2026/007", "fedcba9876543210"),
  );
  assert.equal(formatos.pathFirma(cap), `firmas/${cap}.png`);
});

// ---------------------------------------------------------------------------
// Firma
// ---------------------------------------------------------------------------

function firmaLimpia() {
  const limpia = limpiarFirma(fotoDeFirmaFicticia(900, 420));
  assert.ok(limpia, "debe detectarse la firma");
  return limpia;
}
const firmaPngFicticia = () => {
  const f = firmaLimpia();
  return codificarPng(f.datos, f.ancho, f.alto);
};

test("de la foto de una hoja firmada queda solo el trazo, recortado y sin fondo", () => {
  const foto = fotoDeFirmaFicticia(900, 420);
  const limpia = firmaLimpia();
  assert.ok(limpia.ancho < foto.ancho && limpia.alto < foto.alto, "se recorta al trazo");
  let transparentes = 0;
  let opacos = 0;
  for (let i = 3; i < limpia.datos.length; i += 4) {
    if (limpia.datos[i] === 0) transparentes++;
    else if (limpia.datos[i] > 200) opacos++;
  }
  const total = limpia.ancho * limpia.alto;
  // El papel (incluida la zona en sombra) desaparece; el trazo queda opaco.
  assert.ok(transparentes / total > 0.85, `fondo transparente: ${transparentes / total}`);
  assert.ok(opacos / total > 0.01, `trazo opaco: ${opacos / total}`);
  // Las cuatro esquinas del recorte son papel: deben quedar transparentes.
  const alfa = (x, y) => limpia.datos[(y * limpia.ancho + x) * 4 + 3];
  assert.equal(alfa(0, 0), 0);
  assert.equal(alfa(limpia.ancho - 1, 0), 0);
  assert.equal(alfa(0, limpia.alto - 1), 0);
  assert.equal(alfa(limpia.ancho - 1, limpia.alto - 1), 0);
});

test("una hoja en blanco o una foto oscura no se aceptan como firma", () => {
  assert.equal(limpiarFirma(fotoDeFirmaFicticia(600, 300, { sinTrazo: true })), null);
  const negra = { datos: new Uint8ClampedArray(200 * 100 * 4).fill(12), ancho: 200, alto: 100 };
  for (let i = 3; i < negra.datos.length; i += 4) negra.datos[i] = 255;
  assert.equal(limpiarFirma(negra), null);
  assert.equal(limpiarFirma({ datos: new Uint8ClampedArray(16), ancho: 2, alto: 2 }), null);
});

/** Rehace un PNG cambiando el contenido de sus bloques IDAT (con su CRC correcto). */
function conIdat(png, idatNuevo) {
  const partes = [png.subarray(0, 8)];
  let pos = 8;
  let puesto = false;
  while (pos < png.length) {
    const largo = png.readUInt32BE(pos);
    const tipo = png.toString("latin1", pos + 4, pos + 8);
    if (tipo !== "IDAT") {
      partes.push(png.subarray(pos, pos + 12 + largo));
    } else if (!puesto) {
      const cabeza = Buffer.alloc(8);
      cabeza.writeUInt32BE(idatNuevo.length, 0);
      cabeza.write("IDAT", 4, "latin1");
      const crc = Buffer.alloc(4);
      crc.writeUInt32BE(zlib.crc32(Buffer.concat([cabeza.subarray(4), idatNuevo])), 0);
      partes.push(cabeza, idatNuevo, crc);
      puesto = true;
    }
    pos += 12 + largo;
  }
  return Buffer.concat(partes);
}

test("solo se acepta como firma un PNG íntegro; uno dañado se rechaza sin colgarse", () => {
  const png = firmaPngFicticia();
  const r = revisarFirmaPng(png);
  assert.equal(r.ok, true);
  assert.ok(r.ancho > 0 && r.alto > 0);

  const rechazado = (bytes, motivo) => assert.equal(revisarFirmaPng(bytes).ok, false, motivo);
  rechazado(new Uint8Array(0), "vacío");
  rechazado(Buffer.from("%PDF-1.7 no soy una imagen ".repeat(4)), "un PDF");
  rechazado(Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(80)]), "un JPEG");
  rechazado(png.subarray(0, png.length - 30), "PNG truncado");

  // Bloques con la suma de control rota.
  const danado = Buffer.from(png);
  danado.fill(0, 60, danado.length - 20);
  rechazado(danado, "contenido sobrescrito");

  // Estructura y sumas correctas, pero los píxeles no se pueden descomprimir
  // o no miden lo que dice la cabecera (lo que dejaba colgado al generador).
  rechazado(conIdat(png, Buffer.alloc(4000)), "píxeles en ceros");
  rechazado(conIdat(png, zlib.deflateSync(Buffer.alloc(100))), "píxeles de menos");
  rechazado(conIdat(png, zlib.deflateSync(Buffer.alloc(3_000_000))), "píxeles de más");

  // Demasiado grande o demasiado pequeña.
  rechazado(codificarPng(new Uint8ClampedArray(1300 * 60 * 4).fill(255), 1300, 60), "muy ancha");
  rechazado(codificarPng(new Uint8ClampedArray(10 * 10 * 4).fill(255), 10, 10), "diminuta");
  rechazado(Buffer.concat([png, Buffer.alloc(constantes.LIMITE_FIRMA_BYTES)]), "muy pesada");
});

// ---------------------------------------------------------------------------
// Acta en PDF
// ---------------------------------------------------------------------------

/** Acta ficticia mínima; `cambios` sustituye lo que cada prueba necesita. */
function datosActa(cambios = {}) {
  return {
    folio: "RP-IC/2026/001",
    fecha_emision_larga: "11 de diciembre de 2026",
    membrete_linea3: "DEPARTAMENTO DE CLÍNICAS",
    obra_titulo: "Obra ficticia de prueba",
    capitulo: { numero: 4, titulo: "Capítulo ficticio", version: "1 (recibida el 11 de diciembre de 2026)" },
    revisor: {
      nombre: "Dra. Persona Ficticia De Prueba",
      codigo_udg: "0000000",
      adscripcion: "Departamento de Clínicas, División de Salud, Centro Universitario de Tlajomulco",
      cargo_lineas: ["Revisor(a) par", "Departamento de Clínicas · División de Salud"],
    },
    dictamen: constantes.DICTAMEN_ACTA.aprobado_obs_menores,
    observaciones: [{ ubicacion: "Página 3", texto: "Precisar la dosis pediátrica del cuadro 2." }],
    comentario_general: "Capítulo pertinente y bien estructurado.",
    declaracion: "Quien suscribe declara que no es autor(a) ni coautor(a) del capítulo revisado.",
    lema_anual: "Lema ficticio del año",
    firma_png: firmaPngFicticia(),
    verificacion: { hash: "0123456789abcdef", url: "https://ejemplo.invalid/libro/v/0123456789abcdef" },
    ...cambios,
  };
}

/** Texto sin espacios ni saltos (el lector los coloca a su manera). */
async function textoCompacto(buffer) {
  return (await leerPdf(new Uint8Array(buffer))).text.replace(/\s+/g, "");
}
const sinEspacios = (s) => s.replace(/\s+/g, "");

/** Cada página como PDF independiente. */
async function paginas(buffer) {
  const origen = await PDFDocument.load(buffer);
  const salida = [];
  for (let i = 0; i < origen.getPageCount(); i++) {
    const uno = await PDFDocument.create();
    const [p] = await uno.copyPages(origen, [i]);
    uno.addPage(p);
    salida.push(Buffer.from(await uno.save()));
  }
  return salida;
}

/** Cuántas imágenes dibuja cada página. */
async function imagenesPorPagina(buffer) {
  const doc = await PDFDocument.load(buffer);
  return doc.getPages().map((pagina) => {
    const recursos = pagina.node.Resources();
    const objetos = recursos?.lookupMaybe(PDFName.of("XObject"), PDFDict);
    if (!objetos) return 0;
    let n = 0;
    for (const [, ref] of objetos.entries()) {
      const objeto = doc.context.lookup(ref);
      if (
        objeto instanceof PDFStream &&
        String(objeto.dict.get(PDFName.of("Subtype"))) === "/Image"
      ) {
        n++;
      }
    }
    return n;
  });
}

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

test("el acta lleva el membrete del Departamento de Clínicas y ninguna mención al comité", async () => {
  const pdf = await generarActaRevisionPdf(datosActa());
  const t = await textoCompacto(pdf);
  for (const esperado of [
    "CENTRO UNIVERSITARIO DE TLAJOMULCO",
    "DIVISIÓN DE SALUD",
    "DEPARTAMENTO DE CLÍNICAS",
    "Acta No. RP-IC/2026/001",
    "ACTA DE REVISIÓN POR PARES",
    "Obra ficticia de prueba",
    "4. Capítulo ficticio",
    "CAPÍTULO APROBADO CON OBSERVACIONES MENORES",
    "Ubicación: Página 3",
    "Precisar la dosis pediátrica del cuadro 2.",
    "Capítulo pertinente y bien estructurado.",
    "no es autor(a) ni coautor(a)",
    "A T E N T A M E N T E",
    "Lema ficticio del año",
    "Dra. Persona Ficticia De Prueba",
    "Revisor(a) par",
    "Código UDG: 0000000",
    "Folio digital de verificación: 0123456789abcdef",
  ]) {
    assert.ok(t.includes(sinEspacios(esperado)), `falta «${esperado}»`);
  }
  for (const ajeno of ["CEICS", "COMITÉ", "Comité de Ética", "PROTOCOLO", "Oficio"]) {
    assert.ok(!t.includes(sinEspacios(ajeno)), `no debe decir «${ajeno}»`);
  }
  assert.deepEqual(await tipografias(pdf), ["Times-Bold", "Times-Roman"]);
});

test("la firma es una sola imagen y va en la misma página que el nombre y el folio", async () => {
  const pdf = await generarActaRevisionPdf(datosActa());
  const porPagina = await imagenesPorPagina(pdf);
  // Cada página lleva el escudo; la del cierre, además, la firma y el código QR.
  assert.deepEqual(porPagina, [...Array(porPagina.length - 1).fill(1), 3]);
  const ultima = await textoCompacto((await paginas(pdf)).at(-1));
  for (const esperado of ["A T E N T A M E N T E", "Dra. Persona Ficticia De Prueba", "Folio digital de verificación"]) {
    assert.ok(ultima.includes(sinEspacios(esperado)), `en la página de la firma falta «${esperado}»`);
  }
});

test("muchas observaciones largas se reparten en páginas sin partir el cierre", async () => {
  const observaciones = Array.from({ length: 25 }, (_, i) => ({
    ubicacion: i % 2 ? `Página ${i + 1}` : "",
    texto: `Observación ${i + 1}. ` + "Revisar la redacción y actualizar la referencia. ".repeat(6),
  }));
  const pdf = await generarActaRevisionPdf(datosActa({ observaciones }));
  const hojas = await paginas(pdf);
  assert.ok(hojas.length >= 4, `páginas: ${hojas.length}`);
  const porPagina = await imagenesPorPagina(pdf);
  assert.deepEqual(porPagina, [...Array(hojas.length - 1).fill(1), 3]);
  const todo = await textoCompacto(pdf);
  for (let i = 1; i <= 25; i++) {
    assert.ok(todo.includes(sinEspacios(`Observación ${i}.`)), `falta la observación ${i}`);
  }
  const ultima = await textoCompacto(hojas.at(-1));
  for (const esperado of ["no es autor(a) ni coautor(a)", "A T E N T A M E N T E", "Código UDG: 0000000", "Folio digital"]) {
    assert.ok(ultima.includes(sinEspacios(esperado)), `el cierre quedó partido: falta «${esperado}»`);
  }
  for (const hoja of hojas) {
    assert.ok((await textoCompacto(hoja)).includes(sinEspacios("DEPARTAMENTO DE CLÍNICAS")));
  }
});

test("sin observaciones, sin comentario, sin declaración y sin lema el acta sigue completa", async () => {
  const pdf = await generarActaRevisionPdf(
    datosActa({
      dictamen: constantes.DICTAMEN_ACTA.aprobado,
      observaciones: [],
      comentario_general: "",
      declaracion: "",
      lema_anual: "",
    }),
  );
  const t = await textoCompacto(pdf);
  assert.ok(t.includes(sinEspacios("CAPÍTULO APROBADO SIN OBSERVACIONES")));
  assert.ok(t.includes(sinEspacios("El revisor no formuló observaciones al capítulo.")));
  assert.ok(!t.includes(sinEspacios("COMENTARIO GENERAL")));
  assert.ok(!t.includes(sinEspacios("Lema ficticio")));
  assert.ok((await PDFDocument.load(pdf)).getPageCount() <= 2);
});

test("los símbolos científicos se imprimen y un emoji se rechaza diciendo cuál", async () => {
  const pdf = await generarActaRevisionPdf(
    datosActa({
      observaciones: [{ ubicacion: "", texto: "Usar ≥ 2 hemocultivos y reportar la dosis en μg/kg." }],
    }),
  );
  const t = (await textoCompacto(pdf)).replaceAll(String.fromCodePoint(0xb5), "μ");
  assert.ok(t.includes(sinEspacios("Usar ≥ 2 hemocultivos")));
  assert.ok(t.includes("μg/kg"));
  assert.deepEqual(await tipografias(pdf), ["Symbol", "Times-Bold", "Times-Roman"]);

  const emoji = String.fromCodePoint(0x1f600);
  await assert.rejects(
    generarActaRevisionPdf(
      datosActa({ observaciones: [{ ubicacion: "", texto: `Muy buen capítulo ${emoji} en general.` }] }),
    ),
    (e) => e.message.includes(`«${emoji}»`) && e.message.includes("no puede imprimir"),
  );
});

test("editorial: PDF sin identificación, título largo, caracteres científicos y respuesta que continúa",async()=>{
  const plantilla=process.env.CEICS_PLANTILLA_CC?fs.readFileSync(process.env.CEICS_PLANTILLA_CC):await plantillaFicticia();
  const respuestas=evaluacionFicticia();
  respuestas.area="Educación e interpretación de datos de la biblioteca";
  respuestas.valor=10;
  respuestas.textos.defectos="Prueba de signos ≥ μ α ± y ≤. "+("Párrafo extenso para el salto de página. ".repeat(90))+" FINDEPRUEBA.";
  const pdf=await generarDictamenEditorialPdf({titulo:"Título de prueba ".repeat(15),dictamen:"no_publicable",respuestas,plantilla});
  const doc=await PDFDocument.load(pdf);
  assert.ok(doc.getPageCount()>=4);
  for(const page of doc.getPages())assert.deepEqual(page.getSize(),{width:595,height:842});
  assert.ok((await tipografias(pdf)).some(t=>t.includes("Symbol")));
  if(process.env.CEICS_PLANTILLA_CC&&process.env.CEICS_MUESTRAS)fs.writeFileSync(path.join(process.env.CEICS_MUESTRAS,"largo.pdf"),pdf);
  const compacto=(await textoCompacto(pdf)).replace(/\s/g,"");
  assert.ok(compacto.includes("FINDEPRUEBA"));
  assert.ok(compacto.includes("¿ACONSEJASUPUBLICACIÓN?"));
  assert.doesNotMatch(compacto,/RevisorFicticio|2000011|@|UniversidaddeGuadalajara|RP-IC/);
});

test("una imagen de firma dañada detiene la emisión con un mensaje claro", async () => {
  await assert.rejects(
    generarActaRevisionPdf(datosActa({ firma_png: Buffer.from("no soy un png") })),
    /firma/,
  );
  const png = firmaPngFicticia();
  await assert.rejects(
    generarActaRevisionPdf(datosActa({ firma_png: conIdat(png, Buffer.alloc(4000)) })),
    /firma/,
  );
});

// ---------------------------------------------------------------------------
// Correo de acceso
// ---------------------------------------------------------------------------

test("el correo de acceso lleva el enlace, no menciona al comité y escapa el HTML", () => {
  const enlace = "https://ejemplo.invalid/libro_IC_DRCBE/confirmar?token_hash=abc&type=magiclink";
  const c = construirCorreoAcceso({ enlace, tituloObra: 'Obra <b>"ficticia"</b>' });
  assert.match(c.asunto, /revisión por pares/i);
  assert.ok(c.texto.includes(enlace));
  assert.ok(c.html.includes(enlace.replace(/&/g, "&amp;")));
  assert.ok(!c.html.includes("<b>"), "el título se escapa");
  for (const cuerpo of [c.asunto, c.texto, c.html]) {
    assert.ok(!/CEICS|Comité de Ética/i.test(cuerpo), "no debe mencionar al comité");
  }
});

test("el enlace de la invitación explica cuándo se registra la aceptación", () => {
  const opciones = { tituloObra: "Ejemplo ficticio", enlace: "https://example.test/confirmar?invitacion=1" };
  const invitacion = construirCorreoAcceso({ ...opciones, invitacion: true });
  assert.match(invitacion.asunto, /Invitación/);
  for (const mensaje of [invitacion.html, invitacion.texto]) {
    assert.match(mensaje, /Aceptar invitación y entrar/);
    assert.ok(mensaje.includes(opciones.enlace));
  }
  assert.doesNotMatch(construirCorreoAcceso(opciones).html, /Aceptar invitación/);
});
