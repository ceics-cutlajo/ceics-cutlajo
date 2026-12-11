import { notFound, redirect } from "next/navigation";
import Link from "next/link";
import { obtenerUsuarioActual } from "@/lib/auth/usuario-actual";
import { obtenerDatosBaseActa } from "@/lib/actas/queries";
import { obtenerActaPorProtocolo } from "@/lib/actas/queries";
import {
  resolucionDesdeRecomendacion,
  RESOLUCIONES_ACTA,
} from "@/lib/actas/schemas";
import { FormularioDictamen } from "./formulario";
import { BotonRatificarMenores } from "@/components/actas/boton-ratificar-menores";
import { SideStrip } from "@/components/visual/SideStrip";
import {
  listarVerificacionRonda,
  obtenerContextoRonda,
} from "@/lib/reevaluacion/queries";
import { etiquetaRonda, resumirVerificacion } from "@/lib/reevaluacion/reglas";

export const dynamic = "force-dynamic";

export default async function EmitirDictamenPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;

  const usuario = await obtenerUsuarioActual();
  const esPresidente = usuario.roles.includes("presidente");
  const esSecretario = usuario.roles.includes("comite_secretario");
  if (!esPresidente && !esSecretario) {
    redirect("/dashboard");
  }

  const datos = await obtenerDatosBaseActa(id);
  if (!datos) notFound();

  // Solo bloquea si YA hay acta para la ronda en curso. Si el acta existente es
  // de una ronda anterior (ciclo de re-evaluación), se permite emitir la nueva.
  const yaEmitida = await obtenerActaPorProtocolo(id);
  if (yaEmitida && yaEmitida.ronda >= datos.protocolo.ronda_actual) {
    redirect(`/comite/protocolo/${id}`);
  }

  // Determinar si esta emisión es por delegación a Secretaría.
  const presidenteEsIP =
    datos.presidente.id === datos.protocolo.investigador_principal_id;
  // El acta va por delegación a la Secretaría siempre que el Presidente sea el
  // IP (lo emita el propio Presidente o la Secretaría). La firma de registro es
  // de la Secretaría — el Presidente puede emitir desde su sesión sin firmar él.
  const firmaPorDelegacion = presidenteEsIP;

  // Único bloqueo del COI presidencial: que no haya Secretaría para delegar.
  if (presidenteEsIP && !datos.secretario) {
    return (
      <div className="space-y-6">
        <header>
          <p className="text-eyebrow text-ink-500">Presidencia · Dictamen</p>
          <h1 className="text-display-1 mt-1">Conflicto de interés sin Secretaría</h1>
        </header>
        <div className="card border border-warn/30 bg-warn-soft/40 p-6 text-sm leading-relaxed">
          <p>
            Eres el Investigador Principal del protocolo{" "}
            <strong>{datos.protocolo.clave}</strong>. Por conflicto de interés, el
            acta debe firmarla el(la) Secretario(a) por delegación, pero no hay
            Secretario(a) titular configurado(a) en el padrón del CEICS.
          </p>
          <Link
            href={`/comite/protocolo/${id}`}
            className="mt-4 inline-block text-sm font-medium text-[var(--accent)] hover:underline"
          >
            ← Volver al protocolo
          </Link>
        </div>
      </div>
    );
  }

  if (esSecretario && !esPresidente && !presidenteEsIP) {
    return (
      <div className="space-y-6">
        <header>
          <p className="text-eyebrow text-ink-500">Secretaría · Dictamen</p>
          <h1 className="text-display-1 mt-1">Emisión no autorizada</h1>
        </header>
        <div className="card border border-warn/30 bg-warn-soft/40 p-6 text-sm leading-relaxed">
          <p>
            El Presidente del CEICS no tiene conflicto de interés con el
            protocolo <strong>{datos.protocolo.clave}</strong>. La emisión del
            acta le corresponde a él(ella); la delegación a Secretaría solo
            procede ante COI presidencial.
          </p>
          <Link
            href={`/comite/protocolo/${id}`}
            className="mt-4 inline-block text-sm font-medium text-[var(--accent)] hover:underline"
          >
            ← Volver al protocolo
          </Link>
        </div>
      </div>
    );
  }

  // Carril de observaciones MENORES: el IP envió sus correcciones y el
  // protocolo espera ratificación de Presidencia (sin nueva votación del comité).
  if (datos.protocolo.estado === "correcciones_menores") {
    return (
      <div className="space-y-6">
        <header>
          <p className="text-eyebrow text-ink-500">
            {firmaPorDelegacion
              ? "Secretaría · Ratificar correcciones menores"
              : "Presidencia · Ratificar correcciones menores"}
          </p>
          <h1 className="text-display-1 mt-1">Ratificar observaciones menores</h1>
        </header>
        <div className="card border border-info/40 bg-info-soft/40 p-6 text-sm leading-relaxed">
          <p>
            El Investigador Principal del protocolo{" "}
            <strong>{datos.protocolo.clave}</strong> ({datos.ip.nombre_completo})
            atendió las observaciones menores señaladas por el comité y envió sus
            correcciones.
          </p>
          <p className="mt-3 text-ink-700">
            Al ratificar, se emitirá el acta final de <strong>aprobación</strong>,
            que conserva el mismo número de protocolo y deja constancia de que se
            incorporaron las correcciones. No se requiere una nueva votación del
            comité.
          </p>
          {firmaPorDelegacion && (
            <p className="mt-3 text-ink-700">
              Como el Presidente (<strong>{datos.presidente.nombre}</strong>) es el
              Investigador Principal, firmas en delegación por conflicto de interés;
              así quedará constancia en el acta.
            </p>
          )}
          <div className="mt-5">
            <BotonRatificarMenores protocoloId={id} />
          </div>
          <Link
            href={`/comite/protocolo/${id}`}
            className="mt-4 inline-block text-sm font-medium text-[var(--accent)] hover:underline"
          >
            ← Volver al protocolo
          </Link>
        </div>
      </div>
    );
  }

  if (datos.protocolo.estado !== "listo_dictamen") {
    return (
      <div className="space-y-6">
        <header>
          <p className="text-eyebrow text-ink-500">Presidencia · Dictamen</p>
          <h1 className="text-display-1 mt-1">Protocolo no disponible</h1>
        </header>
        <div className="card border border-warn/30 bg-warn-soft/40 p-6">
          <p className="text-sm leading-relaxed">
            El protocolo <strong>{datos.protocolo.clave}</strong> aún no está
            listo para tu dictamen. Su estado actual es{" "}
            <code className="rounded bg-bg-2 px-1.5 py-0.5 text-xs">
              {datos.protocolo.estado}
            </code>
            . El acta solo puede emitirse cuando el comité haya cerrado la votación.
          </p>
          <Link
            href={`/comite/protocolo/${id}`}
            className="mt-4 inline-block text-sm font-medium text-[var(--accent)] hover:underline"
          >
            ← Volver al protocolo
          </Link>
        </div>
      </div>
    );
  }

  const resolucionPrerellenada = resolucionDesdeRecomendacion(
    datos.protocolo.recomendacion_comite,
  );

  // Rondas posteriores: qué pidió el acta anterior, qué respondió el
  // investigador y qué verificó el comité, observación por observación.
  const rondaActual = datos.protocolo.ronda_actual ?? 1;
  const contextoRonda =
    rondaActual > 1 ? await obtenerContextoRonda(id, rondaActual) : null;
  const matriz =
    contextoRonda && contextoRonda.observaciones.length > 0
      ? resumirVerificacion(
          contextoRonda.observaciones,
          contextoRonda.disponible ? await listarVerificacionRonda(id, rondaActual) : [],
        )
      : [];
  const respuestasPorNumero = new Map(
    (contextoRonda?.respuestas ?? []).map((r) => [r.numero, r.respuesta.trim()]),
  );
  const hayVerificacion = matriz.some((m) => m.atendidas + m.noAtendidas > 0);
  // La vigencia del acta anterior se propone de nuevo (cuenta desde esta emisión).
  const vigenciaPrevia = contextoRonda?.actaPrevia?.vigencia_meses;
  const vigenciaInicial =
    vigenciaPrevia === 6 || vigenciaPrevia === 12 || vigenciaPrevia === 24
      ? vigenciaPrevia
      : undefined;

  return (
    <div className="flex gap-5">
      <SideStrip
        label={firmaPorDelegacion ? "Dictamen · Secretaría" : "Dictamen presidencial"}
        tone="navy"
      />
      <div className="flex-1 space-y-8">
      <header className="flex items-start justify-between">
        <div>
          <p className="text-eyebrow text-ink-500">
            {firmaPorDelegacion
              ? esPresidente
                ? "Presidencia · Emitir dictamen (firma Secretaría por COI)"
                : "Secretaría · Emitir dictamen (delegación)"
              : "Presidencia · Emitir dictamen"}
          </p>
          <h1 className="font-display text-3xl font-bold mt-1 text-ink-900">Acta de aprobación CEICS</h1>
          <p className="mt-2 max-w-2xl text-sm text-ink-600">
            Protocolo <strong>{datos.protocolo.clave}</strong> · IP{" "}
            {datos.ip.nombre_completo}. El comité cerró la votación con la
            recomendación que verás más abajo.{" "}
            {firmaPorDelegacion
              ? esPresidente
                ? "Eres el Investigador Principal, así que por conflicto de interés el acta la firmará la Secretaría por delegación; tú la emites desde aquí. Puedes ajustar resolución, vigencia y observaciones antes de emitir."
                : "Como Secretario(a) del CEICS firmas en delegación por COI presidencial; puedes ratificar la recomendación o ajustar resolución, vigencia y observaciones antes de emitir."
              : "Como Presidente puedes ratificarla o ajustar resolución, vigencia y observaciones antes de emitir."}
          </p>
        </div>
        <Link
          href={`/comite/protocolo/${id}`}
          className="btn-secondary text-xs"
        >
          ← Cancelar
        </Link>
      </header>

      {firmaPorDelegacion && (
        <div className="card border border-brand-wine/30 bg-brand-wine/5 p-5">
          <p className="text-eyebrow text-brand-red">
            Delegación a Secretaría
          </p>
          <p className="mt-1 text-sm leading-relaxed text-ink-800">
            El Presidente del CEICS (<strong>{datos.presidente.nombre}</strong>)
            figura como Investigador Principal del protocolo{" "}
            <strong>{datos.protocolo.clave}</strong>. Conforme al Reglamento
            Interno del comité, la firma del acta corresponde al(la)
            Secretario(a) por delegación. Esa constancia quedará impresa en el acta.
          </p>
        </div>
      )}

      <section className="card p-6">
        <h2 className="text-display-2 mb-4">Resumen del protocolo</h2>
        <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Linea etiqueta="Título" valor={datos.protocolo.titulo} />
          <Linea
            etiqueta="Área (SECIHTI)"
            valor={datos.protocolo.area_conocimiento_nombre}
          />
          <Linea
            etiqueta="Tipo de investigación"
            valor={datos.protocolo.tipo_investigacion_nombre}
          />
          <Linea
            etiqueta="Clasificación de riesgo"
            valor={datos.protocolo.clasificacion_riesgo_etiqueta}
          />
          <Linea
            etiqueta="Investigador Principal"
            valor={`${datos.ip.titulo} ${datos.ip.nombre_completo}`}
          />
          <Linea etiqueta="Código UDG del IP" valor={datos.ip.codigo_udg} />
          <Linea
            etiqueta="Adscripción"
            valor={datos.ip.adscripcion}
            span2
          />
        </dl>
      </section>

      {contextoRonda && matriz.length > 0 && (
        <section className="card p-6">
          <p className="text-eyebrow text-info">
            {etiquetaRonda(contextoRonda.tipoRonda, rondaActual) ?? `Ronda ${rondaActual}`}
          </p>
          <h2 className="text-display-2 mt-1">Observaciones del dictamen anterior</h2>
          <p className="mt-2 max-w-3xl text-sm leading-relaxed text-ink-600">
            Lo que el comité pidió
            {contextoRonda.actaPrevia
              ? ` en el oficio ${contextoRonda.actaPrevia.numero_oficio}`
              : ""}
            , lo que respondió el investigador y{" "}
            {hayVerificacion
              ? "cuántos miembros dan cada observación por atendida."
              : "la verificación del comité (en esta ronda no se registró por observación)."}
          </p>
          <ol className="mt-4 space-y-3">
            {matriz.map((m) => (
              <li
                key={m.numero}
                className="rounded-md border border-ink-150 bg-white p-4 text-sm leading-relaxed"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <p className="max-w-3xl text-ink-800">
                    <span className="font-semibold text-ink-900">
                      Observación {m.numero}.
                    </span>{" "}
                    {m.texto}
                  </p>
                  {hayVerificacion && (
                    <span className="flex shrink-0 gap-2 text-xs font-medium">
                      <span className="rounded-full bg-good-soft px-2 py-0.5 text-good">
                        {m.atendidas} atendida
                      </span>
                      <span
                        className={`rounded-full px-2 py-0.5 ${
                          m.noAtendidas > 0
                            ? "bg-warn-soft text-warn"
                            : "bg-ink-100 text-ink-600"
                        }`}
                      >
                        {m.noAtendidas} no atendida
                      </span>
                    </span>
                  )}
                </div>
                <p className="mt-2 whitespace-pre-line rounded-md bg-bg-1 px-3 py-2 text-ink-700">
                  <span className="font-medium text-ink-900">
                    Respuesta del investigador:
                  </span>{" "}
                  {respuestasPorNumero.get(m.numero) || "Sin respuesta registrada."}
                </p>
                {m.comentarios.length > 0 && (
                  <div className="mt-2">
                    <p className="text-xs font-medium text-warn">
                      Qué falta, según quienes la consideran no atendida:
                    </p>
                    <ul className="ml-4 mt-1 list-disc space-y-1 text-ink-700">
                      {m.comentarios.map((c, i) => (
                        <li key={i}>{c}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </li>
            ))}
          </ol>
        </section>
      )}

      <section className="card p-6">
        <h2 className="text-display-2 mb-4">Recomendación del comité</h2>
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          <Kpi label="Presentes" valor={`${datos.conteoVotos.presentes} / ${datos.conteoVotos.totalMiembros}`} />
          <Kpi label="A favor" valor={String(datos.conteoVotos.favor)} />
          <Kpi label="En contra" valor={String(datos.conteoVotos.contra)} />
          <Kpi
            label="Abstenciones"
            valor={String(datos.conteoVotos.abstencion)}
          />
        </div>
        <div className="mt-6">
          <p className="text-eyebrow text-ink-500">Recomendación derivada</p>
          <p className="mt-1 text-lg font-semibold text-ink-900">
            {etiquetaRecomendacion(datos.protocolo.recomendacion_comite)}
          </p>
        </div>
        {datos.comentariosComite.length > 0 && (
          <div className="mt-6">
            <p className="text-eyebrow text-ink-500">
              Comentarios del comité ({datos.comentariosComite.length})
            </p>
            <ul className="mt-2 space-y-2">
              {datos.comentariosComite.map((c, i) => (
                <li
                  key={i}
                  className="rounded-md bg-bg-2 px-3 py-2 text-sm leading-relaxed text-ink-700"
                >
                  {c}
                </li>
              ))}
            </ul>
          </div>
        )}
        <div className="mt-6 overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-ink-200 text-left text-eyebrow text-ink-500">
                <th className="py-2 pr-4">Cargo</th>
                <th className="py-2 pr-4">Miembro</th>
                <th className="py-2 pr-4">Voto</th>
                <th className="py-2">Motivo</th>
              </tr>
            </thead>
            <tbody>
              {datos.miembros.map((m) => (
                <tr key={m.usuario_id} className="border-b border-ink-100">
                  <td className="py-2 pr-4">{m.cargo}</td>
                  <td className="py-2 pr-4">{m.nombre_completo}</td>
                  <td className="py-2 pr-4">{m.voto}</td>
                  <td className="py-2 text-ink-600">
                    {m.motivo_abstencion ?? ""}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <FormularioDictamen
        protocoloId={id}
        resolucionPrerellenada={resolucionPrerellenada}
        vigenciaInicial={vigenciaInicial}
        opcionesResolucion={RESOLUCIONES_ACTA}
        claveProtocolo={datos.protocolo.clave}
        ipNombre={datos.ip.nombre_completo}
      />
      </div>
    </div>
  );
}

function Linea({
  etiqueta,
  valor,
  span2,
}: {
  etiqueta: string;
  valor: string;
  span2?: boolean;
}) {
  return (
    <div className={span2 ? "sm:col-span-2" : ""}>
      <dt className="text-eyebrow text-ink-500">{etiqueta}</dt>
      <dd className="mt-1 text-sm leading-relaxed text-ink-800">{valor}</dd>
    </div>
  );
}

function Kpi({ label, valor }: { label: string; valor: string }) {
  return (
    <div className="rounded-lg bg-bg-2 px-4 py-3">
      <p className="text-eyebrow text-ink-500">{label}</p>
      <p className="mt-1 text-2xl font-semibold text-ink-900">{valor}</p>
    </div>
  );
}

function etiquetaRecomendacion(r: string | null): string {
  switch (r) {
    case "aprobar":
      return "Aprobar";
    case "aprobar_con_observaciones":
      return "Aprobar con observaciones";
    case "no_aprobar":
      return "No aprobar (devolver con observaciones)";
    case "sin_decisivos":
      return "Sin votos decisivos";
    default:
      return "(sin recomendación registrada)";
  }
}
