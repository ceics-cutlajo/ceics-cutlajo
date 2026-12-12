import { createHash } from "node:crypto";

/** UUID v8 determinista. La clave primaria de libro_eventos protege del doble clic. */
export function idEvento(...partes: unknown[]) {
  const hex = createHash("sha256").update(JSON.stringify(partes)).digest("hex");
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    "8" + hex.slice(13, 16),
    "8" + hex.slice(17, 20),
    hex.slice(20, 32),
  ].join("-");
}
