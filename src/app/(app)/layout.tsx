import { Sidebar } from "@/components/layout/Sidebar";
import { SincronizadorPantalla } from "@/components/layout/SincronizadorPantalla";
import { ToastProvider } from "@/components/ui/toast";
import {
  obtenerUsuarioActual,
  inicialesDe,
  nombreCompletoDe,
  cargoDe,
} from "@/lib/auth/usuario-actual";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const usuario = await obtenerUsuarioActual();

  return (
    <div className="grid min-h-screen grid-cols-[260px_1fr] bg-ink-50">
      <Sidebar
        rol={usuario.rolPrincipal}
        usuario={{
          nombre: nombreCompletoDe(usuario),
          cargo: cargoDe(usuario.rolPrincipal),
          iniciales: inicialesDe(usuario.nombre, usuario.apellido_paterno),
        }}
      />
      <main className="overflow-y-auto">
        {/* Los avisos flotantes viven aquí para sobrevivir al refresco de
            datos y al cambio de página que sigue a cada acción. */}
        <ToastProvider>
          <div className="pagina mx-auto max-w-6xl px-8 py-10">{children}</div>
        </ToastProvider>
        {/* Hace que la pantalla muestre el resultado de cada acción sin
            recargar (ver el comentario del componente). */}
        <SincronizadorPantalla />
      </main>
    </div>
  );
}
