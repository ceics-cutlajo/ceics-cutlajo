"use client";

/**
 * Firma del revisor: elige una foto, el navegador le quita el fondo y la
 * recorta, se ve cómo quedará al final del acta y, con su autorización, se
 * guarda. La foto original nunca sale de su equipo: solo se envía el trazo ya
 * limpio.
 */
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { subirFirmaAction } from "@/lib/libro/perfil-actions";
import {
  FIRMA_ALTO_MAX,
  FIRMA_ANCHO_MAX,
  LIMITE_FIRMA_BYTES,
} from "@/lib/libro/constantes";
import { limpiarFirma } from "@/lib/libro/firma-imagen";
import { fechaCorta } from "@/lib/libro/fechas";
import { ajustarEnCaja } from "@/lib/libro/reglas";
import { RUTA_LIBRO } from "@/lib/libro/rutas";
import { Aviso } from "@/components/ui/aviso";
import { Spinner } from "@/components/ui/spinner";
import { useToast } from "@/components/ui/toast";

/** Lado mayor con que se analiza la foto (suficiente y rápido en un celular). */
const LADO_TRABAJO = 1600;

function lienzo(ancho: number, alto: number): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = ancho;
  c.height = alto;
  return c;
}

async function prepararFirma(
  archivo: File,
): Promise<{ ok: true; blob: Blob } | { ok: false; error: string }> {
  let foto: ImageBitmap;
  try {
    // Respeta el giro con que el teléfono guardó la foto.
    foto = await createImageBitmap(archivo, { imageOrientation: "from-image" });
  } catch {
    return {
      ok: false,
      error: "No se pudo leer la imagen. Usa una foto en formato JPG o PNG.",
    };
  }
  const escala = Math.min(1, LADO_TRABAJO / Math.max(foto.width, foto.height));
  const w = Math.max(1, Math.round(foto.width * escala));
  const h = Math.max(1, Math.round(foto.height * escala));
  const trabajo = lienzo(w, h);
  const ctx = trabajo.getContext("2d", { willReadFrequently: true });
  if (!ctx) return { ok: false, error: "Este navegador no puede procesar la imagen." };
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(foto, 0, 0, w, h);
  foto.close();

  const pixeles = ctx.getImageData(0, 0, w, h);
  const limpia = limpiarFirma({ datos: pixeles.data, ancho: w, alto: h });
  if (!limpia) {
    return {
      ok: false,
      error:
        "No se distingue una firma en la foto. Firma con tinta negra o azul sobre una hoja blanca, con buena luz, y toma la foto de cerca.",
    };
  }

  const recorte = lienzo(limpia.ancho, limpia.alto);
  const salida = new ImageData(limpia.ancho, limpia.alto);
  salida.data.set(limpia.datos);
  recorte.getContext("2d")!.putImageData(salida, 0, 0);

  // Se reduce hasta caber en las medidas y el peso que admite el acta.
  const caja = ajustarEnCaja(limpia.ancho, limpia.alto, FIRMA_ANCHO_MAX, FIRMA_ALTO_MAX);
  let factor = Math.min(1, caja.ancho / limpia.ancho);
  for (let intento = 0; intento < 6; intento++) {
    const aw = Math.min(FIRMA_ANCHO_MAX, Math.max(40, Math.round(limpia.ancho * factor)));
    const ah = Math.min(FIRMA_ALTO_MAX, Math.max(20, Math.round(limpia.alto * factor)));
    const final = lienzo(aw, ah);
    const c2 = final.getContext("2d")!;
    c2.imageSmoothingQuality = "high";
    c2.drawImage(recorte, 0, 0, aw, ah);
    const blob = await new Promise<Blob | null>((resolver) =>
      final.toBlob(resolver, "image/png"),
    );
    if (blob && blob.size <= LIMITE_FIRMA_BYTES) return { ok: true, blob };
    factor *= 0.75;
  }
  return {
    ok: false,
    error: "La imagen quedó demasiado pesada. Toma la foto más de cerca, solo de la firma.",
  };
}

/** Cómo se verá al final del acta. */
export function VistaActa({
  src,
  nombre,
  codigoUdg,
  onLoad,
  onError,
}: {
  src: string | null;
  nombre: string;
  codigoUdg: string;
  onLoad?: () => void;
  onError?: () => void;
}) {
  return (
    <div className="rounded-md border border-ink-200 bg-white px-6 pb-5 pt-4 text-center">
      <div className="flex h-28 items-end justify-center">
        {src ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={src} alt="Tu firma" onLoad={onLoad} onError={onError} className="max-h-28 max-w-full object-contain" />
        ) : (
          <span className="pb-3 text-sm text-ink-400">Aquí irá tu firma</span>
        )}
      </div>
      <div className="mx-auto mt-1 w-64 max-w-full border-t border-ink-800" />
      <p className="mt-2 text-sm font-semibold text-ink-900">{nombre}</p>
      <p className="text-xs text-ink-600">Revisor(a) par</p>
      <p className="text-xs text-ink-600">Código UDG: {codigoUdg}</p>
    </div>
  );
}

export function EditorFirma({
  nombre,
  codigoUdg,
  firmaActualizadaAt,
  vistaVigente,
}: {
  nombre: string;
  codigoUdg: string;
  /** Cuándo se guardó la firma vigente; `null` si aún no hay. */
  firmaActualizadaAt: string | null;
  /** En el capítulo se puede cambiar de foto sin salir del borrador. */
  vistaVigente?: (cambiarFoto: () => void) => React.ReactNode;
}) {
  const toast = useToast();
  const entrada = useRef<HTMLInputElement>(null);
  const [nueva, setNueva] = useState<{ blob: Blob; url: string } | null>(null);
  const [procesando, setProcesando] = useState(false);
  const [guardando, setGuardando] = useState(false);
  const [consiente, setConsiente] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Libera la vista previa cuando se cambia o se abandona la pantalla.
  useEffect(() => {
    return () => {
      if (nueva) URL.revokeObjectURL(nueva.url);
    };
  }, [nueva]);

  async function elegir(e: React.ChangeEvent<HTMLInputElement>) {
    const archivo = e.target.files?.[0];
    e.target.value = "";
    if (!archivo) return;
    setError(null);
    setProcesando(true);
    const r = await prepararFirma(archivo);
    setProcesando(false);
    if (!r.ok) {
      setError(r.error);
      return;
    }
    setConsiente(false);
    setNueva({ blob: r.blob, url: URL.createObjectURL(r.blob) });
  }

  async function guardar() {
    if (!nueva) return;
    setGuardando(true);
    setError(null);
    const datos = new FormData();
    datos.set("firma", nueva.blob, "firma.png");
    datos.set("consentimiento", consiente ? "si" : "no");
    const r = await subirFirmaAction(datos).catch(() => ({
      ok: false as const,
      error: "No se pudo guardar la firma. Comprueba tu conexión e inténtalo de nuevo.",
    }));
    setGuardando(false);
    if (r.ok) {
      setNueva(null);
      toast.exito("Firma guardada", "Se incorporará al final de tus actas.");
    } else {
      setError(r.error);
    }
  }

  const vigente = firmaActualizadaAt
    ? `${RUTA_LIBRO}/archivo/firma?t=${encodeURIComponent(firmaActualizadaAt)}`
    : null;

  const selector = (
    <input
      ref={entrada}
      type="file"
      accept="image/*"
      hidden
      aria-label="Foto de la firma"
      onChange={elegir}
      disabled={procesando || guardando}
    />
  );

  if (vistaVigente && !nueva) {
    return (
      <>
        {selector}
        {error && <Aviso tono="error">{error}</Aviso>}
        {procesando ? (
          <p role="status">Preparando la imagen…</p>
        ) : (
          vistaVigente(() => entrada.current?.click())
        )}
      </>
    );
  }

  return (
    <section className={vistaVigente ? "space-y-4" : "card space-y-5 p-6"}>
      <div>
        <h2 className="font-display text-lg font-semibold text-ink-900">Mi firma</h2>
        <p className="mt-0.5 text-sm leading-relaxed text-ink-500">
          Firma con tinta negra o azul sobre una hoja blanca, tómale una foto
          de cerca con buena luz y súbela. Aquí se le quita el fondo y se
          recorta; solo se guarda el trazo.
        </p>
      </div>

      {error && <Aviso tono="error">{error}</Aviso>}

      <div className={vistaVigente ? "space-y-4" : "grid grid-cols-1 gap-5 md:grid-cols-2"}>
        <div>
          <p className="mb-2 text-xs uppercase tracking-wider text-ink-500">
            {nueva
              ? "Vista previa de la firma nueva"
              : vigente
                ? `Firma vigente (guardada el ${fechaCorta(firmaActualizadaAt!)})`
                : "Vista previa"}
          </p>
          <VistaActa src={nueva?.url ?? vigente} nombre={nombre} codigoUdg={codigoUdg} />
        </div>

        <div className="space-y-4">
          {selector}
          {nueva ? (
            <>
              <label className="flex items-start gap-3 text-sm leading-relaxed text-ink-700">
                <input
                  type="checkbox"
                  checked={consiente}
                  onChange={(e) => setConsiente(e.target.checked)}
                  className="mt-1 h-4 w-4 shrink-0 accent-[var(--accent)]"
                />
                <span>
                  Autorizo que esta imagen de mi firma se incorpore a las actas
                  de revisión por pares que yo emita en esta plataforma. Se
                  guarda en un almacén privado y no se usa para nada más.
                </span>
              </label>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={guardar}
                  disabled={!consiente || guardando || procesando}
                  aria-busy={guardando}
                  className="btn-primary"
                >
                  {guardando && <Spinner />}
                  {guardando ? "Guardando…" : "Guardar esta firma"}
                </button>
                <button
                  type="button"
                  onClick={() => entrada.current?.click()}
                  disabled={guardando || procesando}
                  className="btn-secondary"
                >
                  Elegir otra foto
                </button>
                <button
                  type="button"
                  onClick={() => { setNueva(null); setError(null); }}
                  disabled={guardando || procesando}
                  className="btn-ghost"
                >
                  Cancelar
                </button>
              </div>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => entrada.current?.click()}
                disabled={procesando}
                aria-busy={procesando}
                className={vigente ? "btn-secondary" : "btn-primary"}
              >
                {procesando && <Spinner />}
                {procesando
                  ? "Preparando la imagen…"
                  : vigente
                    ? "Cambiar mi firma"
                    : "Elegir la foto de mi firma"}
              </button>
              {vigente && (
                <Aviso tono="exito" compacto>
                  Tu firma está lista.{" "}
                  <Link href={RUTA_LIBRO} className="font-semibold underline">
                    Ir a mis capítulos
                  </Link>
                </Aviso>
              )}
            </>
          )}
        </div>
      </div>
    </section>
  );
}
