import { Suspense } from "react";
import { redirect } from "next/navigation";
import {
  obtenerKpisPresidencia,
  listarProtocolosAno,
} from "@/lib/protocolos/queries";
import {
  obtenerUsuarioActual,
  esMiembroComite,
  puedeEmitirDictamen,
} from "@/lib/auth/usuario-actual";
import { TableroPresidencia } from "@/components/protocolos/tablero-presidencia";
import { PageLoading } from "@/components/layout/page-loading";

export default async function PresidenciaPage() {
  const usuario = await obtenerUsuarioActual();
  if (!esMiembroComite(usuario.roles)) redirect("/dashboard");
  return (
    <Suspense fallback={<PageLoading title="Cargando tablero" />}>
      <DatosTablero
        puedeEmitir={puedeEmitirDictamen(usuario.roles)}
        esPresidente={usuario.roles.includes("presidente")}
      />
    </Suspense>
  );
}

async function DatosTablero({
  puedeEmitir,
  esPresidente,
}: {
  puedeEmitir: boolean;
  esPresidente: boolean;
}) {
  const [kpis, protocolos] = await Promise.all([
    obtenerKpisPresidencia(),
    listarProtocolosAno(),
  ]);
  const ahora = new Date();
  return (
    <TableroPresidencia
      kpis={kpis}
      protocolos={protocolos}
      puedeEmitir={puedeEmitir}
      esPresidente={esPresidente}
      anio={ahora.getFullYear()}
      inicioMes={new Date(ahora.getFullYear(), ahora.getMonth(), 1).getTime()}
      inicioAno={new Date(ahora.getFullYear(), 0, 1).getTime()}
      zonaHoraria={Intl.DateTimeFormat().resolvedOptions().timeZone}
    />
  );
}
