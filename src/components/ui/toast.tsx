"use client";

/**
 * Avisos flotantes ("toasts") de la plataforma.
 *
 * Confirman de inmediato que una acción terminó (voto emitido, acta emitida,
 * votación cerrada…). El proveedor se monta una sola vez en el layout de la
 * aplicación, así que el aviso sobrevive al refresco de datos y al cambio de
 * página que suele seguir a la acción.
 *
 * Uso en un componente de cliente:
 *   const toast = useToast();
 *   toast.exito("Tu voto quedó registrado", "Aprobar · 10 dic 2026, 6:42 p.m.");
 *
 * Los de éxito se ocultan solos; los de aviso tardan más y los de error se
 * quedan hasta que la persona los cierra. Siempre se pueden cerrar a mano.
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { AlertTriangle, CheckCircle2, X, XCircle } from "lucide-react";

type TonoToast = "exito" | "aviso" | "error";

type Toast = {
  id: number;
  tono: TonoToast;
  titulo: string;
  detalle?: string;
  saliendo: boolean;
};

export type ToastApi = {
  exito: (titulo: string, detalle?: string) => void;
  aviso: (titulo: string, detalle?: string) => void;
  error: (titulo: string, detalle?: string) => void;
};

const SIN_PROVEEDOR: ToastApi = {
  exito: () => {},
  aviso: () => {},
  error: () => {},
};

const ToastContext = createContext<ToastApi>(SIN_PROVEEDOR);

/** Milisegundos visibles por tono; null = hasta que se cierre a mano. */
const DURACION: Record<TonoToast, number | null> = {
  exito: 6000,
  aviso: 10000,
  error: null,
};
const SALIDA_MS = 180;
const MAX_VISIBLES = 4;

const ESTILO: Record<
  TonoToast,
  { borde: string; icono: string; Icono: React.ElementType }
> = {
  exito: { borde: "border-l-good", icono: "text-good", Icono: CheckCircle2 },
  aviso: { borde: "border-l-warn", icono: "text-warn", Icono: AlertTriangle },
  error: { borde: "border-l-bad", icono: "text-bad", Icono: XCircle },
};

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const siguienteId = useRef(1);
  const temporizadores = useRef(new Map<number, ReturnType<typeof setTimeout>>());

  const quitar = useCallback((id: number) => {
    const t = temporizadores.current.get(id);
    if (t) clearTimeout(t);
    temporizadores.current.delete(id);
    // Primero la animación de salida; después se retira del árbol.
    setToasts((prev) =>
      prev.map((x) => (x.id === id ? { ...x, saliendo: true } : x)),
    );
    setTimeout(() => {
      setToasts((prev) => prev.filter((x) => x.id !== id));
    }, SALIDA_MS);
  }, []);

  const mostrar = useCallback(
    (tono: TonoToast, titulo: string, detalle?: string) => {
      const id = siguienteId.current++;
      setToasts((prev) =>
        [...prev, { id, tono, titulo, detalle, saliendo: false }].slice(
          -MAX_VISIBLES,
        ),
      );
      const ms = DURACION[tono];
      if (ms != null) {
        temporizadores.current.set(
          id,
          setTimeout(() => quitar(id), ms),
        );
      }
    },
    [quitar],
  );

  useEffect(() => {
    const pendientes = temporizadores.current;
    return () => {
      for (const t of pendientes.values()) clearTimeout(t);
      pendientes.clear();
    };
  }, []);

  const api = useMemo<ToastApi>(
    () => ({
      exito: (titulo, detalle) => mostrar("exito", titulo, detalle),
      aviso: (titulo, detalle) => mostrar("aviso", titulo, detalle),
      error: (titulo, detalle) => mostrar("error", titulo, detalle),
    }),
    [mostrar],
  );

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div
        aria-label="Avisos"
        className="pointer-events-none fixed bottom-6 right-6 z-50 flex w-[min(calc(100vw-3rem),26rem)] flex-col gap-3"
      >
        {toasts.map((t) => {
          const e = ESTILO[t.tono];
          const Icono = e.Icono;
          return (
            <div
              key={t.id}
              role={t.tono === "error" ? "alert" : "status"}
              aria-live={t.tono === "error" ? "assertive" : "polite"}
              className={`pointer-events-auto flex items-start gap-3 rounded-md border border-l-4 border-ink-200 bg-white px-4 py-3 shadow-lg ${e.borde} ${
                t.saliendo ? "animate-toast-out" : "animate-toast-in"
              }`}
            >
              <Icono
                aria-hidden="true"
                size={20}
                className={`mt-0.5 shrink-0 ${e.icono}`}
              />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-ink-900">{t.titulo}</p>
                {t.detalle && (
                  <p className="mt-0.5 text-sm leading-relaxed text-ink-600">
                    {t.detalle}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => quitar(t.id)}
                aria-label="Cerrar aviso"
                className="-mr-1 shrink-0 rounded p-1 text-ink-400 transition-colors hover:bg-ink-100 hover:text-ink-700"
              >
                <X aria-hidden="true" size={16} />
              </button>
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastApi {
  return useContext(ToastContext);
}

/**
 * Muestra un aviso flotante una sola vez al montar. Sirve para confirmar una
 * acción que terminó con cambio de página (la página destino lo incluye cuando
 * la URL trae la marca de éxito). `clave` evita repetirlo si la persona
 * recarga la página en la misma pestaña.
 */
export function ToastAlMontar({
  clave,
  tono,
  titulo,
  detalle,
}: {
  clave: string;
  tono: TonoToast;
  titulo: string;
  detalle?: string;
}) {
  const toast = useToast();
  useEffect(() => {
    const k = `ceics-aviso:${clave}`;
    try {
      if (window.sessionStorage.getItem(k)) return;
      window.sessionStorage.setItem(k, "1");
    } catch {
      // Sin almacenamiento de sesión (modo privado estricto): se muestra igual.
    }
    toast[tono](titulo, detalle);
    // Solo al montar: el contenido llega fijo desde el servidor.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return null;
}
