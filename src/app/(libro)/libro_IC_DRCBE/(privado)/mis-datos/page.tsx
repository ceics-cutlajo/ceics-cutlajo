import { PageHeader } from "@/components/layout/PageHeader";
import {
  nombrePerfilConGrado,
  obtenerUsuarioLibro,
} from "@/lib/libro/sesion";
import { EditorFirma } from "./editor-firma";
import { FormularioDatos } from "./formulario-datos";

/** Datos con que se firman las actas del revisor, y la imagen de su firma. */
export default async function MisDatosPage() {
  const u = await obtenerUsuarioLibro();
  const base = u.perfil ?? u.cuenta;

  return (
    <div className="space-y-6">
      <PageHeader
        variant="navy"
        eyebrow="Revisión por pares"
        title="Mis datos y firma"
        description={
          u.perfil
            ? "Así aparecerás al final de cada acta de revisión que emitas."
            : "Antes de empezar, captura los datos con que se firmarán tus actas de revisión."
        }
      />

      <FormularioDatos
        email={u.email}
        primeraVez={!u.perfil}
        inicial={{
          grado: u.perfil?.grado ?? "",
          nombre: base?.nombre ?? "",
          apellido_paterno: base?.apellido_paterno ?? "",
          apellido_materno: base?.apellido_materno ?? "",
          codigo_udg: base?.codigo_udg ?? "",
        }}
      />

      {u.perfil && (
        <EditorFirma
          nombre={nombrePerfilConGrado(u.perfil)}
          codigoUdg={u.perfil.codigo_udg}
          firmaActualizadaAt={
            u.perfil.firma_storage_path ? u.perfil.firma_actualizada_at : null
          }
        />
      )}
    </div>
  );
}
