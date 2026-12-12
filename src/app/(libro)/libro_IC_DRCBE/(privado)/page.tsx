import { constanciasEmitidas } from "@/lib/libro/constancias";
import { Documentos } from "../_ui/documentos";
import Link from "next/link";
import { redirect } from "next/navigation";
import { FileText } from "lucide-react";
import { Aviso } from "@/components/ui/aviso";
import { PageHeader } from "@/components/layout/PageHeader";
import { listarMisCapitulos } from "@/lib/libro/queries";
import { RUTA_LIBRO } from "@/lib/libro/rutas";
import { obtenerUsuarioLibro, tienePerfil } from "@/lib/libro/sesion";
import { ChipDictamen, ChipEstado, ChipNeutro } from "../_ui/chips";

/** Portada del revisor: los capítulos que tiene asignados y en qué va cada uno. */
export default async function MisCapitulosPage() {
  const u = await obtenerUsuarioLibro();
  const capitulos = await listarMisCapitulos(u);

  // La coordinación sin capítulos propios va directo a su tablero; el revisor
  // que aún no captura sus datos empieza por ahí.
  if (u.esCoordinador && capitulos.length === 0) {
    redirect(`${RUTA_LIBRO}/coordinacion`);
  }
  if (!tienePerfil(u)) redirect(`${RUTA_LIBRO}/mis-datos`);

  const emitidas = await constanciasEmitidas(capitulos.flatMap(c => c.acta ? [c.acta.id] : []));
  const pendientes = capitulos.filter((c) => c.estado !== "emitida").length;

  return (
    <div className="space-y-6">
      <PageHeader
        variant="navy"
        eyebrow="Revisión por pares"
        title="Mis capítulos"
        description={
          capitulos.length === 0
            ? "Aquí aparecerán los capítulos que la coordinación te asigne."
            : pendientes === 0
              ? "Ya emitiste todas tus revisiones. Gracias por tu colaboración."
              : `Tienes ${pendientes} de ${capitulos.length} ${
                  capitulos.length === 1 ? "capítulo" : "capítulos"
                } por revisar.`
        }
      />

      {!u.perfil.firma_storage_path && (
        <div>
          <Aviso
            tono="aviso"
            titulo="Falta tu firma"
            acciones={
              <Link href={`${RUTA_LIBRO}/mis-datos`} className="btn-primary">
                Subir mi firma
              </Link>
            }
          >
            Puedes leer y escribir tus observaciones desde ahora; para emitir
            la revisión se necesita la imagen de tu firma, que irá al final de
            cada acta.
          </Aviso>
        </div>
      )}

      {capitulos.length === 0 ? (
        <div className="card px-6 py-10 text-center">
          <FileText aria-hidden="true" size={32} className="mx-auto text-ink-300" />
          <p className="mt-3 font-medium text-ink-800">
            Todavía no tienes capítulos asignados
          </p>
          <p className="mx-auto mt-1 max-w-md text-sm text-ink-500">
            La coordinación los asigna con tu correo institucional ({u.email}).
            Si esperabas ver alguno, avísale a quien te invitó.
          </p>
        </div>
      ) : (
        <ul className="cascada space-y-3">
          {capitulos.map(({ capitulo, estado, dictamen, acta }) => (
            <li
              key={capitulo.id}
              className="card flex flex-col gap-4 px-5 py-4 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="min-w-0">
                <p className="text-eyebrow uppercase text-ink-500">
                  Capítulo {capitulo.numero}
                </p>
                <p className="mt-0.5 font-display text-lg font-semibold leading-snug text-ink-900">
                  {capitulo.titulo || "Sin título"}
                </p>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <ChipEstado estado={estado} />
                  {dictamen && <ChipDictamen dictamen={dictamen} />}
                  {!capitulo.version && (
                    <ChipNeutro alerta>Archivo aún no disponible</ChipNeutro>
                  )}
                </div>
              </div>
              <div className="flex shrink-0 flex-wrap items-center gap-2">
                {acta && (
                  <Documentos
                    id={acta.id}
                    folio={acta.folio}
                    editorial={acta.editorial}
                    constancia={emitidas.has(acta.id)}
                    compacto
                  />
                )}
                <Link
                  href={`${RUTA_LIBRO}/capitulo/${capitulo.id}`}
                  className={estado === "emitida" ? "btn-secondary" : "btn-primary"}
                >
                  {estado === "emitida"
                    ? "Ver mi revisión"
                    : estado === "borrador"
                      ? "Continuar revisión"
                      : "Revisar"}
                </Link>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
