"use client";

/**
 * Garantiza que la pantalla refleje el resultado de una acción.
 *
 * Qué resuelve (reproducido en local el 2026-12-10 con Next 16.2.6, también
 * con el código que ya estaba publicado): después de una acción de servidor
 * que revalida la página —o de un `router.refresh()`— el servidor envía el
 * contenido nuevo por partes. Cuando la página es grande (expediente del
 * comité, dictamen, asistente), React deja la actualización en espera de las
 * partes que faltan y, cuando llegan, no la retoma hasta que ocurre cualquier
 * otro cambio de estado. Efecto: el voto o el cierre de votación se guardaban,
 * pero la pantalla seguía igual hasta recargarla a mano.
 *
 * Cómo: cuando termina de descargarse una respuesta de datos de la propia
 * aplicación se provoca un cambio de estado mínimo (este componente no pinta
 * nada). Con eso React retoma la actualización pendiente y muestra el
 * contenido nuevo. Si no había nada pendiente, no tiene efecto visible.
 *
 * Cuándo retirarlo: al actualizar Next, si `scripts/flujo-fixture.mjs` + el
 * recorrido en navegador muestran que la página se actualiza sola sin este
 * componente (ADR-013 en la bitácora de decisiones del proyecto).
 */
import { useEffect, useState } from "react";

/** Reintentos tras cada descarga: inmediato y dos de respaldo. */
const REINTENTOS_MS = [0, 120, 600];

export function SincronizadorPantalla() {
  const [, setPulso] = useState(0);

  useEffect(() => {
    if (typeof PerformanceObserver === "undefined") return;

    const temporizadores = new Set<ReturnType<typeof setTimeout>>();
    const pulsar = () => {
      for (const ms of REINTENTOS_MS) {
        const t = setTimeout(() => {
          temporizadores.delete(t);
          setPulso((n) => n + 1);
        }, ms);
        temporizadores.add(t);
      }
    };

    const origen = window.location.origin;
    const observador = new PerformanceObserver((lista) => {
      // Solo descargas de datos de la plataforma (acciones, refrescos y
      // navegación); se ignoran imágenes, hojas de estilo y la analítica.
      const hayDatos = lista.getEntries().some((entrada) => {
        const recurso = entrada as PerformanceResourceTiming;
        return (
          recurso.initiatorType === "fetch" &&
          recurso.name.startsWith(origen) &&
          !recurso.name.includes("/_vercel/")
        );
      });
      if (hayDatos) pulsar();
    });

    try {
      observador.observe({ type: "resource" });
    } catch {
      return; // Navegador sin soporte: se conserva el comportamiento previo.
    }

    return () => {
      observador.disconnect();
      for (const t of temporizadores) clearTimeout(t);
      temporizadores.clear();
    };
  }, []);

  return null;
}
