"use client";

/**
 * Carga masiva de capítulos. Cada archivo se convierte en un renglón con su
 * número y su título (tomados del nombre, editables); al confirmar se cargan
 * uno tras otro y cada renglón muestra cómo le fue.
 */
import Link from "next/link";
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, FileUp, Trash2, XCircle } from "lucide-react";
import { NUMERO_CAPITULO_PRUEBA } from "@/lib/libro/constantes";
import { tamanoLegible } from "@/lib/libro/fechas";
import { parsearNumeroCapitulo } from "@/lib/libro/reglas";
import { RUTA_LIBRO } from "@/lib/libro/rutas";
import { Aviso } from "@/components/ui/aviso";
import { Spinner } from "@/components/ui/spinner";
import { useToast } from "@/components/ui/toast";
import { parecePdf, subirPdfCapitulo } from "../../../_ui/subir-pdf";

type Existente = { numero: number; titulo: string; versiones: number };

type Renglon = {
  clave: string;
  archivo: File;
  numero: string;
  titulo: string;
  estado: "lista" | "subiendo" | "ok" | "error";
  mensaje?: string;
};

function numeroValido(texto: string): number | null {
  if (!/^\d{1,3}$/.test(texto.trim())) return null;
  return parseInt(texto, 10);
}

export function Cargador({ existentes }: { existentes: Existente[] }) {
  const toast = useToast();
  const router = useRouter();
  const entrada = useRef<HTMLInputElement>(null);
  const [renglones, setRenglones] = useState<Renglon[]>([]);
  const [cargando, setCargando] = useState(false);
  const [sobre, setSobre] = useState(false);
  const [rechazados, setRechazados] = useState<string[]>([]);

  const existentePorNumero = new Map(existentes.map((e) => [e.numero, e]));

  function agregar(archivos: FileList | File[]) {
    const lista = Array.from(archivos);
    const noPdf = lista.filter((a) => !parecePdf(a)).map((a) => a.name);
    setRechazados(noPdf);
    const nuevos = lista.filter(parecePdf).map((archivo): Renglon => {
      const leido = parsearNumeroCapitulo(archivo.name);
      const previo = leido ? existentePorNumero.get(leido.numero) : undefined;
      return {
        clave: `${archivo.name}-${archivo.size}-${archivo.lastModified}`,
        archivo,
        numero: leido ? String(leido.numero) : "",
        // Si el capítulo ya existe con título, se respeta el que tiene.
        titulo: previo?.titulo || leido?.titulo || "",
        estado: "lista",
      };
    });
    setRenglones((prev) => {
      const claves = new Set(prev.map((r) => r.clave));
      return [...prev, ...nuevos.filter((n) => !claves.has(n.clave))].sort(
        (a, b) => (numeroValido(a.numero) ?? 1000) - (numeroValido(b.numero) ?? 1000),
      );
    });
  }

  const editar = (clave: string, cambios: Partial<Renglon>) =>
    setRenglones((prev) =>
      prev.map((r) => (r.clave === clave ? { ...r, ...cambios } : r)),
    );

  // Problemas que impiden cargar un renglón.
  const pendientes = renglones.filter((r) => r.estado !== "ok");
  const cuenta = new Map<number, number>();
  for (const r of pendientes) {
    const n = numeroValido(r.numero);
    if (n !== null) cuenta.set(n, (cuenta.get(n) ?? 0) + 1);
  }
  const problema = (r: Renglon): string | null => {
    const n = numeroValido(r.numero);
    if (n === null) return "Escribe el número del capítulo.";
    if ((cuenta.get(n) ?? 0) > 1) return "Número repetido en esta carga.";
    return null;
  };
  const conProblema = pendientes.filter((r) => problema(r) !== null).length;

  async function cargarTodo() {
    setCargando(true);
    let bien = 0;
    let mal = 0;
    for (const r of renglones) {
      if (r.estado === "ok" || problema(r) !== null) continue;
      editar(r.clave, { estado: "subiendo", mensaje: undefined });
      const resultado = await subirPdfCapitulo({
        archivo: r.archivo,
        numero: numeroValido(r.numero)!,
        titulo: r.titulo,
      });
      if (resultado.ok) {
        bien++;
        editar(r.clave, {
          estado: "ok",
          mensaje: `Cargado como versión ${resultado.version}`,
        });
      } else {
        mal++;
        editar(r.clave, { estado: "error", mensaje: resultado.error });
      }
    }
    setCargando(false);
    if (bien > 0) {
      toast.exito(
        `${bien} ${bien === 1 ? "capítulo cargado" : "capítulos cargados"}`,
        mal > 0 ? `${mal} no se pudieron cargar; revisa la lista.` : undefined,
      );
      router.refresh();
    } else if (mal > 0) {
      toast.error("No se cargó ningún archivo", "Revisa el motivo en cada renglón.");
    }
  }

  const terminados = renglones.length > 0 && renglones.every((r) => r.estado === "ok");

  return (
    <div className="space-y-5">
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setSobre(true);
        }}
        onDragLeave={() => setSobre(false)}
        onDrop={(e) => {
          e.preventDefault();
          setSobre(false);
          if (!cargando) agregar(e.dataTransfer.files);
        }}
        className={`card flex flex-col items-center gap-3 border-2 border-dashed px-6 py-10 text-center transition-colors ${
          sobre ? "border-[var(--accent)] bg-accent/5" : "border-ink-200"
        }`}
      >
        <FileUp aria-hidden="true" size={32} className="text-ink-400" />
        <p className="text-sm text-ink-600">
          Arrastra aquí los PDF de los capítulos, o
        </p>
        <input
          ref={entrada}
          type="file"
          accept="application/pdf,.pdf"
          multiple
          className="sr-only"
          aria-label="PDF de los capítulos"
          onChange={(e) => {
            if (e.target.files) agregar(e.target.files);
            e.target.value = "";
          }}
        />
        <button
          type="button"
          onClick={() => entrada.current?.click()}
          disabled={cargando}
          className="btn-secondary"
        >
          Elegir archivos
        </button>
        <p className="text-xs text-ink-400">
          Solo PDF, hasta 50 MB cada uno. Ejemplos de nombre: «Cap 04 -
          Neumonías.pdf», «12_Sepsis.pdf».
        </p>
        <p className="text-xs text-ink-400">
          Para ensayar el flujo usa el número {NUMERO_CAPITULO_PRUEBA}: es el
          único capítulo que se puede eliminar después con todo y sus actas.
        </p>
      </div>

      {rechazados.length > 0 && (
        <Aviso tono="aviso" compacto>
          Se omitieron por no ser PDF: {rechazados.join(", ")}.
        </Aviso>
      )}

      {renglones.length > 0 && (
        <div className="card overflow-x-auto">
          <table className="w-full min-w-[46rem] text-left text-sm">
            <thead className="border-b border-ink-150 bg-ink-50 text-xs uppercase tracking-wider text-ink-500">
              <tr>
                <th scope="col" className="w-24 px-4 py-3 font-semibold">
                  Número
                </th>
                <th scope="col" className="px-4 py-3 font-semibold">
                  Título
                </th>
                <th scope="col" className="w-[30%] px-4 py-3 font-semibold">
                  Archivo
                </th>
                <th scope="col" className="w-12 px-2 py-3" />
              </tr>
            </thead>
            <tbody className="divide-y divide-ink-100">
              {renglones.map((r) => {
                const bloqueado = cargando || r.estado === "ok";
                const falla = r.estado === "ok" ? null : problema(r);
                const n = numeroValido(r.numero);
                const previo = n !== null ? existentePorNumero.get(n) : undefined;
                return (
                  <tr key={r.clave} className="align-top">
                    <td className="px-4 py-3">
                      <input
                        aria-label={`Número del capítulo de ${r.archivo.name}`}
                        value={r.numero}
                        inputMode="numeric"
                        maxLength={3}
                        disabled={bloqueado}
                        onChange={(e) => editar(r.clave, { numero: e.target.value })}
                        className={`input-field ${falla ? "border-bad" : ""}`}
                      />
                    </td>
                    <td className="px-4 py-3">
                      <input
                        aria-label={`Título del capítulo de ${r.archivo.name}`}
                        value={r.titulo}
                        maxLength={300}
                        disabled={bloqueado}
                        onChange={(e) => editar(r.clave, { titulo: e.target.value })}
                        className="input-field"
                      />
                      {falla && <p className="mt-1 text-xs text-bad">{falla}</p>}
                      {!falla && r.estado === "lista" && previo && previo.versiones > 0 && (
                        <p className="mt-1 text-xs text-warn">
                          El capítulo {previo.numero} ya tiene archivo: este se
                          agregará como versión {previo.versiones + 1}.
                        </p>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <p className="break-all text-ink-700">{r.archivo.name}</p>
                      <p className="text-xs text-ink-400">
                        {tamanoLegible(r.archivo.size)}
                      </p>
                      {r.estado === "subiendo" && (
                        <p className="mt-1 inline-flex items-center gap-1.5 text-xs text-info">
                          <Spinner className="h-3 w-3" /> Cargando…
                        </p>
                      )}
                      {r.estado === "ok" && (
                        <p className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-good">
                          <CheckCircle2 aria-hidden="true" size={14} /> {r.mensaje}
                        </p>
                      )}
                      {r.estado === "error" && (
                        <p className="mt-1 inline-flex items-start gap-1 text-xs text-bad">
                          <XCircle aria-hidden="true" size={14} className="mt-0.5 shrink-0" />
                          {r.mensaje}
                        </p>
                      )}
                    </td>
                    <td className="px-2 py-3 text-right">
                      {!bloqueado && (
                        <button
                          type="button"
                          aria-label={`Quitar ${r.archivo.name} de la lista`}
                          onClick={() =>
                            setRenglones((prev) => prev.filter((x) => x.clave !== r.clave))
                          }
                          className="rounded p-1.5 text-ink-400 transition-colors hover:bg-bad-soft hover:text-bad"
                        >
                          <Trash2 aria-hidden="true" size={16} />
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {renglones.length > 0 && (
        <div className="flex flex-wrap items-center gap-3">
          {terminados ? (
            <>
              <Link href={`${RUTA_LIBRO}/coordinacion/asignar`} className="btn-primary">
                Continuar: asignar revisores
              </Link>
              <button type="button" onClick={() => setRenglones([])} className="btn-secondary">
                Cargar más archivos
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={cargarTodo}
                disabled={cargando || pendientes.length === conProblema}
                aria-busy={cargando}
                className="btn-primary"
              >
                {cargando && <Spinner />}
                {cargando
                  ? "Cargando…"
                  : `Cargar ${pendientes.length - conProblema} ${
                      pendientes.length - conProblema === 1 ? "archivo" : "archivos"
                    }`}
              </button>
              {conProblema > 0 && (
                <span className="text-sm text-bad">
                  {conProblema} {conProblema === 1 ? "renglón necesita" : "renglones necesitan"}{" "}
                  corrección.
                </span>
              )}
              {cargando && (
                <span className="text-sm text-ink-500">
                  No cierres esta pestaña hasta que termine.
                </span>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
