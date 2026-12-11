/**
 * Texto libre → texto que el acta en PDF sí puede imprimir.
 *
 * El acta se dibuja con las tipografías incorporadas de PDF (Times), que solo
 * conocen el juego de caracteres WinAnsi: letras latinas con acentos y poco
 * más. Un «≥» escrito en una observación tumbaba la emisión completa
 * («WinAnsi cannot encode "≥"»). Se resuelve en tres capas:
 *
 *   1. `normalizarTextoActa` — equivalencias que no cambian el sentido:
 *      espacios y guiones tipográficos, caracteres invisibles, ligaduras y
 *      acentos descompuestos que llegan al copiar de un PDF, subíndices.
 *   2. `segmentarPorFuente` — lo que Times no tiene se dibuja con otra de las
 *      tipografías incorporadas (Symbol: ≥ ≤ ≠ μ α β Δ → …; ZapfDingbats: ✓ ✗).
 *   3. `caracteresNoImprimibles` — lo que ninguna tiene (emojis, otros
 *      alfabetos) se detecta ANTES de dibujar, para decirle a quien firma qué
 *      carácter sobra en lugar de un error técnico.
 *
 * Módulo puro: no importa pdf-lib. Quien lo usa le dice qué puede dibujar
 * cada tipografía, en orden de preferencia.
 */

/** ¿Puede esta tipografía dibujar el carácter con ese código Unicode? */
export type Cabe = (codigo: number) => boolean;

/** Trozo de una línea que se dibuja con una sola tipografía (`fuente` = índice). */
export type Tramo = { texto: string; fuente: number };

export type CaracterNoImprimible = {
  caracter: string;
  /** Código Unicode, p. ej. "U+1F600". */
  codigo: string;
  /** Fragmento del texto donde aparece por primera vez. */
  contexto: string;
};

const SUPERINDICES: Record<string, string> = {
  "⁰": "0", "¹": "1", "²": "2", "³": "3", "⁴": "4", "⁵": "5", "⁶": "6",
  "⁷": "7", "⁸": "8", "⁹": "9", "⁺": "+", "⁻": "-", "⁼": "=", "⁽": "(",
  "⁾": ")", "ⁿ": "n", "ⁱ": "i",
};

const SUBINDICES: Record<string, string> = {
  "₀": "0", "₁": "1", "₂": "2", "₃": "3", "₄": "4", "₅": "5", "₆": "6",
  "₇": "7", "₈": "8", "₉": "9", "₊": "+", "₋": "-", "₌": "=", "₍": "(",
  "₎": ")", "ₐ": "a", "ₑ": "e", "ₒ": "o", "ₓ": "x", "ₕ": "h", "ₖ": "k",
  "ₗ": "l", "ₘ": "m", "ₙ": "n", "ₚ": "p", "ₛ": "s", "ₜ": "t",
};

/** Caracteres sueltos con un equivalente imprimible que no altera el sentido. */
const EQUIVALENCIAS: Record<string, string> = {
  // Comparaciones con variantes tipográficas → la forma que sí existe
  "⩾": "≥", "≧": "≥", "⩽": "≤", "≦": "≤", "≪": "<<", "≫": ">>",
  "∶": ":", "∕": "/", "∙": "·",
  // Guiones
  "‐": "-", "‑": "-", "‒": "-", "⁃": "-", "―": "—",
  // Apóstrofos de teclado fonético
  "ʼ": "'", "ʹ": "'", "ˈ": "'",
  // Ligaduras que deja el copiar y pegar desde un PDF
  "ﬀ": "ff", "ﬁ": "fi", "ﬂ": "fl", "ﬃ": "ffi", "ﬄ": "ffl", "ﬅ": "st", "ﬆ": "st",
  // Unidades y abreviaturas de un solo carácter
  "℃": "°C", "℉": "°F", "№": "No.", "℮": "e",
  // Fracciones sin equivalente en WinAnsi (½ ¼ ¾ sí existen)
  "⅓": "1/3", "⅔": "2/3", "⅕": "1/5", "⅖": "2/5", "⅗": "3/5", "⅘": "4/5",
  "⅙": "1/6", "⅚": "5/6", "⅛": "1/8", "⅜": "3/8", "⅝": "5/8", "⅞": "7/8",
  // Números romanos de un solo carácter
  "Ⅰ": "I", "Ⅱ": "II", "Ⅲ": "III", "Ⅳ": "IV", "Ⅴ": "V", "Ⅵ": "VI",
  "Ⅶ": "VII", "Ⅷ": "VIII", "Ⅸ": "IX", "Ⅹ": "X", "Ⅺ": "XI", "Ⅻ": "XII",
  "ⅰ": "i", "ⅱ": "ii", "ⅲ": "iii", "ⅳ": "iv", "ⅴ": "v", "ⅵ": "vi",
  "ⅶ": "vii", "ⅷ": "viii", "ⅸ": "ix", "ⅹ": "x", "ⅺ": "xi", "ⅻ": "xii",
  // Viñetas: variantes tipográficas y las de Word (zona de uso privado)
  "‣": "•", "◦": "•", "▪": "•", "▫": "•", "⁌": "•", "⁍": "•",
  "\uf0b7": "•", "\uf0a7": "•", "\uf0d8": "•", "\uf0fc": "✓",
};

const RE_EQUIVALENCIAS = new RegExp(
  `[${Object.keys(EQUIVALENCIAS).join("")}]`,
  "g",
);
const RE_SUPERINDICES = new RegExp(
  `[${Object.keys(SUPERINDICES).join("")}]+`,
  "g",
);
const RE_SUBINDICES = new RegExp(`[${Object.keys(SUBINDICES).join("")}]`, "g");

/**
 * Deja el texto en una forma que las tipografías del acta pueden dibujar, sin
 * cambiar lo que dice. Conserva los saltos de línea (`\n`): el ajuste de
 * párrafos los usa para respetar los que escribió la persona.
 */
export function normalizarTextoActa(s: string): string {
  return (
    s
      // Acentos descompuestos (o + ´ suelto) → la letra acentuada de siempre
      .normalize("NFC")
      .replace(/\r\n?|[\u2028\u2029]/g, "\n")
      // Comportamiento histórico del acta: comillas rectas y guion simple
      .replace(/[‘’‚‛]/g, "'")
      .replace(/[“”„‟]/g, '"')
      .replace(/…/g, "...")
      .replace(/–/g, "-")
      // Espacios de cualquier ancho, de no separación y tabuladores
      .replace(/[\t\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]/g, " ")
      // Invisibles: guion opcional, espacios de ancho cero, marcas de dirección
      .replace(/[\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u2064\ufe0e\ufe0f\ufeff]/g, "")
      // Caracteres de control restantes (el salto de línea se conserva)
      .replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/g, " ")
      .replace(RE_EQUIVALENCIAS, (c) => EQUIVALENCIAS[c] ?? c)
      // 10⁻⁶ → 10^-6. Los superíndices ¹ ² ³ sí existen en la tipografía: un
      // grupo formado solo por ellos (m², mm³) se deja como está.
      .replace(RE_SUPERINDICES, (grupo) =>
        /^[¹²³]+$/.test(grupo)
          ? grupo
          : "^" + Array.from(grupo, (c) => SUPERINDICES[c] ?? c).join(""),
      )
      // CO₂ → CO2
      .replace(RE_SUBINDICES, (c) => SUBINDICES[c] ?? c)
  );
}

/**
 * Parte UNA línea ya normalizada en tramos, cada uno con la primera tipografía
 * (en el orden de `fuentes`) que puede dibujar sus caracteres. Lanza si algún
 * carácter no cabe en ninguna: la validación previa debió detectarlo.
 */
export function segmentarPorFuente(texto: string, fuentes: readonly Cabe[]): Tramo[] {
  const tramos: Tramo[] = [];
  for (const caracter of texto) {
    const codigo = caracter.codePointAt(0)!;
    const fuente = fuentes.findIndex((cabe) => cabe(codigo));
    if (fuente === -1) {
      throw new Error(
        mensajeNoImprimibles([
          { caracter, codigo: codigoUnicode(codigo), contexto: contextoDe(texto, caracter) },
        ]),
      );
    }
    const ultimo = tramos[tramos.length - 1];
    if (ultimo && ultimo.fuente === fuente) ultimo.texto += caracter;
    else tramos.push({ texto: caracter, fuente });
  }
  return tramos;
}

/**
 * Caracteres que, aun después de normalizar, ninguna tipografía puede dibujar.
 * Uno por carácter distinto, con el fragmento donde aparece por primera vez.
 */
export function caracteresNoImprimibles(
  textos: Iterable<string>,
  fuentes: readonly Cabe[],
): CaracterNoImprimible[] {
  const hallados = new Map<string, CaracterNoImprimible>();
  for (const original of textos) {
    const texto = normalizarTextoActa(original);
    for (const caracter of texto) {
      if (caracter === "\n" || hallados.has(caracter)) continue;
      const codigo = caracter.codePointAt(0)!;
      if (fuentes.some((cabe) => cabe(codigo))) continue;
      hallados.set(caracter, {
        caracter,
        codigo: codigoUnicode(codigo),
        contexto: contextoDe(texto, caracter),
      });
    }
  }
  return Array.from(hallados.values());
}

/** Mensaje para quien firma el acta: qué carácter sobra y dónde está. */
export function mensajeNoImprimibles(lista: CaracterNoImprimible[]): string {
  const MAX = 5;
  const detalle = lista
    .slice(0, MAX)
    .map((c) => `«${c.caracter}» (en «${c.contexto}»)`)
    .join(", ");
  const resto = lista.length > MAX ? ` y ${lista.length - MAX} más` : "";
  return lista.length === 1
    ? `el texto contiene un carácter que el acta no puede imprimir: ${detalle}. Sustitúyelo por texto y vuelve a emitir.`
    : `el texto contiene caracteres que el acta no puede imprimir: ${detalle}${resto}. Sustitúyelos por texto y vuelve a emitir.`;
}

/** Todas las cadenas de texto dentro de un valor (objetos y listas anidados). */
export function recolectarTextos(valor: unknown): string[] {
  if (typeof valor === "string") return [valor];
  if (Array.isArray(valor)) return valor.flatMap(recolectarTextos);
  if (valor && typeof valor === "object") {
    return Object.values(valor as Record<string, unknown>).flatMap(recolectarTextos);
  }
  return [];
}

function codigoUnicode(codigo: number): string {
  return "U+" + codigo.toString(16).toUpperCase().padStart(4, "0");
}

/** Unas palabras alrededor del carácter, en una sola línea, para ubicarlo. */
function contextoDe(texto: string, caracter: string): string {
  const RADIO = 18;
  const letras = Array.from(texto);
  const i = letras.indexOf(caracter);
  const desde = Math.max(0, i - RADIO);
  const hasta = Math.min(letras.length, i + 1 + RADIO);
  return (
    (desde > 0 ? "…" : "") +
    letras.slice(desde, hasta).join("").replace(/\s+/g, " ").trim() +
    (hasta < letras.length ? "…" : "")
  );
}
