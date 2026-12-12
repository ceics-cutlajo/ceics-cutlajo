import type { Dictamen } from "./constantes";

export const GRUPOS_CC = [
  {
    titulo: "Observaciones cualitativas a la adecuación del contenido",
    preguntas: [
      [
        "referencias",
        "¿Son adecuadas, suficientes y actualizadas las referencias bibliográficas?",
      ],
      ["objetivos", "¿Son claros y explícitos los objetivos del trabajo?"],
    ],
  },
  {
    titulo: "Observaciones cuantitativas a la adecuación del contenido",
    preguntas: [
      [
        "material",
        "¿Es pertinente el material estadístico y visual (mapas, gráficas, esquemas, etc.)?",
      ],
      ["desarrollo", "¿Cuenta con introducción desarrollo y conclusión?"],
    ],
  },
  {
    titulo: "Organización, coherencia y exposición del contenido",
    preguntas: [
      [
        "estructura",
        "¿Es congruente y equilibrada la estructura formal del manuscrito?",
      ],
      ["coherencia", "¿Son coherentes y consistentes las secciones entre sí?"],
      [
        "relacion",
        "¿Existe relación entre el desarrollo del manuscrito con los objetivos planteados?",
      ],
      ["metodologia", "¿Sigue una metodología congruente con los objetivos?"],
    ],
  },
] as const;
export const PREGUNTAS_CC = GRUPOS_CC.flatMap((g) => [...g.preguntas]);
export const ABIERTAS_CC = [
  [
    "sinopsis",
    "Argumento / Sinopsis",
    "Resume el propósito del capítulo, su alcance y la decisión que ayuda a tomar.",
  ],
  [
    "meritos",
    "Méritos a destacar",
    "Indica qué aporta valor a la formación y en qué secciones se aprecia.",
  ],
  [
    "defectos",
    "Defectos a señalar",
    "Señala los problemas y su importancia. Si no identificaste defectos, indícalo.",
  ],
  [
    "sugerencias",
    "Sugerencias para mejorar la organización, coherencia y exposición del contenido",
    "Propón cambios concretos o explica por qué mantendrías la organización actual.",
  ],
  [
    "aporte",
    "¿Hace una aportación original a la disciplina?",
    "Fundamenta tu valoración y señala en qué consiste la aportación.",
  ],
  [
    "rigor",
    "¿Cuenta con rigor académico y fiabilidad en las conclusiones?",
    "Valora si las fuentes y los argumentos sustentan las conclusiones.",
  ],
  [
    "perjuicio",
    "¿Lesiona a alguna persona o entidad?",
    "Explica si identificas algún perjuicio o problema de confidencialidad.",
  ],
  [
    "recomendacion",
    "¿Aconseja su publicación? ¿Por qué?",
    "Justifica tu dictamen y, en su caso, las condiciones para publicar.",
  ],
] as const;
export type AbiertaCC = (typeof ABIERTAS_CC)[number][0];
export type CriterioCC = (typeof PREGUNTAS_CC)[number][0];
export type EvaluacionCC = {
  area: string;
  valor: number | null;
  criterios: Partial<Record<CriterioCC, boolean>>;
  textos: Partial<Record<AbiertaCC, string>>;
};
export const VALORES_CC = [5, 6, 7, 8, 9, 10] as const;
export const AREA_MAX = 80;
export const RESPUESTA_MAX = 4000;
export const DECISION_CC: Record<Dictamen, string> = {
  aprobado: "Publicable",
  aprobado_obs_menores: "Publicable con modificaciones",
  aprobado_obs_mayores: "Publicable con modificaciones",
  no_publicable: "No publicable",
};

export function normalizarCC(valor: unknown): EvaluacionCC {
  const v = valor as Partial<EvaluacionCC> | null;
  const criterios: EvaluacionCC["criterios"] = {};
  const textos: EvaluacionCC["textos"] = {};
  for (const [id] of PREGUNTAS_CC) {
    const r = v?.criterios?.[id];
    if (typeof r === "boolean") criterios[id] = r;
  }
  for (const [id] of ABIERTAS_CC) {
    const t = v?.textos?.[id];
    if (typeof t === "string") textos[id] = t.slice(0, RESPUESTA_MAX);
  }
  return {
    area:
      typeof v?.area === "string"
        ? v.area.replace(/[\r\n]+/g, " ").slice(0, AREA_MAX)
        : "Salud clínica",
    valor: VALORES_CC.find((n) => n === v?.valor) ?? null,
    criterios,
    textos,
  };
}

export function textosCC(cc: EvaluacionCC): string[] {
  return [cc.area, ...ABIERTAS_CC.map(([id]) => cc.textos[id] ?? "")];
}
export function faltaCC(cc: EvaluacionCC) {
  if (!cc.area.trim())
    return { campo: "area", mensaje: "Escribe el área o tema del capítulo." };
  if (!VALORES_CC.some((n) => cc.valor === n))
    return { campo: "valor", mensaje: "Elige el valor académico, de 5 a 10." };
  for (const [id, pregunta] of PREGUNTAS_CC) {
    if (typeof cc.criterios[id] !== "boolean")
      return { campo: id, mensaje: "Responde la pregunta «" + pregunta + "»." };
  }
  for (const [id, titulo] of ABIERTAS_CC) {
    if (!cc.textos[id]?.trim())
      return {
        campo: id,
        mensaje: "Falta completar «" + titulo + "» en el dictamen editorial.",
      };
  }
  return null;
}
export function tieneContenidoCC(cc: EvaluacionCC) {
  return (
    cc.valor !== null ||
    cc.area !== "Salud clínica" ||
    PREGUNTAS_CC.some(([id]) => typeof cc.criterios[id] === "boolean") ||
    ABIERTAS_CC.some(([id]) => !!cc.textos[id]?.trim())
  );
}
