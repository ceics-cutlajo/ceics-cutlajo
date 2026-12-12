import { CheckCircle2, XCircle } from "lucide-react";
import { fechaLarga } from "@/lib/actas/formatos";
import { DICTAMEN_ACTA, esDictamen } from "@/lib/libro/constantes";
import { obtenerActaPorHash } from "@/lib/libro/queries";

export const dynamic = "force-dynamic";

/**
 * Verificación pública de un acta de revisión por pares (a donde lleva el
 * código QR). Muestra solo lo indispensable para cotejar el documento; las
 * observaciones no se publican.
 */
export default async function VerificacionActaLibroPage({
  params,
}: {
  params: Promise<{ hash: string }>;
}) {
  const { hash } = await params;
  const acta = await obtenerActaPorHash(hash.trim().toLowerCase());
  const datos = acta?.datos ?? null;

  if (!acta || !datos || acta.estado === "en_proceso") {
    return (
      <div className="space-y-4">
        <div className="flex items-start gap-3">
          <XCircle aria-hidden="true" size={28} className="mt-0.5 shrink-0 text-bad" />
          <div>
            <h1 className="font-display text-2xl font-semibold text-ink-900">
              Folio no encontrado
            </h1>
            <p className="mt-2 text-sm leading-relaxed text-ink-600">
              No existe un acta de revisión por pares con este folio digital.
              Verifica que el código se haya leído completo.
            </p>
          </div>
        </div>
      </div>
    );
  }

  const vigente = acta.estado === "vigente";
  const fila = (etiqueta: string, valor: React.ReactNode) => (
    <div className="grid grid-cols-[8.5rem_1fr] gap-3 py-2.5 text-sm">
      <dt className="text-ink-500">{etiqueta}</dt>
      <dd className="font-medium text-ink-900">{valor}</dd>
    </div>
  );

  return (
    <div className="space-y-5">
      <div className="flex items-start gap-3">
        {vigente ? (
          <CheckCircle2 aria-hidden="true" size={28} className="mt-0.5 shrink-0 text-good" />
        ) : (
          <XCircle aria-hidden="true" size={28} className="mt-0.5 shrink-0 text-bad" />
        )}
        <div>
          <p className="text-eyebrow uppercase text-ink-500">
            Acta de revisión por pares
          </p>
          <h1 className="font-display text-2xl font-semibold text-ink-900">
            {vigente ? "Acta auténtica y vigente" : "Acta anulada"}
          </h1>
        </div>
      </div>

      {!vigente && (
        <p className="rounded-md border border-bad/30 bg-bad-soft px-4 py-3 text-sm leading-relaxed text-ink-800">
          Esta acta fue emitida por la plataforma pero después se anuló y ya no
          tiene validez. Si existe una versión posterior, tiene otro folio.
        </p>
      )}

      <dl className="divide-y divide-ink-100 border-y border-ink-150">
        {fila("Acta No.", acta.folio)}
        {fila("Fecha de emisión", fechaLarga(acta.fecha_emision))}
        {fila("Obra", datos.obra_titulo)}
        {fila(
          "Capítulo",
          `${datos.capitulo.numero}. ${datos.capitulo.titulo}`.trim(),
        )}
        {fila("Revisor(a) par", datos.revisor.nombre)}
        {fila(
          "Dictamen",
          esDictamen(datos.dictamen) ? DICTAMEN_ACTA[datos.dictamen] : "—",
        )}
        {fila("Folio digital", <span className="font-mono text-xs">{acta.hash_folio}</span>)}
      </dl>

      <p className="text-xs leading-relaxed text-ink-500">
        Los datos anteriores deben coincidir con los del documento que tienes a
        la vista. Departamento de Clínicas, División de Salud, Centro
        Universitario de Tlajomulco, Universidad de Guadalajara.
      </p>
    </div>
  );
}
