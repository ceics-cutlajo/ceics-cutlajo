import { notFound, redirect } from "next/navigation";
import { obtenerProtocolo } from "@/lib/protocolos/queries";
import { ProtocoloWizard } from "./wizard";

// Desde aquí se envía el protocolo, y el envío manda los avisos al comité en
// fila (con pausa entre correos para respetar el límite del proveedor): se da
// margen para que termine.
export const maxDuration = 60;

export default async function EditarProtocoloPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ aviso?: string }>;
}) {
  const { id } = await params;
  const { aviso } = await searchParams;
  const datos = await obtenerProtocolo(id, { incluirEventos: false });
  if (!datos) notFound();

  if (!datos.esPropietario) redirect(`/protocolo/${id}`);
  if (
    datos.protocolo.estado !== "borrador" &&
    datos.protocolo.estado !== "observaciones" &&
    datos.protocolo.estado !== "aprobado_con_observaciones"
  ) {
    redirect(`/protocolo/${id}`);
  }

  // Si todavía está esperando la IA, llevarlo a la pantalla de procesando
  if (datos.protocolo.esperando_extraccion) {
    redirect(`/protocolo/${id}/procesando`);
  }

  return (
    <ProtocoloWizard
      protocolo={datos.protocolo}
      coInvestigadores={datos.coInvestigadores}
      documentos={datos.documentos}
      documentosHistorial={datos.documentosHistorial}
      extraccion={datos.extraccion}
      aviso={aviso ?? null}
    />
  );
}
