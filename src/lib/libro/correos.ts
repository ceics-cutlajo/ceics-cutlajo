/** Dominios de la sección privada. No amplía el registro del CEICS. */
import { z } from "zod";
import { DOMINIOS_PERMITIDOS } from "../auth/dominios-udg";
import { correoSinAlias, normalizarCorreo } from "./reglas";

// Centros de la Red Universitaria (https://udg.mx/nuestra/presentacion).
// Ciénega y Costa también usan las formas cortas cuci y cuc.
const CENTROS = new Set(
  [
    "cuaad",
    "cucba",
    "cucea",
    "cucei",
    "cucs",
    "cucsh",
    "cualtos",
    "cuci",
    "cucienega",
    "cuc",
    "cucosta",
    "cucsur",
    "culagos",
    "cunorte",
    "cusur",
    "cuvalles",
    "cutonala",
    "cugdl",
    "cutlaquepaque",
    "cuchapala",
  ].map((centro) => centro + ".udg.mx"),
);

/** Se usa con correos previamente validados. Los dominios originales tienen prioridad. */
export function esCentroAdicional(email: string): boolean {
  const dominio = normalizarCorreo(email).split("@")[1];
  return CENTROS.has(dominio) && !DOMINIOS_PERMITIDOS.some((d) => d === dominio);
}

const correoInstitucional = z
  .string()
  .transform(normalizarCorreo)
  .pipe(z.string().max(254, "Correo demasiado largo").email("Correo inválido"))
  .refine(correoSinAlias, "Escribe tu correo institucional tal cual, sin «+etiqueta».");

function dominioUdg(email: string): boolean {
  return DOMINIOS_PERMITIDOS.some((d) => email.endsWith("@" + d)) || esCentroAdicional(email);
}

// La asignación de capítulos y las altas desde la interfaz siguen limitadas a la UDG.
const correoLibroSchema = correoInstitucional.refine(dominioUdg);

// Solo para el ingreso. Los externos requieren una fila exacta en libro_equipo
// al solicitar el enlace, canjearlo y usar la sesión. Nunca basta el dominio.
const DOMINIOS_COORDINACION = new Set(["arizona.edu", "hcg.gob.mx"]);
export const correoAccesoLibroSchema = correoInstitucional.refine(
  (email) => dominioUdg(email) || DOMINIOS_COORDINACION.has(email.split("@")[1]),
  "Escribe tu correo institucional autorizado con el dominio completo.",
);

export function esCorreoLibro(email: string): boolean {
  return correoLibroSchema.safeParse(email).success;
}
