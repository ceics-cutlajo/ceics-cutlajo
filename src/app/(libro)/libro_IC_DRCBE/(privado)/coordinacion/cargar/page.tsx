import { PageHeader } from "@/components/layout/PageHeader";
import { listarCapitulos } from "@/lib/libro/queries";
import { exigirCoordinador } from "@/lib/libro/sesion";
import { Cargador } from "./cargador";

/** Carga de los PDF de los capítulos, varios a la vez. */
export default async function CargarCapitulosPage() {
  await exigirCoordinador();
  const capitulos = await listarCapitulos();

  return (
    <div className="space-y-6">
      <PageHeader
        variant="navy"
        eyebrow="Coordinación"
        title="Cargar capítulos"
        description="Elige los PDF (pueden ser todos a la vez). El número y el título se toman del nombre de cada archivo y puedes corregirlos antes de cargar."
      />
      <Cargador
        existentes={capitulos.map((c) => ({
          numero: c.numero,
          titulo: c.titulo,
          versiones: c.totalVersiones,
        }))}
      />
    </div>
  );
}
