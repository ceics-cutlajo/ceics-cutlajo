/**
 * Sello de los enlaces de acceso que envía la sección.
 *
 * El servicio de cuentas canjea cualquier enlace válido suyo, venga de donde
 * venga. La sección solo quiere canjear los que ELLA generó y envió al buzón
 * de la persona, así que les añade un sello que solo este servidor puede
 * calcular. Tiene dos partes:
 *
 *   1. la del enlace: `/confirmar` rechaza, sin consultar al servicio, todo
 *      enlace que no la traiga (los de otros trámites de la plataforma, o uno
 *      armado probando códigos);
 *   2. la de la cuenta: ata el enlace a la cuenta y al correo para los que se
 *      generó. Después de canjearlo se comprueba que la sesión abierta sea de
 *      esa cuenta y que la cuenta conserve ese correo; si no, la sesión se
 *      cierra y no se anota.
 *
 * NO es un archivo de acciones de servidor (no lleva "use server").
 */
import { createHmac, timingSafeEqual } from "node:crypto";

function llaveDelServidor(): string {
  const llave = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!llave) throw new Error("Falta SUPABASE_SERVICE_ROLE_KEY");
  return llave;
}

const calcular = (texto: string) =>
  createHmac("sha256", llaveDelServidor()).update(texto).digest("base64url");

const parteDelEnlace = (tokenHash: string) => calcular(`libro-enlace:${tokenHash}`);

const parteDeLaCuenta = (tokenHash: string, cuentaId: string, correo: string) =>
  calcular(
    `libro-enlace-cuenta:${tokenHash}:${cuentaId}:${correo.trim().toLowerCase()}`,
  );

function iguales(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** Las dos partes del sello, como viajan en el enlace (`k`). */
export function selloDeEnlace(
  tokenHash: string,
  cuentaId: string,
  correo: string,
): string {
  return `${parteDelEnlace(tokenHash)}.${parteDeLaCuenta(tokenHash, cuentaId, correo)}`;
}

function partes(sello: string): [string, string] | null {
  const p = sello.split(".");
  return p.length === 2 && p[0] && p[1] ? [p[0], p[1]] : null;
}

/** Antes de canjear: ¿este enlace lo generó la sección? */
export function selloPropio(tokenHash: string, sello: string): boolean {
  const p = partes(sello);
  return !!p && iguales(parteDelEnlace(tokenHash), p[0]);
}

/**
 * Después de canjear: ¿la sesión que se abrió es de la cuenta, y con el
 * correo, para los que la sección generó el enlace?
 */
export function selloDeLaCuenta(
  tokenHash: string,
  cuentaId: string,
  correo: string,
  sello: string,
): boolean {
  const p = partes(sello);
  return !!p && iguales(parteDeLaCuenta(tokenHash, cuentaId, correo), p[1]);
}
