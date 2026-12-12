"use client";

import { useState } from "react";

export function Cotejar({ sha256 }: { sha256: string }) {
  const [resultado, mostrar] = useState("");
  const [leyendo, esperar] = useState(false);
  return (
    <div className="space-y-3 text-sm leading-relaxed text-ink-700">
      <p>
        Compara el folio, el capítulo y la fecha con tu constancia. Para comprobar también el nombre
        y el resto del contenido, selecciona el PDF original. El archivo se analiza en tu
        dispositivo y permanece allí.
      </p>
      <label className="block font-semibold text-ink-900">
        Comprobar el PDF
        <input
          type="file"
          accept="application/pdf,.pdf"
          disabled={leyendo}
          className="mt-2 block w-full text-xs"
          onChange={async (ev) => {
            const pdf = ev.target.files?.[0];
            mostrar("");
            if (!pdf) return;
            if (pdf.size > 50 * 1024 * 1024) return mostrar("Selecciona un PDF de hasta 50 MB.");
            esperar(true);
            try {
              const bytes = await crypto.subtle.digest("SHA-256", await pdf.arrayBuffer());
              const huella = Array.from(new Uint8Array(bytes), (n) =>
                n.toString(16).padStart(2, "0"),
              ).join("");
              mostrar(
                huella === sha256
                  ? "El PDF coincide exactamente con la constancia emitida."
                  : "El archivo es diferente. Comprueba que sea el PDF original descargado de la plataforma.",
              );
            } catch {
              mostrar("No se pudo comprobar el archivo en este navegador.");
            } finally {
              esperar(false);
            }
          }}
        />
      </label>
      <p role="status" className="font-medium text-ink-900">
        {leyendo ? "Comprobando…" : resultado}
      </p>
    </div>
  );
}
