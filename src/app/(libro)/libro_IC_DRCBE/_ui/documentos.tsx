import { Download, FileText } from "lucide-react";
import { RUTA_LIBRO } from "@/lib/libro/rutas";

export function Documentos({
  id,
  folio,
  editorial,
  constancia = false,
  compacto = false,
}: {
  id: string;
  folio: string;
  editorial: boolean;
  constancia?: boolean;
  compacto?: boolean;
}) {
  const ruta = RUTA_LIBRO + "/archivo/acta/" + id;
  return (
    <div className="flex flex-wrap items-center gap-2">
      {(editorial ? ["UDG", "CC"] : ["UDG"]).map((tipo) => {
        const cc = tipo === "CC";
        const url = ruta + (cc ? "?tipo=editorial" : "");
        const nombre = cc ? "Dictamen editorial" : "Acta UDG " + folio;
        return (
          <div key={tipo} className="flex flex-wrap items-center gap-1">
            <a
              href={url}
              className={
                compacto
                  ? "inline-flex items-center gap-1 text-xs font-semibold text-[var(--accent)] hover:underline"
                  : cc
                    ? "btn-secondary"
                    : "btn-primary"
              }
              target="_blank"
              rel="noopener"
            >
              <FileText size={compacto ? 13 : 16} aria-hidden="true" />
              {compacto && cc ? "Dictamen CC" : nombre}
            </a>
            {!compacto && (
              <a
                href={url + (cc ? "&" : "?") + "descargar=1"}
                aria-label={"Descargar " + nombre}
                title={"Descargar " + nombre}
                className="btn-secondary"
              >
                <Download size={16} aria-hidden="true" />
                <span className="sr-only">Descargar {nombre}</span>
              </a>
            )}
          </div>
        );
      })}
      {constancia && (
        <a
          href={ruta + "?tipo=constancia&descargar=1"}
          className={compacto ? "inline-flex items-center gap-1 text-xs font-semibold text-[var(--accent)] hover:underline" : "btn-secondary"}
        >
          <Download size={compacto ? 13 : 16} aria-hidden="true" />
          Descargar constancia
        </a>
      )}
    </div>
  );
}
