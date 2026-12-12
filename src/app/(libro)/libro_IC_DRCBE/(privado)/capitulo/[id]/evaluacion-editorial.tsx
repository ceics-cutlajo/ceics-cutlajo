"use client";
import {
  ABIERTAS_CC,
  AREA_MAX,
  GRUPOS_CC,
  PREGUNTAS_CC,
  RESPUESTA_MAX,
  VALORES_CC,
  type EvaluacionCC,
} from "@/lib/libro/editorial";
import { ChevronDown } from "lucide-react";
import type { ReactNode } from "react";

function Bloque({
  titulo,
  total,
  listos,
  inicio,
  children,
}: {
  titulo: string;
  total: number;
  listos: number;
  inicio?: boolean;
  children: ReactNode;
}) {
  return (
    <details className="group border-t border-ink-150 py-1" open={inicio}>
      <summary className="flex cursor-pointer list-none items-center gap-3 py-3 text-sm font-semibold text-ink-900">
        {titulo}
        <span
          className={
            "ml-auto shrink-0 rounded-full px-2 py-0.5 text-xs " +
            (listos === total
              ? "bg-good-soft text-good"
              : "bg-ink-100 text-ink-600")
          }
        >
          {listos} de {total}
        </span>
        <ChevronDown
          aria-hidden="true"
          size={16}
          className="shrink-0 group-open:rotate-180"
        />
      </summary>
      <div className="space-y-5 pb-5 pt-2">{children}</div>
    </details>
  );
}

export function EvaluacionEditorial({
  cc,
  observaciones,
  comentario,
  cambiar,
  guardar,
}: {
  cc: EvaluacionCC;
  observaciones: string;
  comentario: string;
  cambiar: (v: EvaluacionCC) => void;
  guardar: () => void;
}) {
  const criterios = cc.criterios;
  const textos = cc.textos;
  const nCriterios = PREGUNTAS_CC.filter(
    ([id]) => typeof criterios[id] === "boolean",
  ).length;
  const abiertos = (inicio: number, fin: number) =>
    ABIERTAS_CC.slice(inicio, fin);
  const completos = (inicio: number, fin: number) =>
    abiertos(inicio, fin).filter(([id]) => textos[id]?.trim()).length;
  const total =
    completos(0, 8) +
    nCriterios +
    Number(!!cc.area.trim()) +
    Number(cc.valor !== null);
  function respuesta([id, label, ayuda]: (typeof ABIERTAS_CC)[number]) {
    const propuesta =
      id === "defectos"
        ? observaciones
        : id === "recomendacion"
          ? comentario
          : "";
    const actualizar = (valor: string) =>
      cambiar({ ...cc, textos: { ...textos, [id]: valor } });
    return (
      <div key={id}>
        <label
          htmlFor={"cc-" + id}
          className="block text-sm font-semibold text-ink-900"
        >
          {label}
        </label>
        <p
          id={"ayuda-" + id}
          className="mb-2 mt-1 text-sm leading-5 text-ink-600"
        >
          {ayuda}
        </p>
        {!!propuesta &&
          !textos[id]?.trim() &&
          propuesta.length <= RESPUESTA_MAX && (
            <button
              type="button"
              className="btn-secondary mb-2 text-xs"
              onClick={() => actualizar(propuesta)}
            >
              {id === "defectos"
                ? "Copiar mis observaciones"
                : "Copiar mi comentario general"}
            </button>
          )}
        <textarea
          id={"cc-" + id}
          aria-describedby={"ayuda-" + id}
          rows={id === "sinopsis" ? 5 : 3}
          className="input-field resize-y leading-relaxed"
          maxLength={RESPUESTA_MAX}
          value={textos[id] ?? ""}
          onChange={(e) => actualizar(e.target.value)}
          onBlur={guardar}
        />
        <div className="text-right text-xs text-ink-500">
          {textos[id]?.length ?? 0} / {RESPUESTA_MAX}
        </div>
      </div>
    );
  }
  return (
    <section className="card p-5 sm:p-6" aria-labelledby="cc-titulo">
      <p className="text-eyebrow uppercase text-ink-500">
        Comunicación Científica
      </p>
      <h2
        id="cc-titulo"
        className="mt-1 font-display text-xl font-semibold text-ink-900"
      >
        Dictamen editorial
      </h2>
      <p className="mt-1 text-sm leading-relaxed text-ink-600">
        Completa los cuatro apartados. Tu decisión final se usa en ambos
        documentos. Evita incluir tu nombre, firma o datos personales en estas
        respuestas.
      </p>
      <div className="mb-4 mt-4 flex items-center gap-3">
        <progress
          value={total}
          max={18}
          aria-label="Campos del dictamen editorial completos"
          className="h-2 min-w-0 flex-1 accent-[var(--accent)]"
        />
        <span className="text-xs font-medium text-ink-600">
          {total} de 18 campos
        </span>
      </div>
      <Bloque
        inicio
        titulo="Área y valor académico"
        total={2}
        listos={Number(!!cc.area.trim()) + Number(cc.valor !== null)}
      >
        <div>
          <label htmlFor="cc-area" className="mb-1 block text-sm font-semibold">
            Área / Tema
          </label>
          <input
            id="cc-area"
            className="input-field"
            value={cc.area}
            maxLength={AREA_MAX}
            onChange={(e) => cambiar({ ...cc, area: e.target.value })}
            onBlur={guardar}
          />
        </div>
        <fieldset>
          <legend className="mb-2 text-sm font-semibold">
            Valor académico del capítulo
          </legend>
          <div className="grid grid-cols-6 gap-1.5">
            {VALORES_CC.map((n) => (
              <label key={n} className="cursor-pointer">
                <input
                  type="radio"
                  id={n === 5 ? "cc-valor" : undefined}
                  className="peer sr-only"
                  name="cc-valor"
                  checked={cc.valor === n}
                  onChange={() => {
                    cambiar({ ...cc, valor: n });
                    guardar();
                  }}
                />
                <span className="block rounded-md border border-ink-200 py-2.5 text-center font-semibold text-ink-700 peer-checked:border-navy-700 peer-checked:bg-navy-700 peer-checked:text-white peer-focus-visible:ring-2 peer-focus-visible:ring-offset-2">
                  {n}
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      </Bloque>
      <Bloque titulo="Adecuación y organización" total={8} listos={nCriterios}>
        {GRUPOS_CC.map((g) => (
          <div key={g.titulo}>
            <h3 className="mb-1 font-semibold text-navy-700">{g.titulo}</h3>
            {g.preguntas.map(([id, texto]) => (
              <fieldset key={id} className="my-3">
                <legend className="mb-2 text-sm leading-6 text-ink-800">
                  {texto}
                </legend>
                <div className="flex gap-2">
                  {[true, false].map((v) => (
                    <label
                      key={String(v)}
                      className={
                        "inline-flex min-w-20 cursor-pointer items-center justify-center gap-2 rounded-md border px-3 py-2 text-sm " +
                        (criterios[id] === v
                          ? "border-navy-600 bg-navy-50 font-semibold"
                          : "border-ink-200")
                      }
                    >
                      <input
                        type="radio"
                        name={"cc-" + id}
                        id={v ? "cc-" + id : undefined}
                        value={v ? "si" : "no"}
                        checked={criterios[id] === v}
                        onChange={() => {
                          cambiar({
                            ...cc,
                            criterios: { ...criterios, [id]: v },
                          });
                          guardar();
                        }}
                      />
                      {v ? "Sí" : "No"}
                    </label>
                  ))}
                </div>
              </fieldset>
            ))}
          </div>
        ))}
      </Bloque>
      <Bloque
        titulo="Sinopsis, méritos y defectos"
        total={3}
        listos={completos(0, 3)}
      >
        {abiertos(0, 3).map(respuesta)}
      </Bloque>
      <Bloque
        titulo="Sugerencias y recomendación"
        total={5}
        listos={completos(3, 8)}
      >
        {abiertos(3, 8).map(respuesta)}
      </Bloque>
    </section>
  );
}
