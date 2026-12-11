import { redirect } from "next/navigation";
import { obtenerUsuarioActual, esMiembroComite } from "@/lib/auth/usuario-actual";
import Link from "next/link";
import { listarBandejaComite } from "@/lib/protocolos/queries";
import {
  ORDEN_SECCIONES,
  clasificarParaBandeja,
  textosSeccion,
  type SeccionBandeja,
} from "@/lib/protocolos/clasificar-bandeja";
import { etiquetaRonda } from "@/lib/reevaluacion/reglas";
import { ETIQUETAS_ESTADO, type EstadoProtocolo } from "@/types/domain";
import { PageHeader } from "@/components/layout/PageHeader";
import { SemaforoSometimiento } from "@/components/protocolos/SemaforoSometimiento";
import {
  resumenVotacionProtocolos,
  type VotoMiembro,
} from "@/lib/evaluaciones/transparencia";
import { listarMiembrosElegiblesComite } from "@/lib/evaluaciones/queries";
import { ResumenVotosCompacto } from "@/components/evaluaciones/panel-votacion-comite";

type Fila = Awaited<ReturnType<typeof listarBandejaComite>>[number];

/**
 * Protocolos en evaluación: todo lo que está activo ante el comité, desde que
 * se somete hasta que existe el acta final. Se agrupa por lo que requiere de
 * quien mira (votar, dictaminar, esperar), no por estado interno.
 *
 * La ruta sigue siendo /comite/bandeja para no romper enlaces de correos ya
 * enviados; lo que cambió es el nombre visible.
 */
export default async function ProtocolosEnEvaluacionPage() {
  const usuario = await obtenerUsuarioActual();
  if (!esMiembroComite(usuario.roles)) redirect("/dashboard");
  const [protocolos, miembros] = await Promise.all([
    listarBandejaComite(), listarMiembrosElegiblesComite(),
  ]);
  const votosPorProtocolo = await resumenVotacionProtocolos(protocolos.map(p => p.id), miembros, protocolos);

  const puedeDictaminar = usuario.roles.includes("presidente");

  const porSeccion = new Map<SeccionBandeja, Fila[]>();
  for (const p of protocolos) {
    const votos = votosPorProtocolo.get(p.id) ?? [];
    const mio = votos.find((v) => v.miembroId === usuario.usuarioId);
    const seccion = clasificarParaBandeja({
      estado: p.estado,
      conflictoInteres: p.conflictoInteres,
      miVoto: mio?.estado ?? null,
    });
    porSeccion.set(seccion, [...(porSeccion.get(seccion) ?? []), p]);
  }

  // Para quien dictamina, lo que espera su dictamen es tan accionable como lo
  // que espera su voto: sube al segundo lugar.
  const orden: SeccionBandeja[] = puedeDictaminar
    ? [
        "requiere_voto",
        "espera_dictamen",
        ...ORDEN_SECCIONES.filter(
          (s) => s !== "requiere_voto" && s !== "espera_dictamen",
        ),
      ]
    : ORDEN_SECCIONES;

  const pendientesMios =
    (porSeccion.get("requiere_voto")?.length ?? 0) +
    (puedeDictaminar ? (porSeccion.get("espera_dictamen")?.length ?? 0) : 0);

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Comité"
        title="Protocolos en evaluación"
        description={
          protocolos.length === 0
            ? "No hay protocolos en evaluación en este momento."
            : pendientesMios > 0
              ? `${protocolos.length} en evaluación · ${pendientesMios} ${pendientesMios === 1 ? "requiere" : "requieren"} tu atención. Los ya dictaminados están en el Tablero y en Actas.`
              : `${protocolos.length} en evaluación · ninguno requiere tu atención por ahora. Los ya dictaminados están en el Tablero y en Actas.`
        }
      />

      {protocolos.length === 0 && (
        <section className="card px-6 py-12 text-center text-sm text-ink-500">
          Cuando un investigador someta un protocolo aparecerá aquí.
        </section>
      )}

      {orden.map((seccion) => {
        const filas = porSeccion.get(seccion) ?? [];
        const textos = textosSeccion(seccion, puedeDictaminar);
        // "Requieren tu voto" se muestra siempre que haya protocolos, aunque
        // esté vacía: es la respuesta a "¿me toca algo?".
        if (filas.length === 0 && !(seccion === "requiere_voto" && protocolos.length > 0)) {
          return null;
        }
        const accionable =
          seccion === "requiere_voto" ||
          (seccion === "espera_dictamen" && puedeDictaminar);
        return (
          <section key={seccion} className="card overflow-hidden">
            <div
              className={`border-b border-ink-150 px-6 py-3 ${
                seccion === "conflicto"
                  ? "bg-bad-soft"
                  : accionable && filas.length > 0
                    ? "bg-warn-soft"
                    : "bg-ink-50"
              }`}
            >
              <h2
                className={`text-eyebrow ${
                  seccion === "conflicto"
                    ? "text-bad"
                    : accionable && filas.length > 0
                      ? "text-warn"
                      : "text-ink-500"
                }`}
              >
                {textos.titulo} ({filas.length})
              </h2>
              <p className="mt-0.5 text-xs text-ink-500">{textos.ayuda}</p>
            </div>
            {filas.length === 0 ? (
              <div className="px-6 py-8 text-center text-sm text-ink-500">
                {textos.vacio}
              </div>
            ) : (
              <ul className="cascada divide-y divide-ink-100">
                {filas.map((p) => (
                  <ProtocoloRow
                    key={p.id}
                    p={p}
                    votos={votosPorProtocolo.get(p.id) ?? []}
                    accion={textoAccion(seccion, puedeDictaminar)}
                  />
                ))}
              </ul>
            )}
          </section>
        );
      })}
    </div>
  );
}

function textoAccion(seccion: SeccionBandeja, puedeDictaminar: boolean): string {
  if (seccion === "requiere_voto") return "Votar →";
  if (seccion === "espera_dictamen" && puedeDictaminar) return "Dictaminar →";
  if (seccion === "analisis_previo") return "Abrir e iniciar análisis →";
  return "Abrir →";
}

/** Etiqueta de ronda de la fila (null en el sometimiento inicial). */
function rotuloRonda(p: Fila): string | null {
  if (p.ronda_actual <= 1) return null;
  // Mientras el investigador corrige, la ronda en curso aún es la que ya se
  // dictaminó: no hay ronda nueva que anunciar.
  if (p.estado === "observaciones" || p.estado === "aprobado_con_observaciones") {
    return null;
  }
  if (p.estado === "correcciones_menores") {
    return `Correcciones menores · ronda ${p.ronda_actual}`;
  }
  return etiquetaRonda(p.tipo_ronda, p.ronda_actual);
}

function ProtocoloRow({
  p,
  votos,
  accion,
}: {
  p: Fila;
  votos: VotoMiembro[];
  accion: string;
}) {
  const ronda = rotuloRonda(p);
  return (
    <li>
      <Link
        href={`/comite/protocolo/${p.id}`}
        className="group flex items-start gap-4 px-6 py-4 transition-colors duration-150 ease-suave hover:bg-ink-50"
      >
        <div className="flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-xs text-ink-500">{p.clave ?? "—"}</span>
            <EstadoBadge estado={p.estado} />
            <SemaforoSometimiento submittedAt={p.submitted_at} estado={p.estado} />
            {ronda && (
              <span className="inline-flex items-center rounded-full bg-accent/10 px-2 py-0.5 text-xs font-medium text-accent">
                {ronda}
              </span>
            )}
            {p.conflictoInteres && (
              <span className="inline-flex items-center rounded-full bg-bad-soft px-2 py-0.5 text-xs text-bad">
                Abstención obligatoria
              </span>
            )}
            {p.solicita_dispensa_consentimiento && (
              <span className="inline-flex items-center rounded-full bg-info-soft px-2 py-0.5 text-xs font-medium text-info">
                Dispensa CCI
              </span>
            )}
          </div>
          <h3 className="mt-1 line-clamp-2 text-sm font-medium text-ink-900">{p.titulo}</h3>
          <p className="mt-1 text-xs text-ink-500">
            IP: {p.ip_nombre}
            {p.submitted_at && (
              <>
                {" "}
                · {p.ronda_actual > 1 ? "Reenviado" : "Enviado"}{" "}
                {new Date(p.submitted_at).toLocaleDateString("es-MX", {
                  day: "numeric",
                  month: "short",
                  year: "numeric",
                })}
              </>
            )}
          </p>
          {votos.length > 0 && (
            <div className="mt-2">
              <ResumenVotosCompacto votos={votos} />
            </div>
          )}
        </div>
        <span className="shrink-0 text-xs font-medium text-accent transition-transform duration-150 ease-suave group-hover:translate-x-0.5">
          {accion}
        </span>
      </Link>
    </li>
  );
}

function EstadoBadge({ estado }: { estado: EstadoProtocolo }) {
  const colores: Record<EstadoProtocolo, string> = {
    borrador: "bg-ink-100 text-ink-700",
    en_evaluacion_ia: "bg-warn-soft text-warn",
    en_revision_comite: "bg-warn-soft text-warn",
    listo_dictamen: "bg-warn-soft text-warn",
    aprobado: "bg-good-soft text-good",
    aprobado_con_observaciones: "bg-good-soft text-good",
    correcciones_menores: "bg-info-soft text-info",
    observaciones: "bg-warn-soft text-warn",
    rechazado: "bg-bad-soft text-bad",
    retirado: "bg-ink-100 text-ink-500",
  };
  return (
    <span
      className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${colores[estado]}`}
    >
      {ETIQUETAS_ESTADO[estado]}
    </span>
  );
}
