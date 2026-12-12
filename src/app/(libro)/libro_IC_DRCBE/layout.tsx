import type { Metadata } from "next";
import { SincronizadorPantalla } from "@/components/layout/SincronizadorPantalla";
import { ToastProvider } from "@/components/ui/toast";

/**
 * Sección privada de revisión por pares de un libro.
 *
 * Vive dentro de la plataforma pero es independiente del comité: no usa su
 * menú, sus roles ni su acceso. El título de la obra y los datos de las
 * personas no están en el código (se leen de las tablas `libro_*`).
 */
const TITULO = "Revisión por pares";
const DESCRIPCION =
  "Sección privada para la revisión por pares de capítulos. Departamento de Clínicas, División de Salud, CUTlajomulco, Universidad de Guadalajara.";

export const metadata: Metadata = {
  title: TITULO,
  description: DESCRIPCION,
  applicationName: TITULO,
  authors: [{ name: "Departamento de Clínicas · CUTlajomulco" }],
  robots: { index: false, follow: false },
  // Sustituye por completo la vista previa del sitio (la del comité).
  openGraph: {
    type: "website",
    locale: "es_MX",
    siteName: TITULO,
    title: TITULO,
    description: DESCRIPCION,
  },
  twitter: { card: "summary", title: TITULO, description: DESCRIPCION },
};

export default function LibroLayout({ children }: { children: React.ReactNode }) {
  return (
    <ToastProvider>
      {children}
      {/* Hace que la pantalla muestre el resultado de cada acción sin recargar
          (ADR-013; ver el comentario del componente). */}
      <SincronizadorPantalla />
    </ToastProvider>
  );
}
