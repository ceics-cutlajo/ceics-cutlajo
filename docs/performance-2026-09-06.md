# Optimización de navegación CEICS — 6 de septiembre de 2026

Implementación basada en `4fe4f5d`, publicada en producción como `645af2f` el 6 de septiembre de 2026 tras autorización del usuario. Se preparó una rama independiente `perf/navegacion-consultas`; el árbol principal conserva el trabajo previo de actas solo PDF (ADR-012).

## Cambios implementados

- Identidad y roles se consultan juntos mediante la FK explícita `usuario_roles_usuario_id_fkey` y se reutilizan durante cada render del servidor con `React.cache`. Se devuelve `usuarios.id` junto con `auth.users.id`, manteniendo su separación (ADR-011). No hay caché persistente de identidad ni de permisos. La relación se verificó mediante una consulta real de solo lectura, HTTP 200; las pruebas posteriores usan exclusivamente datos ficticios.
- La bandeja y Transparencia recuperan las votaciones por lotes de hasta 100 protocolos. Se reutilizan los investigadores, coautores y rondas ya consultados. Las evaluaciones y los coautores se leen por páginas de 1,000 filas para evitar truncamientos; los fallos de lectura no se presentan como ausencia de votos o conflictos.
- El detalle del comité autoriza el acceso antes de paralelizar las lecturas independientes. Reutiliza ronda, padrón, identidad y versión del preinforme. Las vistas de detalle omiten extracción o historial que no utilizan; el editor conserva la extracción y la lectura por defecto conserva su comportamiento anterior.
- Las rutas principales incluyen estados de carga accesibles y el menú muestra un indicador en el enlace pulsado. Se mantiene visible la navegación, se corrige el marcado simultáneo de menú padre/hijo y el logo lleva directamente al tablero correspondiente. La precarga automática de Next se apoya en límites de carga; no se añadió precarga masiva de expedientes ni de procesamiento.
- Los filtros de Presidencia operan sobre la lista ya cargada y actualizan la URL mediante History API, compatible con Atrás/Adelante. Los cortes de mes/año y la zona horaria proceden del servidor. Se conservan las cinco definiciones de los indicadores existentes.
- El editor guarda el paso en la URL y mantiene montados los formularios de datos básicos y clínicos para conservar entradas al alternar entre ellos. Esto no es guardado automático ni persistencia de cambios sin guardar al recargar o cerrar la página. Se eliminaron refrescos redundantes posteriores a acciones que ya invalidan la ruta, tanto en el editor como en el calendario.

La agrupación de votos también evita mezclar rondas: una revisión activa usa su ronda vigente; una ratificación menor o aprobación sin votos nuevos conserva una sola ronda anterior. Las acciones que registran votos, emiten actas y cambian estados no se modificaron.

## Medición reproducible

Compilación de producción con Next 16.2.6 y React 18.3.1. Simulador Supabase en `127.0.0.1:4319`, aplicación en `127.0.0.1:4318`, 40 ms de demora por petición del simulador. Datos ficticios: 30 protocolos, 20 en revisión, 9 aprobados y 1 borrador; cuatro identidades con IDs de Auth y perfil deliberadamente diferentes. No se ejecutaron análisis IA ni envíos de correo.

Cada ruta se abrió cuatro veces por rol. La tabla muestra la mediana de las tres aperturas posteriores a la primera. “Llamadas” incluye Auth y PostgREST; “respuesta completa” mide la descarga del HTML/RSC hasta el final, no el pintado del navegador, LCP o INP. El TTFB puede adelantarse por streaming sin que la tabla esté lista todavía.

| Ruta / rol | Llamadas antes → después | Respuesta completa antes → después |
|---|---:|---:|
| Presidencia | 12 → 11 | 291 → 257 ms |
| Bandeja, 20 protocolos | 69 → 8 | 437 → 312 ms |
| Detalle del comité | 25 → 15 | 900 → 377 ms |
| Actas | 5 → 4 | 235 → 184 ms |
| Calendario, presidencia | 5 → 4 | 230 → 185 ms |
| Normatividad, presidencia | 4 → 3 | 184 → 155 ms |
| Requisitos, presidencia | 4 → 3 | 215 → 172 ms |
| Transparencia | 91 → 7 | 258 → 235 ms |
| Mis protocolos, investigador | 6 → 4 | 285 → 191 ms |
| Editor, investigador | 10 → 7 | 331 → 218 ms |

Archivos de la comparación: [línea base de presidencia](performance/baseline-presidente.json), [resultado de presidencia](performance/after-presidente.json), [línea base de investigador](performance/baseline-investigador.json), [resultado de investigador](performance/after-investigador.json). Una comprobación posterior sobre las fuentes finales reprodujo todos los conteos: [presidencia](performance/final-smoke-presidente.json) e [investigador](performance/final-smoke-investigador.json). Sus tiempos varían por carga local; no se mezclaron con los de la comparación inicial.

Estas cifras son de un entorno sintético local. La latencia real, las colas de la base de datos, la red del usuario y el arranque de funciones de producción requieren medición después del despliegue. No se acredita todavía el objetivo de respuesta visual menor a 200 ms o contenido útil menor a 1 s en producción.

## Verificación y límites

- 18 pruebas automáticas (incluidas dos de zona horaria): autorización, separación de IDs, cambios de identidad entre peticiones, lectura ligera y lectura completa, rondas y ratificación, conflictos, errores y límites superiores a 1,000 filas, así como pausas y reintento de correo con temporizadores simulados.
- TypeScript sin errores en la rama aislada y en el árbol integrado con ADR-012. Compilación Next de producción correcta tanto en la rama aislada como en el árbol integrado.
- Navegador local: filtros y Atrás sin nuevas llamadas; pasos del editor sin nuevas llamadas; título y objetivo conservados al alternar; guardado confirmado actualiza el encabezado y avanza de paso conservando otro campo todavía sin guardar. Revisión visual de la bandeja. Edición de una sesión ficticia del calendario: el modal cierra y el título se actualiza sin refresco adicional. El primer recorrido del formulario tuvo consola vacía; tras reiniciar Chrome aparecieron tres mensajes de canal de un listener en login, sin error de render ni de guardado. Su texto apunta a comunicación de extensiones y no se investigó como parte del rendimiento de la aplicación.
- Las pruebas HTTP comprueban páginas completas, errores de render y redirecciones inesperadas. El calendario del investigador no incluye PIN ni agenda interna. No sustituyen una prueba de entrega de correo, emisión de actas o funcionamiento de IA en producción.
- [49 archivos protegidos](performance/protected-files.json) idénticos a la base: IA, generación de actas, correos, auth actions, registro, cron, proxy, clientes Supabase y configuración. El tramo de recuperación de extracción dentro de `protocolos/queries.ts` también sigue idéntico. El árbol principal ya tenía cambios previos de actas/correo; esta optimización los conserva.
- Se mantienen 600 ms entre correos y un único reintento de 1,200 ms ante HTTP 429. Se conservan timeouts, polling, recuperación y reintentos de análisis y prellenado. No se modificaron migraciones, dependencias ni infraestructura.
- No se afirma una reducción del JavaScript total: el filtrado local traslada una pequeña parte del tablero al cliente. El beneficio principal medido está en menos consultas y menos esperas secuenciales.

## Reproducir sin servicios reales

Usar un checkout separado sin `.env.local`, con las dependencias ya instaladas. Node >= 20.11 (se usó 22.22.2). No hace falta instalar nuevas dependencias.

```sh
node --test scripts/test-performance.mjs
node node_modules/typescript/bin/tsc --noEmit
```

En una terminal, iniciar el simulador:

```sh
node scripts/performance-fixture.mjs
```

En otra, compilar e iniciar la aplicación con valores ficticios:

```sh
export NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:4319
export NEXT_PUBLIC_SUPABASE_ANON_KEY=ceics-local-fixture
export SUPABASE_SERVICE_ROLE_KEY=ceics-local-fixture
node node_modules/next/dist/bin/next build --webpack
node node_modules/next/dist/bin/next start --hostname 127.0.0.1 --port 4318
```

En otra terminal, ejecutar por separado, sin navegar simultáneamente en el navegador, porque comparten el contador del simulador:

```sh
node scripts/performance-benchmark.mjs resultado-presidencia.json
BENCH_ROLE=investigador node scripts/performance-benchmark.mjs resultado-investigador.json
```

Para repetir la línea base, usar `4fe4f5d` en otro checkout con los mismos dos scripts del simulador/benchmark. Reiniciar el simulador para restaurar datos entre variantes. Las cuentas `.perf@academicos.udg.mx` del simulador son inventadas y cualquier contraseña sirve únicamente en ese servidor local. Nunca iniciar este simulador en una interfaz pública ni usar sus valores como credenciales de despliegue.

## Corrección de renderizado detectada al verificar producción

La apertura directa de un expediente con un voto registrado reveló un fallo de hidratación React #418 preexistente en `ResumenVotoEmitido`: el servidor mostraba la fecha/hora en UTC y el navegador en su zona local. Se reprodujo con datos ficticios y servidor `TZ=UTC`: “12:00 p.m.” del servidor frente a “6:00 a.m.” del navegador. Esto obligaba a regenerar un árbol de interfaz.

El formato del voto ahora fija `America/Mexico_City`, siguiendo la referencia de Jalisco ya usada por el proyecto. Se conserva el timestamp almacenado y no se modifica la acción de votar. Dos pruebas comprueban independencia de la zona del proceso y el cambio de día alrededor de medianoche UTC; la misma apertura directa en desarrollo dejó la consola sin errores. El ajuste se publica como corrección adicional a `645af2f`.

## Publicación y trabajo condicionado a medición

Publicar únicamente el commit de rendimiento desde la rama aislada, después de autorización explícita. No añadir indiscriminadamente los cambios de `app/`, porque contienen el refactor ADR-012 pendiente de una decisión independiente. Verificar el build de Vercel y navegar con cuentas autorizadas sin disparar IA, enviar protocolos o emitir actas de prueba. Si aparece una regresión, revertir el commit de rendimiento.

Los cambios de índices, región de despliegue, RPC para consolidar indicadores, paginación visible de listados y límites por periodo del calendario quedan sujetos a estadísticas y planes de ejecución reales. No se cambiaron a ciegas durante esta entrega. La lista anual conserva su alcance actual y sus límites preexistentes; si aumenta el volumen, habrá que paginar sin calcular contadores globales a partir de una página parcial. También queda pendiente medir LCP/INP y percentiles de navegación real, y revisar el HTML de Requisitos si sigue siendo una ruta lenta.
