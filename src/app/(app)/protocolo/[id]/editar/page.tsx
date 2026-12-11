import { notFound, redirect } from "next/navigation";
import { obtenerProtocolo } from "@/lib/protocolos/queries";
import { ProtocoloWizard } from "./wizard";
import { obtenerContextoRonda } from "@/lib/reevaluacion/queries";
import { estaEnCorreccion, rondaEnPreparacion } from "@/lib/reevaluacion/reglas";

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

  // En corrección: observaciones del acta y respuestas del investigador, que
  // son obligatorias para enviar (requiere la migración 028).
  const contexto = estaEnCorreccion(datos.protocolo.estado)
    ? await obtenerContextoRonda(
        id,
        rondaEnPreparacion(datos.protocolo.estado, datos.protocolo.ronda_actual ?? 1),
      )
    : null;
  const observacionesPorResponder =
    contexto && contexto.disponible && contexto.observaciones.length > 0
      ? {
          oficio: contexto.actaPrevia?.numero_oficio ?? null,
          observaciones: contexto.observaciones,
          respuestas: contexto.respuestas.map((r) => ({
            numero: r.numero,
            respuesta: r.respuesta,
          })),
        }
      : null;

  return (
    <ProtocoloWizard
      protocolo={datos.protocolo}
      observacionesPorResponder={observacionesPorResponder}
      coInvestigadores={datos.coInvestigadores}
      documentos={datos.documentos}
      documentosHistorial={datos.documentosHistorial}
      extraccion={datos.extraccion}
      aviso={aviso ?? null}
    />
  );
}
