-- Comunicación Científica permite una decisión desfavorable. Mantener las
-- opciones de revisión y de verificación de la 029. Solo afecta al libro.
alter table public.libro_revisiones
  drop constraint if exists libro_revisiones_dictamen_check,
  add constraint libro_revisiones_dictamen_check check (
    dictamen is null or dictamen in (
      'aprobado', 'aprobado_obs_menores', 'aprobado_obs_mayores',
      'no_publicable', 'conforme', 'persisten_observaciones'
    )
  );
