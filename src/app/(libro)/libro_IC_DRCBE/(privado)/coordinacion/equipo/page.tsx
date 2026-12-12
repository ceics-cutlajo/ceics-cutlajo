import { PageHeader } from "@/components/layout/PageHeader";
import { listarEquipo, obtenerConfigLibro } from "@/lib/libro/queries";
import { exigirCoordinador } from "@/lib/libro/sesion";
import { FormularioAjustes, PanelEquipo } from "./formularios-equipo";

/** Quién tiene acceso total, y los datos de la obra que van en las actas. */
export default async function EquipoPage() {
  const u = await exigirCoordinador();
  const [equipo, config] = await Promise.all([listarEquipo(), obtenerConfigLibro()]);

  return (
    <div className="space-y-6">
      <PageHeader
        variant="navy"
        eyebrow="Coordinación"
        title="Equipo y ajustes"
        description="Las personas del equipo (coordinadores, autores) ven todos los capítulos, revisiones y actas. Los revisores solo ven lo que se les asigna."
      />
      <PanelEquipo
        yo={u.email}
        equipo={equipo.map((e) => ({ email: e.email, nota: e.nota }))}
      />
      {config && <FormularioAjustes config={config} />}
    </div>
  );
}
