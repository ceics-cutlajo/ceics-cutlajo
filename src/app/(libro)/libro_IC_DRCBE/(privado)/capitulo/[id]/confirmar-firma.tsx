"use client";

import { useEffect, useState } from "react";
import { Aviso } from "@/components/ui/aviso";
import { Spinner } from "@/components/ui/spinner";
import { RUTA_LIBRO } from "@/lib/libro/rutas";
import { VistaActa } from "../../mis-datos/editor-firma";

type Vista = { url: string; huella: string };

/** La imagen y su huella provienen de la misma respuesta privada. */
export function ConfirmarFirma({
  nombre,
  codigoUdg,
  cambiarFoto,
  confirmar,
  cancelar,
  emitiendo,
}: {
  nombre: string;
  codigoUdg: string;
  cambiarFoto: () => void;
  confirmar: (huella: string) => void;
  cancelar: () => void;
  emitiendo: boolean;
}) {
  const [vista, setVista] = useState<Vista | null>(null);
  const [visible, setVisible] = useState(false);
  const [fallo, setFallo] = useState(false);
  const [intento, setIntento] = useState(0);

  useEffect(() => {
    const control = new AbortController();
    let url: string | undefined;
    async function cargar() {
      const respuesta = await fetch(`${RUTA_LIBRO}/archivo/firma`, {
        cache: "no-store",
        signal: control.signal,
      });
      const huella = respuesta.headers.get("X-Firma-SHA256");
      if (!respuesta.ok || !huella || !/^[a-f0-9]{64}$/.test(huella)) {
        throw new Error("Firma no disponible");
      }
      const imagen = await respuesta.blob();
      if (control.signal.aborted) return;
      url = URL.createObjectURL(imagen);
      setVista({ url, huella });
    }
    cargar().catch(() => {
      if (!control.signal.aborted) setFallo(true);
    });
    return () => {
      control.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [intento]);

  const lista = vista && visible && !fallo && !emitiendo;
  return (
    <section className="space-y-3" aria-label="Firma del acta UDG">
      <p className="text-sm leading-relaxed text-ink-800">
        Esta es la firma que se incorporará a tu acta institucional. Verifica
        que sea correcta antes de continuar.
      </p>
      {fallo ? (
        <Aviso
          tono="error"
          acciones={
            <button
              type="button"
              className="btn-secondary"
              onClick={() => {
                setVista(null);
                setVisible(false);
                setFallo(false);
                setIntento((n) => n + 1);
              }}
            >
              Volver a intentar
            </button>
          }
        >
          No se pudo mostrar tu firma. Vuelve a intentarlo o cambia la imagen.
        </Aviso>
      ) : (
        <>
          {!visible && (
            <p role="status" className="text-sm">
              Cargando tu firma…
            </p>
          )}
          {vista && (
            <VistaActa
              src={vista.url}
              nombre={nombre}
              codigoUdg={codigoUdg}
              onLoad={() => setVisible(true)}
              onError={() => setFallo(true)}
            />
          )}
        </>
      )}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className="btn-secondary"
          onClick={cambiarFoto}
          disabled={emitiendo}
        >
          Cambiar mi firma
        </button>
        <button
          type="button"
          className="btn-primary"
          disabled={!lista}
          aria-busy={emitiendo}
          onClick={() => {
            if (lista && vista) confirmar(vista.huella);
          }}
        >
          {emitiendo && <Spinner />}
          {emitiendo ? "Generando documentos…" : "Confirmar y firmar"}
        </button>
        <button
          type="button"
          className="btn-ghost"
          onClick={cancelar}
          disabled={emitiendo}
        >
          Todavía no
        </button>
      </div>
    </section>
  );
}
