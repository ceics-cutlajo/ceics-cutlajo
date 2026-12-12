-- =============================================================
-- 029_libro_revision_pares.sql — Revisión por pares de un libro
-- =============================================================
-- Qué habilita (diciembre 2026):
--   Una sección privada de la plataforma (`/libro_IC_DRCBE`) para la revisión
--   por pares de los capítulos de un libro: los coordinadores cargan los
--   capítulos y asignan revisores; cada revisor lee su capítulo, escribe
--   observaciones, dictamina y firma; el sistema emite un acta en PDF por
--   revisor y por capítulo.
--
-- Características:
--   - Solo AGREGA: tablas `libro_*` y un almacén (`libro`). No modifica ni
--     borra nada del comité.
--   - Idempotente: se puede ejecutar más de una vez sin efecto adicional.
--   - Segura de aplicar ANTES de publicar el código nuevo: el código vigente
--     no usa nada de lo que aquí se crea.
--   - Se ejecuta completa, de una sola vez, en el editor SQL de Supabase.
--   - No contiene datos de personas ni de la obra: el título, los correos y
--     las asignaciones se capturan desde la propia plataforma.
--
-- RLS: habilitado SIN políticas en todas las tablas, igual que
-- `evaluaciones_bloques` (016) y las de 028. Todo acceso pasa por el servidor
-- con el cliente de servicio, que filtra por usuario en código (ADR-011).
-- Esto es obligatorio: 013_grants.sql da permisos amplios a `anon` sobre las
-- tablas nuevas, y solo RLS las cierra. El bloque final lo comprueba.

-- 1. Configuración (una sola fila) --------------------------------------------
create table if not exists libro_config (
  id smallint primary key default 1 check (id = 1),
  titulo_obra text not null default 'Obra en revisión por pares',
  encabezado_linea3 text not null default 'DEPARTAMENTO DE CLÍNICAS',
  adscripcion_revisores text not null default
    'Departamento de Clínicas, División de Salud, Centro Universitario de Tlajomulco, Universidad de Guadalajara',
  cargo_revisor_linea text not null default
    'Departamento de Clínicas · División de Salud',
  prefijo_folio text not null default 'RP-IC',
  lema_anual text not null default '',
  declaracion_revisor text not null default
    'Quien suscribe declara que no es autor(a) ni coautor(a) del capítulo revisado y que no tiene conflicto de interés respecto de su contenido.',
  registro_abierto boolean not null default true,
  tope_correos_dia integer not null default 80 check (tope_correos_dia >= 0),
  -- Reservado para el formato de evaluación de la editorial (etapa 3).
  formulario_editorial jsonb,
  updated_at timestamptz not null default now()
);

insert into libro_config (id) values (1) on conflict (id) do nothing;

-- 2. Equipo con acceso total (coordinadores, autores) -------------------------
create table if not exists libro_equipo (
  email text primary key check (email = lower(email)),
  nota text,
  agregado_por_email text,
  created_at timestamptz not null default now()
);

-- Primer coordinador: quien preside el comité (dueño de la plataforma). Se
-- toma de los roles existentes para no escribir correos en el repositorio.
insert into libro_equipo (email, nota)
select lower(u.email), 'Coordinación (alta inicial)'
from usuarios u
join usuario_roles r on r.usuario_id = u.id
where r.rol = 'presidente'
on conflict (email) do nothing;

-- 3. Capítulos y sus versiones ------------------------------------------------
create table if not exists libro_capitulos (
  id uuid primary key default gen_random_uuid(),
  numero integer not null unique check (numero between 0 and 999),
  titulo text not null default '',
  autores text,
  -- en_revision → en_correccion → en_verificacion → aprobado (etapa 2)
  estado text not null default 'en_revision'
    check (estado in ('en_revision', 'en_correccion', 'en_verificacion', 'aprobado')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists libro_capitulo_versiones (
  id uuid primary key default gen_random_uuid(),
  capitulo_id uuid not null references libro_capitulos(id) on delete cascade,
  version integer not null check (version >= 1),
  storage_path text not null unique,
  nombre_original text,
  tamano_bytes bigint,
  nota text,
  subido_por_email text,
  created_at timestamptz not null default now(),
  unique (capitulo_id, version)
);

-- 4. Datos del revisor para sus actas -----------------------------------------
-- Los escribe el propio revisor DESPUÉS de confirmar su correo; el acta
-- imprime de aquí (no de `usuarios`). Los centros adicionales no requieren
-- una inscripción en el CEICS. Los demás conservan el vínculo y la cascada.
create table if not exists libro_perfiles (
  usuario_id uuid primary key,
  usuario_ceics_id uuid unique references usuarios(id) on delete cascade
    check (usuario_ceics_id is null or usuario_ceics_id = usuario_id),
  email text not null unique check (email = lower(email)),
  grado text,
  nombre text not null,
  apellido_paterno text not null,
  apellido_materno text,
  codigo_udg text not null check (codigo_udg ~ '^[0-9]{7,8}$'),
  firma_storage_path text,
  firma_actualizada_at timestamptz,
  firma_consentimiento_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 5. Asignaciones (por correo: se pueden cargar antes de que se registren) -----
create table if not exists libro_asignaciones (
  id uuid primary key default gen_random_uuid(),
  capitulo_id uuid not null references libro_capitulos(id) on delete cascade,
  revisor_email text not null check (revisor_email = lower(revisor_email)),
  activa boolean not null default true,
  asignado_por_email text,
  created_at timestamptz not null default now(),
  unique (capitulo_id, revisor_email)
);

create index if not exists idx_libro_asignaciones_email
  on libro_asignaciones (revisor_email);

-- 6. Revisiones ---------------------------------------------------------------
-- ronda 1 = revisión del capítulo; ronda 2+ = verificación de la versión
-- corregida (etapa 2). Mientras está en borrador, lo escrito vive en
-- `borrador` (se guarda de una sola vez); al emitir pasa a las columnas y a
-- `libro_observaciones`.
create table if not exists libro_revisiones (
  id uuid primary key default gen_random_uuid(),
  asignacion_id uuid not null references libro_asignaciones(id) on delete cascade,
  capitulo_id uuid not null references libro_capitulos(id) on delete cascade,
  revisor_usuario_id uuid not null references libro_perfiles(usuario_id),
  ronda integer not null default 1 check (ronda >= 1),
  version_id uuid references libro_capitulo_versiones(id),
  estado text not null default 'borrador' check (estado in ('borrador', 'emitida')),
  borrador jsonb not null default '{}'::jsonb,
  dictamen text check (
    dictamen is null or dictamen in (
      'aprobado', 'aprobado_obs_menores', 'aprobado_obs_mayores',
      'conforme', 'persisten_observaciones'
    )
  ),
  comentario_general text,
  formulario_respuestas jsonb,
  emitida_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (asignacion_id, ronda)
);

create index if not exists idx_libro_revisiones_capitulo
  on libro_revisiones (capitulo_id);
create index if not exists idx_libro_revisiones_revisor
  on libro_revisiones (revisor_usuario_id);

-- 7. Observaciones (una fila por observación) ---------------------------------
-- `respuesta` y la verificación se llenan en la etapa 2.
create table if not exists libro_observaciones (
  id uuid primary key default gen_random_uuid(),
  revision_id uuid not null references libro_revisiones(id) on delete cascade,
  numero integer not null check (numero >= 1),
  ubicacion text not null default '',
  texto text not null,
  respuesta text,
  respondida_por_email text,
  respondida_at timestamptz,
  atendida boolean,
  verificacion_comentario text,
  verificada_at timestamptz,
  unique (revision_id, numero)
);

-- 8. Actas --------------------------------------------------------------------
-- El folio es consecutivo por año. No hay función: quien emite inserta con el
-- siguiente consecutivo y, si otro lo tomó en el mismo instante, el índice
-- único rechaza la fila y se reintenta. Un acta anulada conserva su folio.
create table if not exists libro_actas (
  id uuid primary key default gen_random_uuid(),
  tipo text not null
    check (tipo in ('revision', 'verificacion', 'aprobacion_final', 'formato_editorial')),
  revision_id uuid references libro_revisiones(id) on delete set null,
  capitulo_id uuid not null references libro_capitulos(id) on delete cascade,
  anio integer not null,
  consecutivo integer not null check (consecutivo >= 1),
  folio text not null unique,
  fecha_emision date not null,
  estado text not null default 'en_proceso'
    check (estado in ('en_proceso', 'vigente', 'anulada')),
  hash_folio text unique,
  storage_path text,
  sha256 text,
  -- Copia de lo impreso (quién firma, dictamen, observaciones).
  datos jsonb,
  emitida_at timestamptz,
  anulada_at timestamptz,
  anulada_por_email text,
  motivo_anulacion text,
  created_at timestamptz not null default now(),
  unique (anio, consecutivo)
);

-- Una sola acta viva por revisión: reintentar la emisión reutiliza el folio.
create unique index if not exists idx_libro_actas_revision_viva
  on libro_actas (revision_id)
  where tipo = 'revision' and estado in ('en_proceso', 'vigente');

create index if not exists idx_libro_actas_capitulo on libro_actas (capitulo_id);

-- 9. Bitácora -----------------------------------------------------------------
create table if not exists libro_eventos (
  id uuid primary key default gen_random_uuid(),
  tipo text not null,
  actor_email text,
  capitulo_id uuid references libro_capitulos(id) on delete set null,
  detalle jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_libro_eventos_tipo_fecha
  on libro_eventos (tipo, created_at);
create index if not exists idx_libro_eventos_capitulo
  on libro_eventos (capitulo_id);

-- 10. RLS en todas (sin políticas: solo el servidor) ---------------------------
alter table libro_config enable row level security;
alter table libro_equipo enable row level security;
alter table libro_capitulos enable row level security;
alter table libro_capitulo_versiones enable row level security;
alter table libro_perfiles enable row level security;
alter table libro_asignaciones enable row level security;
alter table libro_revisiones enable row level security;
alter table libro_observaciones enable row level security;
alter table libro_actas enable row level security;
alter table libro_eventos enable row level security;

-- 11. Almacén privado ----------------------------------------------------------
-- Capítulos (PDF), firmas (PNG) y actas (PDF). Sin políticas de acceso: solo
-- el servidor lee y escribe, y entrega enlaces firmados de corta duración.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('libro', 'libro', false, 52428800, array['application/pdf', 'image/png'])
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- 12. Comprobación final --------------------------------------------------------
do $$
declare
  sin_rls text;
begin
  select string_agg(c.relname, ', ')
    into sin_rls
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public'
    and c.relkind = 'r'
    and c.relname like 'libro\_%'
    and not c.relrowsecurity;
  if sin_rls is not null then
    raise exception 'Tablas del libro sin RLS: %', sin_rls;
  end if;
end $$;

notify pgrst, 'reload schema';
