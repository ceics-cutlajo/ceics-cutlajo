/**
 * Simulador local para RECORRER EL FLUJO COMPLETO sin tocar producción.
 *
 *   node scripts/flujo-fixture.mjs
 *
 * Levanta en 127.0.0.1:4319 (solo loopback) un Supabase sintético con
 * escrituras, más una IA sintética. No lee .env ni conecta servicios externos.
 * A diferencia de `performance-fixture.mjs` (solo lectura, para medir tiempos),
 * este admite votar, cerrar votación, emitir actas, subir documentos y
 * reenviar protocolos, y siembra escenarios del ciclo de observaciones.
 *
 * Para compilar y arrancar la app contra él:
 *   NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:4319
 *   NEXT_PUBLIC_SUPABASE_ANON_KEY=ceics-local-fixture
 *   SUPABASE_SERVICE_ROLE_KEY=ceics-local-fixture
 *   ANTHROPIC_API_KEY=ceics-local-fixture          (valor ficticio)
 *   ANTHROPIC_BASE_URL=http://127.0.0.1:4319/anthropic
 *   (sin RESEND_API_KEY: los correos se omiten y solo se registran en consola)
 *
 * Qué emula: filtros y orden de PostgREST (del fixture base), INSERT/PATCH/
 * DELETE con `return=representation`, `upsert` (`on_conflict` +
 * `resolution=merge-duplicates`), restricciones únicas (error 23505) y de
 * validación (23514), la función `siguiente_numero_oficio`, Storage (subir,
 * bajar, firmar, borrar) y la API de mensajes de la IA con respuestas válidas
 * para el pre-dictamen y el borrador de observaciones.
 *
 * Migración 028 (verificación de observaciones): por omisión el simulador la
 * da por APLICADA. Con `/test/reset?esquema=sin028` se comporta como una base
 * que aún no la tiene: las dos tablas nuevas responden PGRST205 y la columna
 * `protocolos.tipo_ronda` no existe (PGRST204 al escribirla, 42703 al
 * pedirla). Sirve para comprobar que la app tolera publicarse antes que la
 * migración. `/test/reset?esquema=con028` regresa al modo completo.
 *
 * Revisión por pares del libro (migración 029): las tablas `libro_*`, el
 * acceso por enlace y la subida directa al almacén están en
 * `libro-fixture.mjs` (ver su encabezado; incluye el modo `sin029`).
 *
 * Rutas de apoyo para pruebas:
 *   GET /test/session?role=presidente|comite_secretario|comite_vocal|investigador
 *   GET /test/reset[?esquema=sin028|con028] vuelve a sembrar los escenarios
 *   GET /test/estado?tabla=protocolos      filas actuales de una tabla
 *   GET /test/ia                           peticiones recibidas por la IA sintética
 *   GET /test/errores                      peticiones que el simulador no supo atender
 */
import http from "node:http";
import { pathToFileURL } from "node:url";
import crypto from "node:crypto";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { fixture, users, queryRows, session } from "./performance-fixture.mjs";
import {
  POR_OMISION_LIBRO,
  UNICOS_LIBRO,
  atenderLibro,
  cascadaLibro,
  sembrarLibro,
  violaCheckLibro,
  violaUnicoLibro,
} from "./libro-fixture.mjs";

const PUERTO = 4319;
const uid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const anio = new Date().getFullYear();
const dias = (n) => new Date(Date.now() - n * 86_400_000).toISOString();

// ---------------------------------------------------------------------------
// Almacenamiento en memoria
// ---------------------------------------------------------------------------
const objetos = new Map(); // "bucket/ruta" → { bytes, tipo }
const peticionesIa = [];
const erroresSimulador = [];

async function pdfConTexto(lineas) {
  const pdf = await PDFDocument.create();
  const fuente = await pdf.embedFont(StandardFonts.Helvetica);
  const pagina = pdf.addPage([612, 792]);
  lineas.forEach((linea, i) => {
    pagina.drawText(linea, { x: 56, y: 730 - i * 18, size: 11, font: fuente });
  });
  return Buffer.from(await pdf.save());
}

// ---------------------------------------------------------------------------
// Escenarios sembrados
// ---------------------------------------------------------------------------
const P = { enVotacion: 2001, menores: 2002, atorado: 2003, listoR2: 2004, conObs: 2005, borrador: 2006, aprobado: 2007, verif: 2008, heredado: 2009 };
/** true = la base aún no tiene la migración 028 (ver encabezado). */
let sin028 = false;
const TABLAS_028 = ["protocolo_respuestas_observaciones", "evaluaciones_observaciones"];
/** El escenario de verificación en curso solo puede existir con la 028. */
const escenarios = () => Object.values(P).filter((n) => !(sin028 && n === P.verif));

async function sembrar() {
  // Personas ficticias (con nombre legible para las capturas).
  const nombres = {
    presidente: ["Laura", "Presidenta-Ficticia"],
    comite_secretario: ["Marco", "Secretario-Ficticio"],
    comite_vocal: ["Elena", "Vocal-Ficticia"],
    investigador: ["Raúl", "Investigador-Ficticio"],
  };
  // Reinicio limpio: `sembrar()` puede llamarse varias veces (GET /test/reset).
  objetos.clear();
  peticionesIa.length = 0;
  erroresSimulador.length = 0;
  users.length = 4;
  for (const u of users) {
    [u.nombre, u.apellido_paterno] = nombres[u.rol];
    u.email = `${u.rol}.ficticio@academicos.udg.mx`;
  }
  users.push({
    ...users[2],
    id: uid(5),
    authId: uid(105),
    email: "vocal2.ficticio@academicos.udg.mx",
    nombre: "Sofía",
    apellido_paterno: "Vocal2-Ficticia",
  });
  const [presidente, secretario, vocal, investigador, vocal2] = users;
  const comite = [presidente, secretario, vocal, vocal2];

  fixture.usuarios = users;
  fixture.usuario_roles = users.map((u) => ({ usuario_id: u.id, rol: u.rol }));
  fixture.areas_conocimiento = [{ id: 3, nombre: "Medicina y Ciencias de la Salud" }];
  fixture.tipos_investigacion = [{ id: "basica", nombre: "Ciencia básica" }];

  const prot = (n, estado, extra = {}) => ({
    id: uid(n),
    clave: `${anio}-${String(n - 1900).padStart(3, "0")}`,
    numero_consecutivo: n - 1900,
    titulo: extra.titulo ?? `Protocolo ficticio ${n - 2000}`,
    resumen:
      "Protocolo de datos exclusivamente ficticios, creado para verificar en local el ciclo de observaciones de la plataforma sin participantes reales ni información sensible.",
    estado,
    investigador_principal_id: investigador.id,
    numero_oficio: null,
    created_at: dias(40),
    submitted_at: estado === "borrador" ? null : dias(3),
    dictaminado_at: null,
    fecha_aprobacion: null,
    fecha_vencimiento: null,
    ronda_actual: 1,
    esperando_extraccion: false,
    extraccion_id: null,
    objetivo_general: "Comprobar en local el recorrido completo de un protocolo.",
    objetivos_especificos: ["Verificar la votación", "Verificar el dictamen"],
    criterios_inclusion: ["Datos ficticios"],
    criterios_exclusion: ["Datos reales"],
    metodologia: "Simulación sin participantes; todas las personas y documentos son ficticios.",
    cronograma: [{ etapa: "Verificación local" }],
    area_conocimiento_id: 3,
    tipo_investigacion_id: "basica",
    clasificacion_riesgo: "sin_riesgo",
    involucra_humanos: false,
    involucra_menores: false,
    involucra_datos_geneticos: false,
    involucra_medicamento: false,
    solicita_dispensa_consentimiento: false,
    recomendacion_comite: null,
    notificacion_presidente_at: null,
    ...(sin028 ? {} : { tipo_ronda: "inicial" }),
    ...extra,
  });

  fixture.protocolos = [
    prot(P.enVotacion, "en_revision_comite", { titulo: "Votación abierta, ronda 1" }),
    prot(P.menores, "aprobado_con_observaciones", {
      titulo: "Aprobado con observaciones menores",
      dictaminado_at: dias(2),
    }),
    prot(P.atorado, "en_evaluacion_ia", {
      titulo: "Reenviado y atorado en análisis (ronda 2)",
      ronda_actual: 2,
      submitted_at: dias(1),
    }),
    prot(P.listoR2, "listo_dictamen", {
      titulo: "Ronda 2 con votación cerrada",
      ronda_actual: 2,
      submitted_at: dias(2),
      recomendacion_comite: "aprobar_con_observaciones",
      notificacion_presidente_at: dias(1),
    }),
    prot(P.conObs, "observaciones", {
      titulo: "Condicionado: el investigador debe corregir",
      dictaminado_at: dias(2),
    }),
    prot(P.borrador, "borrador", { titulo: "Borrador para eliminar", clave: null }),
    prot(P.aprobado, "aprobado", {
      titulo: "Aprobado sin observaciones",
      dictaminado_at: dias(20),
      fecha_aprobacion: dias(20).slice(0, 10),
      fecha_vencimiento: `${anio + 1}-11-20`,
    }),
    // Carril anterior de observaciones menores: ya enviadas, esperan la
    // ratificación de Presidencia. Debe seguir funcionando con y sin la 028.
    prot(P.heredado, "correcciones_menores", {
      titulo: "Correcciones menores por ratificar (carril anterior)",
      ronda_actual: 2,
      submitted_at: dias(1),
      dictaminado_at: dias(10),
    }),
    ...(sin028
      ? []
      : [
          prot(P.verif, "en_revision_comite", {
            titulo: "Verificación de observaciones menores en curso (ronda 2)",
            ronda_actual: 2,
            submitted_at: dias(1),
            tipo_ronda: "verificacion_menores",
          }),
        ]),
  ];

  fixture.protocolo_co_investigadores = [];
  fixture.protocolo_eventos = [];
  fixture.extracciones_ia = [];
  fixture.sesiones_comite = fixture.sesiones_comite ?? [];

  // Documentos obligatorios de la ronda 1 para todos (con archivo real en memoria).
  fixture.protocolo_documentos = [];
  let nDoc = 8000;
  const agregarDoc = async (protocolo, tipo, ronda, lineas, diasAtras) => {
    const ruta = `${uid(protocolo)}/r${ronda}/${tipo}-${nDoc}.pdf`;
    objetos.set(`protocolos/${ruta}`, {
      bytes: await pdfConTexto(lineas),
      tipo: "application/pdf",
    });
    fixture.protocolo_documentos.push({
      id: uid(nDoc++),
      protocolo_id: uid(protocolo),
      tipo_documento_id: tipo,
      nombre_original: `${tipo}-ronda${ronda}.pdf`,
      storage_path: ruta,
      mime_type: "application/pdf",
      tamano_bytes: 48_000,
      uploaded_at: dias(diasAtras),
      etiqueta: null,
      ronda,
      uploaded_by: investigador.id,
    });
  };
  for (const n of escenarios()) {
    for (const tipo of ["carta_presidente", "formato_protocolo", "delegacion", "cv_ip"]) {
      await agregarDoc(n, tipo, 1, [`Documento ficticio ${tipo}`, `VERSION-ORIGINAL-RONDA-1 del protocolo ${n}`], 30);
    }
  }
  // Versiones corregidas ya enviadas (rondas 2 en curso).
  for (const n of [P.atorado, P.listoR2, P.verif, P.heredado].filter((x) => escenarios().includes(x))) {
    await agregarDoc(n, "formato_protocolo", 2, ["Formato de protocolo corregido", `VERSION-CORREGIDA-RONDA-2 del protocolo ${n}`], 1);
  }

  // Pre-dictámenes: ronda 1 para todo lo sometido; ronda 2 solo donde ya se generó.
  const bloque = (resultado, justificacion) => ({ resultado, justificacion });
  const contenido = (ronda) => ({
    resumen_ejecutivo: `Análisis ficticio de la ronda ${ronda}.`,
    bloques: {
      identificacion: bloque("cumple", "Identificación completa (dato ficticio)."),
      metodologia: bloque("parcial", "El cronograma requiere mayor detalle (dato ficticio)."),
      gobernanza_cei: bloque("cumple", "Documentación institucional completa (dato ficticio)."),
    },
    observaciones_criticas: ["Detallar el cronograma por etapas (dato ficticio)."],
    sugerencias: [],
  });
  const preInforme = (protocolo, version, diasAtras) => ({
    id: uid(5000 + protocolo * 10 + version),
    protocolo_id: uid(protocolo),
    version,
    generado_at: dias(diasAtras),
    generado_por: "simulador-local",
    modelo_usado: "simulacion-local",
    resumen_ejecutivo: `Análisis ficticio de la ronda ${version}.`,
    contenido: contenido(version),
    cumple_global: false,
    total_items_evaluados: 3,
    items_cumple: 2,
    items_no_cumple: 0,
    items_parcial: 1,
    items_no_aplica: 0,
    observaciones_criticas: ["Detallar el cronograma por etapas (dato ficticio)."],
    sugerencias: [],
    duracion_segundos: 2,
  });
  fixture.pre_informes = [
    ...[P.enVotacion, P.menores, P.atorado, P.listoR2, P.conObs, P.aprobado, P.verif, P.heredado]
      .filter((n) => escenarios().includes(n))
      .map((n) => preInforme(n, 1, 25)),
    preInforme(P.listoR2, 2, 2),
  ];

  // Votos.
  fixture.evaluaciones = [];
  fixture.evaluaciones_bloques = [];
  let nEval = 6000;
  const votar = (protocolo, ronda, miembro, voto, comentario, diasAtras) => {
    const id = uid(nEval++);
    fixture.evaluaciones.push({
      id,
      protocolo_id: uid(protocolo),
      miembro_id: miembro.id,
      ronda,
      voto_global: voto,
      comentario_global: comentario,
      conflicto_interes: false,
      motivo_abstencion: null,
      votado_at: dias(diasAtras),
      created_at: dias(diasAtras),
    });
    fixture.evaluaciones_bloques.push({
      id: uid(nEval++ + 100_000),
      evaluacion_id: id,
      bloque: "metodologia",
      resultado: voto === "aprobar" ? "cumple" : "parcial",
      comentario: voto === "aprobar" ? null : comentario,
      coincide_ia: true,
    });
  };
  for (const n of [P.menores, P.atorado, P.listoR2, P.conObs, P.aprobado, P.verif, P.heredado].filter((x) => escenarios().includes(x))) {
    comite.forEach((m, i) =>
      votar(n, 1, m, n === P.aprobado ? "aprobar" : "aprobar_con_observaciones", `Comentario ficticio de ronda 1 (${i + 1}).`, 20),
    );
  }
  comite.forEach((m, i) =>
    votar(P.listoR2, 2, m, i === 0 ? "aprobar" : "aprobar_con_observaciones", `Persiste el detalle del cronograma, ronda 2 (${i + 1}).`, 1),
  );

  // Actas de la ronda 1.
  const actaPdf = await pdfConTexto(["Acta ficticia de la ronda 1"]);
  let nActa = 9000;
  const acta = (protocolo, resolucion, observaciones, consecutivo, vigencia = 12) => {
    const ruta = `${uid(protocolo)}/acta-r1-${consecutivo}.pdf`;
    objetos.set(`actas/${ruta}`, { bytes: actaPdf, tipo: "application/pdf" });
    const fila = {
      id: uid(nActa++),
      protocolo_id: uid(protocolo),
      ronda: 1,
      numero_oficio: `CEICS-CUTLAJO/${anio}/${String(consecutivo).padStart(3, "0")}`,
      fecha_emision: dias(18).slice(0, 10),
      resolucion,
      vigencia_meses: vigencia,
      fecha_vencimiento: `${anio + 1}-11-20`,
      observaciones: observaciones.map((o, i) => `${i + 1}. ${o}`).join("\n") || null,
      pdf_storage_path: ruta,
      docx_storage_path: null,
      hash_folio: crypto.createHash("sha256").update(ruta).digest("hex").slice(0, 16),
      enviada_a_investigador_at: dias(18),
      emitida_por: presidente.id,
      created_at: dias(18),
    };
    fixture.protocolos.find((p) => p.id === uid(protocolo)).numero_oficio = fila.numero_oficio;
    return fila;
  };
  const tresObs = [
    "Detallar el cronograma por etapas con fechas estimadas.",
    "Anexar la carta de autorización del sitio de estudio.",
    "Precisar el resguardo de la base de datos al concluir el proyecto.",
  ];
  fixture.actas = [
    // 24 meses (no los 12 de omisión): el dictamen de la ronda siguiente debe proponerlos.
    acta(P.menores, "aprobado_con_observaciones", tresObs.slice(0, 2), 1, 24),
    acta(P.atorado, "condicionado", tresObs, 2),
    acta(P.listoR2, "condicionado", tresObs, 3),
    acta(P.conObs, "condicionado", tresObs, 4),
    acta(P.aprobado, "aprobado", [], 5),
    ...(sin028 ? [] : [acta(P.verif, "aprobado_con_observaciones", tresObs.slice(0, 2), 6)]),
    acta(P.heredado, "aprobado_con_observaciones", tresObs.slice(0, 2), 7),
  ];

  // Migración 028: respuestas del investigador y verificación por observación.
  if (sin028) {
    delete fixture.protocolo_respuestas_observaciones;
    delete fixture.evaluaciones_observaciones;
    return;
  }
  const ahora = dias(1);
  fixture.protocolo_respuestas_observaciones = tresObs.slice(0, 2).map((o, i) => ({
    id: uid(7000 + i),
    protocolo_id: uid(P.verif),
    ronda: 2,
    numero: i + 1,
    observacion: o,
    respuesta:
      i === 0
        ? "Se agregó el cronograma por etapas en la sección 7 del Formato de protocolo (dato ficticio)."
        : "Se anexó la carta de autorización del sitio en la página 14 (dato ficticio).",
    created_at: ahora,
    updated_at: ahora,
  }));
  // Un integrante ya verificó: la primera atendida, la segunda no.
  const idVerif = uid(6900);
  fixture.evaluaciones.push({
    id: idVerif,
    protocolo_id: uid(P.verif),
    miembro_id: vocal2.id,
    ronda: 2,
    voto_global: "aprobar_con_observaciones",
    comentario_global: null,
    conflicto_interes: false,
    motivo_abstencion: null,
    votado_at: dias(0.5),
    created_at: dias(0.5),
  });
  fixture.evaluaciones_observaciones = [
    { id: uid(7100), evaluacion_id: idVerif, numero: 1, atendida: true, comentario: null, created_at: dias(0.5) },
    {
      id: uid(7101),
      evaluacion_id: idVerif,
      numero: 2,
      atendida: false,
      comentario: "La carta anexada no trae firma ni sello del sitio (dato ficticio).",
      created_at: dias(0.5),
    },
  ];

  // Sección del libro: tablas vacías, configuración y primer coordinador.
  sembrarLibro({ fixture, users });
}

// ---------------------------------------------------------------------------
// Motor de escritura sobre el fixture
// ---------------------------------------------------------------------------
const UNICOS = {
  pre_informes: [["protocolo_id", "version"]],
  evaluaciones: [["protocolo_id", "miembro_id", "ronda"]],
  evaluaciones_bloques: [["evaluacion_id", "bloque"]],
  actas: [["protocolo_id", "ronda"], ["numero_oficio"]],
  protocolo_respuestas_observaciones: [["protocolo_id", "ronda", "numero"]],
  evaluaciones_observaciones: [["evaluacion_id", "numero"]],
  ...UNICOS_LIBRO,
};
/** Restricciones `check` de la migración 028. Devuelve el nombre de la que falla. */
function violaCheck(tabla, fila) {
  if (tabla.startsWith("libro_")) return violaCheckLibro(tabla, fila, fixture);
  if (tabla === "protocolo_respuestas_observaciones") {
    if (!(Number(fila.ronda) >= 2)) return "ronda >= 2";
    if (!(Number(fila.numero) >= 1)) return "numero >= 1";
  }
  if (tabla === "evaluaciones_observaciones") {
    if (!(Number(fila.numero) >= 1)) return "numero >= 1";
    if (!(fila.atendida === true || String(fila.comentario ?? "").trim().length >= 10))
      return "atendida or length(trim(comentario)) >= 10";
  }
  if (tabla === "protocolos" && "tipo_ronda" in fila) {
    if (!["inicial", "reevaluacion", "verificacion_menores"].includes(fila.tipo_ronda))
      return "protocolos_tipo_ronda_check";
  }
  return null;
}
const POR_OMISION = {
  evaluaciones: () => ({ votado_at: new Date().toISOString(), conflicto_interes: false, ronda: 1 }),
  pre_informes: () => ({ generado_at: new Date().toISOString() }),
  protocolo_documentos: () => ({ uploaded_at: new Date().toISOString(), ronda: 1, etiqueta: null }),
  actas: () => ({ ronda: 1, enviada_a_investigador_at: null }),
  protocolos: () => ({
    ronda_actual: 1,
    estado: "borrador",
    submitted_at: null,
    ...(sin028 ? {} : { tipo_ronda: "inicial" }),
  }),
  protocolo_respuestas_observaciones: () => ({ respuesta: "", updated_at: new Date().toISOString() }),
  evaluaciones_observaciones: () => ({ comentario: null }),
  ...POR_OMISION_LIBRO,
};
const AJENOS = ["select", "order", "limit", "offset", "columns", "on_conflict"];

function violaUnico(tabla, fila, ignorarId) {
  for (const columnas of UNICOS[tabla] ?? []) {
    const choque = fixture[tabla].find(
      (r) => r.id !== ignorarId && columnas.every((c) => String(r[c]) === String(fila[c])),
    );
    if (choque) return columnas;
  }
  // Índice único parcial: un documento por tipo y ronda, salvo anexos.
  if (tabla === "protocolo_documentos" && fila.tipo_documento_id !== "anexo") {
    const choque = fixture[tabla].find(
      (r) =>
        r.id !== ignorarId &&
        r.protocolo_id === fila.protocolo_id &&
        r.tipo_documento_id === fila.tipo_documento_id &&
        Number(r.ronda) === Number(fila.ronda),
    );
    if (choque) return ["protocolo_id", "tipo_documento_id", "ronda"];
  }
  return violaUnicoLibro(tabla, fila, ignorarId, fixture);
}

/** Filas reales (no copias) que cumplen los filtros de la URL. */
function filasReales(tabla, params) {
  const filtros = new URLSearchParams();
  for (const [k, v] of params) if (!AJENOS.includes(k)) filtros.append(k, v);
  const ids = new Set(queryRows(tabla, filtros).rows.map((r) => r.id));
  return fixture[tabla].filter((r) => ids.has(r.id));
}

/** Relaciones embebidas que usan las consultas reales (además de las del fixture base). */
function embeber(tabla, select, filas) {
  const persona = (id) => users.find((u) => u.id === id) ?? null;
  return filas.map((fila) => {
    const out = { ...fila };
    if (/usuarios:miembro_id\s*\(/.test(select)) out.usuarios = persona(fila.miembro_id);
    if (/usuarios:investigador_principal_id\s*\(/.test(select))
      out.usuarios = persona(fila.investigador_principal_id);
    if (/usuarios:usuario_id\s*\(/.test(select)) out.usuarios = persona(fila.usuario_id);
    return out;
  });
}

// ---------------------------------------------------------------------------
// IA sintética
// ---------------------------------------------------------------------------
function respuestaIa(cuerpo) {
  const texto = JSON.stringify(cuerpo.messages ?? []);
  const sistema = typeof cuerpo.system === "string" ? cuerpo.system : JSON.stringify(cuerpo.system ?? "");
  peticionesIa.push({
    cuando: new Date().toISOString(),
    modelo: cuerpo.model,
    sistema: sistema.slice(0, 200),
    // Marcadores sembrados en los PDF: permiten comprobar QUÉ versión leyó la IA.
    leyoVersionCorregida: texto.includes("VERSION-CORREGIDA-RONDA-2"),
    leyoVersionOriginal: texto.includes("VERSION-ORIGINAL-RONDA-1"),
    // Los demás documentos de la ronda 1 siguen vigentes y es correcto que la
    // IA los lea; lo que NO debe recibir es el Formato de protocolo anterior.
    leyoFormatoAnterior: texto.includes("Documento ficticio formato_protocolo"),
    incluyeObservacionesPrevias: /OBSERVACIONES DEL COMIT[ÉE] . RONDA ANTERIOR/i.test(texto),
    // Migración 028: respuestas del investigador y lo que el comité no dio por atendido.
    incluyeRespuestasInvestigador: texto.includes("Respuesta del investigador:"),
    incluyeNoAtendidas: texto.includes("CONSIDERA NO ATENDIDAS"),
    esBorradorObservaciones: /nota_sintesis/.test(sistema + texto),
    caracteres: texto.length,
  });
  // El borrador de observaciones pide un JSON con `nota_sintesis`; todo lo
  // demás que llega aquí es el pre-dictamen por bloques.
  const esPreDictamen = !/nota_sintesis/.test(sistema + texto);
  const json = esPreDictamen
    ? {
        bloques: Object.fromEntries(
          [
            "identificacion", "estructura_cientifica", "metodologia", "riesgo_beneficio",
            "consentimiento", "poblaciones_vulnerables", "confidencialidad_datos",
            "productos_salud", "gobernanza_cei", "transparencia_publicacion", "aspectos_economicos",
          ].map((c) => [
            c,
            {
              resultado: c === "metodologia" ? "parcial" : "cumple",
              justificacion: `Veredicto ficticio del simulador para «${c}».`,
            },
          ]),
        ),
        observaciones_criticas: ["Observación ficticia del simulador de IA."],
        sugerencias: [],
      }
    : {
        observaciones: [
          "Detallar el cronograma por etapas con fechas estimadas (borrador ficticio).",
          "Precisar el resguardo de la base de datos (borrador ficticio).",
          // Con símbolos, como los escribe la IA real: el acta debe imprimirlos.
          "Incluir únicamente participantes con edad ≥ 18 años e IMC ≤ 30 kg/m² (borrador ficticio).",
        ],
        nota_sintesis: "Borrador ficticio generado por el simulador local.",
      };
  return {
    id: "msg_simulador",
    type: "message",
    role: "assistant",
    model: cuerpo.model ?? "simulador",
    content: [{ type: "text", text: JSON.stringify(json) }],
    stop_reason: "end_turn",
    stop_sequence: null,
    usage: { input_tokens: 100, output_tokens: 50 },
  };
}

// ---------------------------------------------------------------------------
// Servidor
// ---------------------------------------------------------------------------
async function leerCuerpo(req) {
  // Se guarda lo leído: el cuerpo puede consultarse más de una vez.
  if (!req.cuerpoLeido) {
    const partes = [];
    for await (const parte of req) partes.push(parte);
    req.cuerpoLeido = Buffer.concat(partes);
  }
  return req.cuerpoLeido;
}

await sembrar();

export async function atenderFlujo(req, res) {
  const url = new URL(req.url, `http://127.0.0.1:${PUERTO}`);
  const enviar = (estado, datos, cabeceras = {}) => {
    res.writeHead(estado, { "Content-Type": "application/json", ...cabeceras });
    res.end(datos === undefined ? "" : JSON.stringify(datos));
  };
  const noSoportado = (mensaje) => {
    erroresSimulador.push({ metodo: req.method, ruta: url.pathname + url.search, mensaje });
    console.error(`[simulador] NO SOPORTADO ${req.method} ${url.pathname}${url.search} — ${mensaje}`);
    enviar(500, { message: mensaje });
  };

  try {
    // ---- sección del libro (acceso por enlace, subida directa, CORS)
    if (await atenderLibro({ req, res, url, enviar, leerCuerpo, objetos, session, users, fixture }))
      return;

    // ---- apoyo a pruebas
    if (url.pathname === "/test/session")
      return enviar(200, session(users.find((u) => u.rol === url.searchParams.get("role")) ?? users[0]));
    if (url.pathname === "/test/reset") {
      const esquema = url.searchParams.get("esquema");
      if (esquema === "sin028") sin028 = true;
      if (esquema === "con028") sin028 = false;
      await sembrar();
      return enviar(200, { ok: true, esquema: sin028 ? "sin028" : "con028" });
    }
    if (url.pathname === "/test/estado")
      return enviar(200, fixture[url.searchParams.get("tabla")] ?? null);
    if (url.pathname === "/test/ia") return enviar(200, peticionesIa);
    if (url.pathname === "/test/errores") return enviar(200, erroresSimulador);
    if (url.pathname === "/test/objetos") return enviar(200, [...objetos.keys()]);

    // ---- autenticación
    if (url.pathname === "/auth/v1/token") {
      const cuerpo = JSON.parse((await leerCuerpo(req)).toString() || "{}");
      return enviar(200, session(users.find((u) => u.email === cuerpo.email) ?? users[0]));
    }
    if (url.pathname === "/auth/v1/user") {
      const carga = req.headers.authorization?.split(" ")[1]?.split(".")[1];
      const sub = carga ? JSON.parse(Buffer.from(carga, "base64url").toString()).sub : null;
      const u = users.find((x) => x.authId === sub);
      return u ? enviar(200, session(u).user) : enviar(401, { message: "No autorizado" });
    }
    if (url.pathname === "/auth/v1/logout") return enviar(200, {});

    // ---- IA sintética (API de mensajes)
    if (url.pathname === "/anthropic/v1/messages" && req.method === "POST") {
      const cuerpo = JSON.parse((await leerCuerpo(req)).toString() || "{}");
      await new Promise((r) => setTimeout(r, 1200)); // deja ver el estado "generando"
      return enviar(200, respuestaIa(cuerpo));
    }

    // ---- Storage
    if (url.pathname.startsWith("/storage/v1/object/")) {
      let resto = decodeURIComponent(url.pathname.slice("/storage/v1/object/".length));
      if (req.method === "POST" && resto.startsWith("sign/")) {
        const clave = resto.slice("sign/".length);
        return objetos.has(clave)
          ? enviar(200, { signedURL: `/object/sign/${clave}?token=simulador` })
          : enviar(404, { message: "Objeto no encontrado", error: "not_found" });
      }
      if (req.method === "GET") {
        for (const prefijo of ["sign/", "authenticated/", "public/"])
          if (resto.startsWith(prefijo)) resto = resto.slice(prefijo.length);
        const objeto = objetos.get(resto);
        if (!objeto) return enviar(404, { message: "Objeto no encontrado", error: "not_found" });
        res.writeHead(200, { "Content-Type": objeto.tipo, "Content-Length": objeto.bytes.length });
        return res.end(objeto.bytes);
      }
      if (req.method === "POST" || req.method === "PUT") {
        const bytes = await leerCuerpo(req);
        if (objetos.has(resto) && req.method === "POST" && req.headers["x-upsert"] !== "true")
          return enviar(409, { message: "The resource already exists", error: "Duplicate" });
        objetos.set(resto, { bytes, tipo: req.headers["content-type"] ?? "application/octet-stream" });
        return enviar(200, { Key: resto, Id: crypto.randomUUID() });
      }
      if (req.method === "DELETE") {
        const { prefixes = [] } = JSON.parse((await leerCuerpo(req)).toString() || "{}");
        const borrados = prefixes.filter((p) => objetos.delete(`${resto}/${p}`));
        return enviar(200, borrados.map((name) => ({ name })));
      }
      return noSoportado("Operación de Storage no implementada");
    }

    // ---- funciones
    if (url.pathname === "/rest/v1/rpc/siguiente_numero_oficio") {
      const { p_anio } = JSON.parse((await leerCuerpo(req)).toString() || "{}");
      const a = p_anio ?? anio;
      const mayor = Math.max(
        0,
        ...fixture.actas
          .filter((x) => x.numero_oficio.startsWith(`CEICS-CUTLAJO/${a}/`))
          .map((x) => Number(x.numero_oficio.split("/")[2])),
      );
      return enviar(200, `CEICS-CUTLAJO/${a}/${String(mayor + 1).padStart(3, "0")}`);
    }

    // ---- tablas
    if (url.pathname.startsWith("/rest/v1/")) {
      const tabla = url.pathname.slice("/rest/v1/".length);
      // Base sin la migración 028: así responde PostgREST de verdad.
      if (sin028 && TABLAS_028.includes(tabla))
        return enviar(404, {
          code: "PGRST205",
          details: null,
          hint: null,
          message: `Could not find the table 'public.${tabla}' in the schema cache`,
        });
      if (!fixture[tabla]) return noSoportado(`Tabla desconocida: ${tabla}`);
      const select = url.searchParams.get("select") ?? "*";
      if (sin028 && tabla === "protocolos" && /(^|,)\s*tipo_ronda\b/.test(select))
        return enviar(400, {
          code: "42703",
          details: null,
          hint: null,
          message: "column protocolos.tipo_ronda does not exist",
        });
      const quiereFilas = (req.headers.prefer ?? "").includes("return=representation");
      const quiereObjeto = (req.headers.accept ?? "").includes("vnd.pgrst.object");
      const responderFilas = (estado, filas) => {
        const salida = embeber(tabla, select, filas);
        if (!quiereObjeto) return enviar(estado, salida);
        return salida.length === 1
          ? enviar(estado, salida[0])
          : enviar(406, {
              code: "PGRST116",
              message: "JSON object requested, multiple (or no) rows returned",
              details: `The result contains ${salida.length} rows`,
            });
      };

      if (req.method === "GET" || req.method === "HEAD") {
        const { rows, count } = queryRows(tabla, url.searchParams);
        res.setHeader("Content-Range", `0-${Math.max(rows.length - 1, 0)}/${count}`);
        if (req.method === "HEAD") {
          res.writeHead(200);
          return res.end();
        }
        return responderFilas(200, rows);
      }

      const crudo = (await leerCuerpo(req)).toString();
      const cuerpo = crudo ? JSON.parse(crudo) : {};
      const filasCuerpo = Array.isArray(cuerpo) ? cuerpo : [cuerpo];
      if (sin028 && tabla === "protocolos" && filasCuerpo.some((f) => f && "tipo_ronda" in f))
        return enviar(400, {
          code: "PGRST204",
          details: null,
          hint: null,
          message: "Could not find the 'tipo_ronda' column of 'protocolos' in the schema cache",
        });
      const errorCheck = (nombre) =>
        enviar(400, {
          code: "23514",
          details: null,
          hint: null,
          message: `new row for relation "${tabla}" violates check constraint (${nombre})`,
        });

      if (req.method === "POST") {
        // upsert: `on_conflict=a,b` + `Prefer: resolution=merge-duplicates`.
        const columnasConflicto = (url.searchParams.get("on_conflict") ?? "")
          .split(",")
          .map((c) => c.trim())
          .filter(Boolean);
        if ((req.headers.prefer ?? "").includes("resolution=merge-duplicates") && columnasConflicto.length > 0) {
          const resultado = [];
          for (const f of filasCuerpo) {
            const existente = fixture[tabla].find((r) =>
              columnasConflicto.every((c) => String(r[c]) === String(f[c])),
            );
            const candidata = existente
              ? { ...existente, ...f }
              : { id: crypto.randomUUID(), created_at: new Date().toISOString(), ...(POR_OMISION[tabla]?.() ?? {}), ...f };
            const falla = violaCheck(tabla, candidata);
            if (falla) return errorCheck(falla);
            if (existente) Object.assign(existente, f);
            else fixture[tabla].push(candidata);
            resultado.push(existente ?? candidata);
          }
          return quiereFilas ? responderFilas(201, resultado) : enviar(201);
        }
        const nuevas = filasCuerpo.map((f) => ({
          id: crypto.randomUUID(),
          created_at: new Date().toISOString(),
          ...(POR_OMISION[tabla]?.() ?? {}),
          ...f,
        }));
        for (const fila of nuevas) {
          const falla = violaCheck(tabla, fila);
          if (falla) return errorCheck(falla);
        }
        for (const fila of nuevas) {
          const choque = violaUnico(tabla, fila, null);
          if (choque)
            return enviar(409, {
              code: "23505",
              message: `duplicate key value violates unique constraint (${tabla}: ${choque.join(", ")})`,
              details: null,
              hint: null,
            });
        }
        fixture[tabla].push(...nuevas);
        return quiereFilas ? responderFilas(201, nuevas) : enviar(201);
      }

      if (req.method === "PATCH") {
        const filas = filasReales(tabla, url.searchParams);
        for (const fila of filas) {
          const choque = violaUnico(tabla, { ...fila, ...cuerpo }, fila.id);
          if (choque)
            return enviar(409, { code: "23505", message: "duplicate key value violates unique constraint", details: null, hint: null });
        }
        for (const fila of filas) {
          const falla = violaCheck(tabla, { ...fila, ...cuerpo });
          if (falla) return errorCheck(falla);
        }
        for (const fila of filas) Object.assign(fila, cuerpo);
        return quiereFilas ? responderFilas(200, filas) : enviar(204);
      }

      if (req.method === "DELETE") {
        const filas = filasReales(tabla, url.searchParams);
        const ids = new Set(filas.map((f) => f.id));
        fixture[tabla] = fixture[tabla].filter((f) => !ids.has(f.id));
        if (tabla === "protocolos") {
          // on delete cascade
          for (const hija of ["protocolo_documentos", "protocolo_eventos", "protocolo_co_investigadores", "pre_informes", "evaluaciones", "actas", "extracciones_ia", "protocolo_respuestas_observaciones"])
            if (fixture[hija]) fixture[hija] = fixture[hija].filter((f) => !ids.has(f.protocolo_id));
        }
        if (tabla === "evaluaciones") {
          // on delete cascade
          for (const hija of ["evaluaciones_bloques", "evaluaciones_observaciones"])
            if (fixture[hija]) fixture[hija] = fixture[hija].filter((f) => !ids.has(f.evaluacion_id));
        }
        if (tabla.startsWith("libro_")) cascadaLibro(tabla, ids, fixture);
        return quiereFilas ? responderFilas(200, filas) : enviar(204);
      }
      return noSoportado("Método no implementado");
    }

    noSoportado("Ruta no implementada en el simulador");
  } catch (e) {
    noSoportado(e instanceof Error ? e.message : String(e));
  }
}

// Las pruebas pueden usar el mismo simulador sin abrir un puerto.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  http.createServer(atenderFlujo).listen(PUERTO, "127.0.0.1", () =>
    console.log(`Simulador de flujo CEICS en http://127.0.0.1:${PUERTO} (datos ficticios, sin servicios externos)`),
  );
}
