import { CheckCircle2, XCircle } from "lucide-react";
import { fechaLarga } from "@/lib/actas/formatos";
import { verificarConstancia } from "@/lib/libro/constancias";
import { Cotejar } from "./cotejar";

export const dynamic = "force-dynamic";
export const metadata = {
  title: "Verificación de constancia",
  robots: { index: false, follow: false },
};

export default async function VerificacionConstancia({
  params,
}: {
  params: Promise<{ codigo: string }>;
}) {
  const { codigo } = await params;
  const registro = await verificarConstancia(codigo.toLowerCase()).catch(() => undefined);
  const vigente = registro?.estado === "vigente";
  const Icono = vigente ? CheckCircle2 : XCircle;
  return (
    <div className="space-y-5">
      <p className="text-eyebrow uppercase text-ink-500">Revisión externa por pares</p>
      <div className="flex items-center gap-3">
        <Icono size={28} aria-hidden="true" className={vigente ? "text-good" : "text-bad"} />
        <h1 className="font-display text-2xl font-semibold text-ink-900">
          {registro === undefined
            ? "Consulta no disponible"
            : !registro
              ? "Constancia no encontrada"
              : vigente
                ? "Constancia vigente"
                : "Constancia anulada"}
        </h1>
      </div>
      {registro ? (
        <>
          <dl className="space-y-2 border-y border-ink-150 py-4 text-sm text-ink-800">
            <div className="flex justify-between">
              <dt>Folio</dt>
              <dd className="font-semibold">{registro.folio}</dd>
            </div>
            <div className="flex justify-between">
              <dt>Capítulo</dt>
              <dd>{registro.numero}</dd>
            </div>
            <div className="flex justify-between">
              <dt>Emisión</dt>
              <dd>{fechaLarga(registro.fecha)}</dd>
            </div>
          </dl>
          {vigente ? (
            <Cotejar sha256={registro.sha256} />
          ) : (
            <p>
              Esta constancia perdió vigencia al anularse el acta de revisión. Una nueva emisión
              tendrá otro folio.
            </p>
          )}
        </>
      ) : (
        <p className="text-sm text-ink-700">
          {registro === undefined
            ? "No se pudo consultar el registro. Intenta de nuevo más tarde."
            : "Comprueba que el código QR se haya leído completo. No se pudo acreditar este documento."}
        </p>
      )}
    </div>
  );
}
