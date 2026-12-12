import Link from "next/link";
import { ArrowRight, BookOpen, ChevronDown, FileCheck2 } from "lucide-react";
import { obtenerUsuarioLibro, tienePerfil } from "@/lib/libro/sesion";
import { RUTA_LIBRO } from "@/lib/libro/rutas";

const niveles = [
  [
    "Base",
    "Pregrado e internado",
    "Reconocer el problema y saber qué hacer primero.",
  ],
  [
    "Clínico",
    "Residencia y atención hospitalaria",
    "Justificar una decisión y saber cuándo cambiarla.",
  ],
  [
    "Experto",
    "Infectología y posgrado",
    "Valorar excepciones, incertidumbre y límites de la evidencia.",
  ],
];

const secciones = [
  [
    "Actuar",
    "Sitúa al lector en los primeros minutos. Revisa que pueda reconocer la gravedad y distinguir las medidas que no admiten demora.",
  ],
  [
    "Decidir",
    "Los algoritmos hacen visibles las alternativas. Contrasta los puntos de corte, las ramas y las acciones con el texto y sus fuentes.",
  ],
  [
    "Comprender y diferenciar",
    "Explica las causas y compara diagnósticos. Las tablas «tapa y recita» invitan a recordar antes de mirar la respuesta. Comprueba que las diferencias sean útiles y precisas.",
  ],
  [
    "Confirmar",
    "Relaciona las pruebas con la probabilidad previa. Verifica las cifras, la población estudiada y qué cambia con cada resultado.",
  ],
  [
    "Tratar y reevaluar",
    "Conecta la decisión inicial con el seguimiento. Revisa indicaciones, dosis, duración, ajustes y criterios para modificar la conducta.",
  ],
  [
    "Profundizar",
    "Reúne complicaciones, poblaciones especiales e incertidumbre. Comprueba que se distinga la evidencia del consenso de los autores y que se expliquen las discrepancias entre guías.",
  ],
  [
    "Aprender del caso",
    "Vuelve al caso inicial y cambia un dato para poner a prueba el razonamiento. Revisa que la solución se desprenda del capítulo y que la variante cambie la decisión de forma justificada.",
  ],
  [
    "Comprobar y ampliar",
    "Las preguntas, la recuperación libre, la concordancia de guiones y el repaso espaciado ayudan a recordar y transferir lo aprendido. Contrasta la ficha de Infectología Basada en Evidencia (IBE), las explicaciones y las referencias Vancouver con el texto.",
  ],
];

const familias = [
  [
    "Microbiología clínica · 7–12",
    "Reconocer, agentes, mecanismos que cambian la conducta, diagnóstico de laboratorio, implicación terapéutica y profundización. Comprueba la identificación de los agentes y las remisiones al capítulo clínico.",
  ],
  [
    "Farmacología antimicrobiana · 13–16",
    "Elección, clases, exposición y objetivos farmacológicos, seguridad y ajustes, formulario y profundización. Valora si el lector puede relacionar las características de cada fármaco con su uso.",
  ],
  [
    "Huésped especial y prevención · 41–48 y 50",
    "Qué cambia, reconocer, decidir, límites y remisiones, vulnerabilidad social y alcance, y profundización. Revisa qué modifica la decisión en esa población y qué se desarrolla en otro capítulo.",
  ],
];

export default async function Bienvenida() {
  const u = await obtenerUsuarioLibro();
  const perfil = tienePerfil(u);
  const continuar = (
    <Link
      href={perfil ? RUTA_LIBRO : RUTA_LIBRO + "/mis-datos"}
      className="btn-primary"
    >
      {perfil ? "Ir a mis capítulos" : "Completar mis datos y firma"}
      <ArrowRight size={17} aria-hidden="true" />
    </Link>
  );
  return (
    <article className="mx-auto max-w-5xl space-y-6">
      <header className="rounded-xl bg-navy-700 px-6 py-8 text-white sm:px-10 sm:py-10">
        <p className="text-xs font-semibold uppercase tracking-[0.17em] text-navy-100">
          Revisión externa por pares
        </p>
        <h1 className="mt-3 font-display text-3xl font-bold leading-tight text-white sm:text-4xl">
          Gracias por revisar esta obra
        </h1>
        <p className="mt-4 max-w-3xl leading-7 text-white">
          La editorial <strong>Comunicación Científica</strong> ha solicitado
          una revisión por pares como parte del proceso de publicación de este
          libro. En nombre de la coordinación y de los autores, agradecemos tu
          tiempo y tu colaboración como revisor externo.
        </p>
        <p className="mt-3 max-w-3xl leading-7 text-navy-100">
          Tu dictamen nos ayudará a identificar qué funciona, qué necesita
          corregirse y si el capítulo está listo para publicarse.
        </p>
        <div className="mt-6 flex flex-wrap items-center gap-4">
          {continuar}
          <a
            className="text-sm font-semibold underline underline-offset-4"
            href="#estructura"
          >
            Conocer la estructura
          </a>
          {u.esCoordinador && (
            <Link
              className="text-sm underline underline-offset-4"
              href={RUTA_LIBRO + "/coordinacion"}
            >
              Ir al tablero
            </Link>
          )}
        </div>
      </header>
      <section className="card space-y-5 p-6 sm:p-8">
        <h2 className="flex items-center gap-3 font-display text-2xl font-semibold text-navy-700">
          <BookOpen aria-hidden="true" />
          Por qué está diseñado así
        </h2>
        <p className="leading-7 text-ink-700">
          El diseño parte del análisis de más de veinte obras de referencia y de
          estudios sobre cómo se aprende medicina. Cada capítulo acompaña una
          decisión clínica. Primero presenta un caso sin revelar el desenlace y
          plantea preguntas para que el lector recuerde lo que ya sabe antes de
          ver la respuesta. Después le permite contrastar su razonamiento con la
          evidencia y, al final, volver al caso y explicar su decisión.
        </p>
        <p className="leading-7 text-ink-700">
          Los tres niveles conviven en la misma página para que cada lector
          encuentre la profundidad que necesita sin perder de vista la conducta
          esencial.
        </p>
        <div className="grid gap-4 sm:grid-cols-3">
          {niveles.map(([nivel, para, uso]) => (
            <div
              key={nivel}
              className="rounded-md border-l-4 border-navy-600 bg-ink-50 p-4"
            >
              <h3 className="font-display text-lg font-semibold text-navy-700">
                {nivel}
              </h3>
              <p className="text-xs font-medium text-ink-600">{para}</p>
              <p className="mt-2 text-sm leading-6 text-ink-800">{uso}</p>
            </div>
          ))}
        </div>
        <p className="leading-7 text-ink-700">
          El diseño a dos columnas, los iconos de sección y los colores de las
          tablas ayudan a localizar y comparar información. En los algoritmos,
          cada hexágono plantea una decisión de sí o no. El repaso espaciado
          permite volver a las ideas clave después de la primera lectura.
        </p>
      </section>
      <section id="estructura" className="card scroll-mt-8 p-6 sm:p-8">
        <h2 className="font-display text-2xl font-semibold text-navy-700">
          Cómo leer y evaluar cada sección
        </h2>
        <p className="mt-3 leading-7 text-ink-700">
          La apertura <strong>«En una página»</strong> delimita el alcance, los
          objetivos, las abreviaturas y las remisiones. Revisa la síntesis
          visual, las cifras y las preguntas iniciales. El caso debe despertar
          una pregunta que se resuelva al final.
        </p>
        <p className="my-4 text-sm leading-6 text-ink-600">
          Esta es la secuencia de los capítulos clínicos. Despliega cada
          apartado para consultar su propósito y qué conviene revisar.
        </p>
        {secciones.map(([nombre, detalle], i) => (
          <details key={nombre} className="group border-t border-ink-150">
            <summary className="flex cursor-pointer list-none items-center gap-3 py-3 font-semibold text-ink-800">
              <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-navy-700 text-sm text-white">
                {i + 1}
              </span>
              {nombre}
              <ChevronDown
                aria-hidden="true"
                className="ml-auto shrink-0 group-open:rotate-180"
                size={18}
              />
            </summary>
            <p className="pb-5 pl-10 leading-7 text-ink-700">{detalle}</p>
          </details>
        ))}
        <details className="mt-3 rounded-md bg-ink-50 p-4">
          <summary className="cursor-pointer font-semibold text-navy-700">
            ¿Por qué mi capítulo tiene otros apartados?
          </summary>
          <p className="my-3 text-sm leading-6">
            Las secciones 1 a 6 se adaptan al tema para evitar duplicaciones.
            Los cierres 7 y 8 son comunes a las cuatro familias.
          </p>
          {familias.map(([titulo, nota]) => (
            <div key={titulo} className="mt-3 text-sm leading-6">
              <h3 className="font-semibold">{titulo}</h3>
              <p>{nota}</p>
            </div>
          ))}
        </details>
      </section>
      <section className="card space-y-4 p-6 sm:p-8">
        <h2 className="flex items-center gap-3 font-display text-2xl font-semibold text-navy-700">
          <FileCheck2 aria-hidden="true" />
          Cómo enviar tu revisión
        </h2>
        <ol className="list-decimal space-y-3 pl-5 leading-7 text-ink-700">
          <li>
            Comprueba que puedes evaluar el capítulo sin conflicto de interés.
            Si participaste en su autoría o existe un conflicto, avisa a la
            coordinación antes de continuar.
          </li>
          <li>
            El PDF puede incluir los nombres de los autores. Trabaja de forma
            independiente y mantén el capítulo en confidencialidad. Los demás
            revisores no verán tu identidad ni tu dictamen. Evita incluir datos
            que te identifiquen en tus observaciones.
          </li>
          <li>
            Evalúa el contenido, su claridad y su aplicación en México.
            Distingue el registro sanitario de la disponibilidad institucional.
            Antes de señalar una omisión, consulta las remisiones.
          </li>
          <li>
            Anota en la plataforma una observación por punto, con página,
            sección o figura. Para las correcciones clínicas incluye PMID, DOI o
            una fuente oficial. Conserva la estructura pedagógica y señala los
            problemas de diseño sin redibujar las figuras.
          </li>
          <li>
            Si recomiendas publicar con correcciones menores, especifica qué
            debe cambiar. Cuando los dictámenes solo requieran esos ajustes,
            coordinación verificará la versión corregida sin solicitar otra revisión.
          </li>
          <li>
            Completa los criterios editoriales y justifica tu decisión. Al
            confirmar, se generan el acta de la Universidad de Guadalajara con
            tu firma y el dictamen de Comunicación Científica.
          </li>
        </ol>
        <div className="flex flex-wrap items-center gap-4 pt-2">
          {continuar}
          <span className="text-sm text-ink-600">
            Puedes volver a esta guía desde el menú.
          </span>
        </div>
      </section>
    </article>
  );
}
