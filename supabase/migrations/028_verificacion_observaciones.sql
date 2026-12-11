-- =============================================================
-- 028_verificacion_observaciones.sql — Ciclo maduro de observaciones
-- =============================================================
-- Qué habilita (diciembre 2026):
--   1. El investigador responde CADA observación del acta (qué cambió y
--      dónde) antes de reenviar su protocolo.
--   2. El comité verifica, observación por observación, si quedó atendida.
--      Las observaciones MENORES ya no las ratifica solo Presidencia: pasan a
--      una "verificación ligera" del comité (sin repetir los 11 bloques).
--   3. Presidencia ve, por observación, cuántos miembros la dan por atendida.
--
-- Características:
--   - Solo AGREGA: una columna y dos tablas. No modifica ni borra datos.
--   - Idempotente: se puede ejecutar más de una vez sin efecto adicional.
--   - Segura de aplicar ANTES de publicar el código nuevo: el código vigente
--     no usa nada de lo que aquí se crea.
--   - Se ejecuta completa, de una sola vez, en el editor SQL de Supabase.
--
-- RLS: habilitado sin políticas, igual que `evaluaciones_bloques` (016). Todo
-- acceso pasa por las acciones de servidor con el cliente de servicio, que
-- filtran por usuario en código (ADR-011).

-- 1. Modalidad de la ronda en curso -------------------------------------------
--    inicial              → primera evaluación (11 bloques)
--    reevaluacion         → tras «CONDICIONADO A MODIFICACIONES MAYORES»
--    verificacion_menores → tras «APROBADO CON OBSERVACIONES MENORES»
alter table protocolos
  add column if not exists tipo_ronda text not null default 'inicial';

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'protocolos_tipo_ronda_check'
  ) then
    alter table protocolos
      add constraint protocolos_tipo_ronda_check
      check (tipo_ronda in ('inicial', 'reevaluacion', 'verificacion_menores'));
  end if;
end $$;

-- 2. Respuestas del investigador a cada observación ---------------------------
--    `ronda` es la ronda que se ABRE con esas respuestas (la del acta + 1).
--    `observacion` guarda el texto tal como quedó en el acta, para que la
--    respuesta siempre se lea junto a lo que respondía.
create table if not exists protocolo_respuestas_observaciones (
  id uuid primary key default gen_random_uuid(),
  protocolo_id uuid not null references protocolos(id) on delete cascade,
  ronda smallint not null check (ronda >= 2),
  numero smallint not null check (numero >= 1),
  observacion text not null,
  respuesta text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (protocolo_id, ronda, numero)
);

create index if not exists idx_respuestas_obs_protocolo_ronda
  on protocolo_respuestas_observaciones(protocolo_id, ronda);

alter table protocolo_respuestas_observaciones enable row level security;

-- 3. Verificación del comité por observación ----------------------------------
--    Una fila por (voto de un miembro, observación). Si el miembro la marca
--    como NO atendida debe explicar qué falta.
create table if not exists evaluaciones_observaciones (
  id uuid primary key default gen_random_uuid(),
  evaluacion_id uuid not null references evaluaciones(id) on delete cascade,
  numero smallint not null check (numero >= 1),
  atendida boolean not null,
  comentario text,
  created_at timestamptz not null default now(),
  unique (evaluacion_id, numero),
  check (atendida or (comentario is not null and length(trim(comentario)) >= 10))
);

create index if not exists idx_eval_observaciones_evaluacion
  on evaluaciones_observaciones(evaluacion_id);

alter table evaluaciones_observaciones enable row level security;

-- 4. Que la API reconozca de inmediato la columna y las tablas nuevas ---------
notify pgrst, 'reload schema';

-- Comprobación (opcional): debe devolver 2 filas y la columna tipo_ronda.
--   select table_name from information_schema.tables
--    where table_name in ('protocolo_respuestas_observaciones', 'evaluaciones_observaciones');
--   select column_name from information_schema.columns
--    where table_name = 'protocolos' and column_name = 'tipo_ronda';
