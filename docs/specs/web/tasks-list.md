---
feature: tasks-list
status: draft              # draft | approved | implemented. Solo el usuario la pasa a `approved`.
requirements: [RF-03, RNF-03, RNF-05]
api: [listTasks]
---

# Listado de tareas

## Intención
Un usuario autenticado ve en la pantalla principal (`/`) solo sus tareas, de la más reciente a la más antigua, con estados claros de carga, vacío y error. Todo texto de usuario (título, descripción) se muestra siempre como texto, nunca como HTML.

Esta spec es también la **referencia común** de las demás specs de tareas (`task-create.md`, `task-edit-delete.md`, `task-toggle.md`): define la estructura de cada elemento, el mapa de mensajes de error por `code` y la región de avisos que ellas reutilizan. La sesión, el re-login y la política ante `401` están en `login.md`; el header, en `layout-header.md`.

## Contrato
- `GET /tasks` (`listTasks`) devuelve `200 { items: Task[] }`, de la más reciente a la más antigua por `createdAt`. Sin tareas: `200` con `items: []`, nunca `404`. Sin paginación en la Fase 1.
- `Task`: `id`, `title` (1 a 200), `description` (opcional, hasta 2000; **se omite** si no hay), `completed`, `completedAt` (omitido o `null` mientras no está completada: se tratan igual), `createdAt`, `updatedAt` (UTC, RFC 3339). Nunca lleva `userId`.
- Errores documentados para la lista: `401`, `500 internal_error`, `502 upstream_unavailable`, `504 upstream_timeout`. La operación no declara `400` (ver Supuestos).
- La UI no envía `userId` ni parámetros: el gateway lo toma del JWT.

## Estructura
- Ruta `/` (protegida), dentro del layout de `layout-header.md`: en `<main>`, primero el formulario de `task-create.md`, debajo la lista.
- La lista es un `<ul>` con nombre accesible "Tareas"; cada tarea es un `<li>` con, de izquierda a derecha: indicador de completada (`task-toggle.md`), título (destacado), descripción (secundaria, solo si existe), fecha y hora de creación, y los botones Editar y Eliminar (`task-edit-delete.md`).
- Fecha de creación: decisión de `docs/analisis-requerimientos.md` §7 (2026-12-16): formato de presentación `dd-mmm-yy` y hora `hh:mm` (por ejemplo `16-dic-26` y `09:00`). La API conserva `createdAt` en UTC; la UI lo formatea. Meses en español abreviado: ene, feb, mar, abr, may, jun, jul, ago, sep, oct, nov, dic. Zona horaria: la del navegador (ver PA-1).
- Componentes de `@libs` ya existentes: `Spinner`, `Button`, `Icon`. Pueden hacer falta componentes nuevos en `libs` (por ejemplo una lista o tarjeta genérica, sin lógica de negocio) que se añaden por el barrel `@libs`. La lógica de tareas y de datos vive en `src/features/tasks/`.
- Los datos se piden con TanStack Query; no hay refetch automático al volver a la ventana (`refetchOnWindowFocus: false`, valor actual de `createQueryClient`) ni reintentos automáticos. Ningún dato de tareas se persiste en el navegador (no hay persistencia de la caché).

## Estados de UI
| Estado | Cuándo | Qué ve el usuario |
|---|---|---|
| Cargando | Primera carga de `listTasks` en curso | `Spinner` con la etiqueta "Cargando tareas" en el lugar de la lista. El formulario de crear ya está disponible. Sin estado vacío ni lista. |
| Vacío | `200` con `items: []` | Mensaje "Aún no tienes tareas. Crea la primera." (provisional) bajo el formulario. No es un error ni una alerta. |
| Éxito | `200` con tareas | La lista, en el orden recibido. |
| Error | `listTasks` falla con algo distinto de `401` | En lugar de la lista: mensaje de error (mapa de abajo) en `role="alert"` y botón "Reintentar". El formulario de crear sigue disponible. |
| Sesión inválida | `401` | No es un estado de la lista: aplica la política ante `401` de `login.md`. |

### Mapa de mensajes de tareas (común a las cuatro specs)
La UI decide el texto por `code` (o por la causa de red), nunca por `message` del servidor. Textos provisionales (ver Pendiente de UX):

| Origen | Mensaje de la lista | Mensaje de una operación de escritura |
|---|---|---|
| `upstream_unavailable` (502) | "El servicio de tareas no está disponible. Inténtalo de nuevo en unos minutos." | Igual. |
| `upstream_timeout` (504) | "El servicio de tareas no está disponible. Inténtalo de nuevo en unos minutos." | "No pudimos confirmar si el cambio se guardó. Revisa tu lista antes de repetirlo." (una escritura puede haberse aplicado) |
| `internal_error` (500), fallo de red, `400 invalid_request` o `413` inesperados, respuesta malformada, cualquier otro | "No se pudieron cargar tus tareas." | "No se pudo completar la operación. Inténtalo de nuevo." |
| `task_not_found` (404), solo en escritura | — | "La tarea ya no existe." |
| `validation_failed` (422), solo en escritura | — | Por campo, según cada spec; la UI decide por `field` y no muestra `details[].message`. |
| `unauthorized` (401) | Sin mensaje propio: política de `login.md`. | Igual. |

### Región de avisos (común)
Un único contenedor sobre la lista que muestra el aviso de la última operación de escritura que falló o requiere atención: `role="alert"` para errores, `role="status"` para avisos informativos ("La tarea ya no existe."). Se puede cerrar con un botón "Cerrar aviso" y se sustituye por el siguiente aviso. Es una propuesta; ver PA-3 y Pendiente de UX.

## Criterios de aceptación
Carga y petición
- AC-01: WHEN un usuario autenticado abre `/`, THE SYSTEM SHALL llamar una vez a `GET /tasks` con `Authorization: Bearer`, sin `userId`, parámetros de ruta ni query, y sin `credentials: 'include'`.
- AC-02: WHILE la primera carga de `listTasks` está en curso, THE SYSTEM SHALL mostrar un `Spinner` con la etiqueta "Cargando tareas" y NOT mostrar el estado vacío, la lista ni el error.

Estado vacío y lista
- AC-03: WHEN `listTasks` responde `200` con `items: []`, THE SYSTEM SHALL mostrar el mensaje de estado vacío (sin `role="alert"`) y mantener disponible el formulario de crear.
- AC-04: WHEN `listTasks` responde `200` con tareas, THE SYSTEM SHALL mostrar un `<li>` por tarea dentro de un `<ul>` con nombre accesible "Tareas", en el mismo orden que devuelve la API (sin reordenar en el cliente).
- AC-05: WHEN una tarea no trae `description`, THE SYSTEM SHALL mostrar el título sin ningún contenedor ni texto de descripción; WHEN la trae, THE SYSTEM SHALL mostrarla como texto secundario.
- AC-06: WHEN se muestra una tarea, THE SYSTEM SHALL formatear `createdAt` como `dd-mmm-yy` y `hh:mm` con meses abreviados en español y en la zona horaria del navegador (con la zona fijada en el test, `2026-12-16T09:00:00Z` en UTC se ve `16-dic-26` y `09:00`).
- AC-07: THE SYSTEM SHALL mostrar el estado de completada de cada tarea con el indicador definido en `task-toggle.md` y NOT reordenar la lista cuando una tarea cambia de estado.
- AC-08: WHEN una tarea trae `completedAt` omitido o `null`, THE SYSTEM SHALL mostrarla igual (sin fecha de completado, sin "Invalid Date" ni error).

Datos de usuario como texto (RNF-05)
- AC-09: WHEN el `title` o la `description` de una tarea contienen marcado HTML (por ejemplo `<img src=x onerror=alert(1)>`), THE SYSTEM SHALL mostrarlos literalmente como texto, sin crear ningún elemento `img` ni ejecutar ningún manejador (`alert` no se llama).
- AC-10: WHEN el `title` o la `description` contienen una URL o `javascript:`, THE SYSTEM SHALL mostrarlos como texto plano y NOT crear ningún enlace (`<a>`) a partir de ellos.

Errores y reintento
- AC-11: WHEN `listTasks` falla con red, `500`, `502`, `504` o cualquier error distinto de `401`, THE SYSTEM SHALL mostrar el error del mapa de mensajes con `role="alert"` y un botón "Reintentar", elegir el texto por `code` y NOT mostrar el `message` del servidor.
- AC-12: WHEN `listTasks` responde `502 upstream_unavailable` o `504 upstream_timeout`, THE SYSTEM SHALL mostrar el mensaje "El servicio de tareas no está disponible…".
- AC-13: WHEN `listTasks` responde `400` (no declarado en el contrato para esta operación) u otro código inesperado, THE SYSTEM SHALL tratarlo como error genérico del mapa, sin romper la pantalla.
- AC-14: WHEN `listTasks` responde `200` con un cuerpo sin `items` como arreglo, THE SYSTEM SHALL tratarlo como error genérico y NOT renderizar tareas parciales.
- AC-15: WHEN el usuario pulsa "Reintentar", THE SYSTEM SHALL volver a llamar a `GET /tasks` y mostrar el estado de carga.
- AC-16: THE SYSTEM SHALL NOT reintentar `listTasks` de forma automática tras un error.
- AC-17: WHILE el error de lista está visible, THE SYSTEM SHALL mantener operativo el formulario de crear y el header.

Sesión
- AC-18: WHEN `listTasks` responde `401 unauthorized`, THE SYSTEM SHALL delegar en la política ante `401` de `login.md` (descartar el JWT, cancelar consultas) sin mostrar el error de la lista.
- AC-19: WHILE no hay JWT en memoria, THE SYSTEM SHALL NOT llamar a `listTasks` ni renderizar tareas (`login.md` AC-03).
- AC-20: WHEN el usuario cierra sesión, THE SYSTEM SHALL no conservar ninguna tarea en la caché ni en pantalla (`layout-header.md` AC-12), y una respuesta de `listTasks` que llegue después del cierre no volverá a mostrarse.
- AC-21: THE SYSTEM SHALL NOT guardar el JWT ni los datos de las tareas en `localStorage`, `sessionStorage` ni `IndexedDB`: tras cargar la lista ninguna clave ni valor del almacenamiento contiene el JWT, ni el título ni la descripción de una tarea.

Accesibilidad
- AC-22: THE SYSTEM SHALL anunciar el estado de carga con `role="status"` y el error con `role="alert"`, y NOT anunciar el estado vacío como alerta.

Identificador visible (requisito del enunciado del examen: cada tarea indica id, título, descripción, fecha y hora)
- AC-23: WHEN se muestra una tarea guardada, THE SYSTEM SHALL mostrar su `id` como texto discreto junto a la fecha de creación con el formato `ID: <id>` (texto pequeño y seleccionable, con `title="Identificador de la tarea"`), sin crear elementos a partir de su contenido; WHILE la tarea es optimista y aún no tiene `id` (estado "Guardando…"), THE SYSTEM SHALL NOT mostrar el identificador.

## Fuera de alcance
- Paginación, filtros, búsqueda, orden elegido por el usuario y contadores (la API no los ofrece en la Fase 1).
- Mostrar `completedAt` o `updatedAt`.
- Refresco automático o en segundo plano (polling, refetch al enfocar la ventana, tiempo real).
- Persistencia offline de la lista.
- Crear, editar, eliminar y alternar (specs propias) y la política de sesión (`login.md`).

## Supuestos
- **S-1. Query desconocida y `400`.** El gateway puede responder `400 invalid_request` a un `GET` con parámetros de query desconocidos aunque `gateway.yaml` no lo declare en algunas operaciones. La UI no envía query en `listTasks`, así que no debería ocurrir; si ocurre, se trata como error genérico (AC-13). No se abre handoff: no hay cambio de contrato que pedir mientras la UI no mande parámetros.
- **S-2.** El formulario de crear sigue disponible aunque la lista falle (AC-17), porque crear no depende de haber cargado la lista.
- **S-3.** La lista no se reordena en el cliente: el orden es el de la API (más reciente primero). Una tarea creada con éxito se inserta arriba (`task-create.md`).
- **S-4.** Una tarea sin `description` y una con `description` vacía se muestran igual: sin descripción.

## Pendiente de UX
Sally (`bmad-agent-ux-designer`) no estuvo disponible. Preguntas para el usuario antes de aprobar:
1. Textos finales (español): estado vacío, errores del mapa, "Reintentar", "Cargando tareas", etiqueta "Tareas".
2. Estado de carga: ¿spinner o esqueleto con filas de tarea? ¿Se retrasa unos ms para evitar parpadeos?
3. Estado vacío: ¿solo texto o con ilustración/llamada a la acción que enfoque el campo de título?
4. Elemento de tarea: ¿tarjeta o fila? ¿Dónde van fecha y hora (misma línea que el título, o debajo)? ¿Se muestra la descripción completa o truncada con "ver más"?
5. Texto largo (título de 200 y descripción de 2000 caracteres): ¿se parte en varias líneas (propuesta) o se trunca con elipsis? ¿Se respetan los saltos de línea de la descripción (propuesta: sí)?
6. Avisos de error de escritura: ¿región fija sobre la lista (propuesta), toasts temporales o aviso junto a la tarea afectada?
7. Móvil: ¿botones Editar/Eliminar con texto o solo icono con etiqueta accesible? Ancho máximo del contenido.

## Preguntas abiertas
Lo que bloquea la aprobación:
1. **PA-1. Zona horaria y formato de fecha.** Se asume la zona del navegador y el formato `dd-mmm-yy` / `hh:mm` con meses en español abreviados ("sep", no "sept"). ¿Se confirma, o se prefiere UTC?
2. **PA-2. Reintento automático de lecturas.** Se asume ninguno (solo el botón "Reintentar"); el contrato dice que las lecturas pueden reintentarse. ¿Se quiere un reintento automático (por ejemplo uno en `502`) o basta el manual?
3. **PA-3. Avisos de operaciones de escritura.** Las cuatro specs usan una región de avisos común sobre la lista. ¿Se acepta ese mecanismo?
4. **PA-4. Sesión que caduca a mitad de uso.** El JWT dura 15 min y no hay refresh. Al primer `401` con JWT caducado, la política de `login.md` navega a Google y la página se recarga: se pierde lo no guardado (texto escrito en el formulario) y la mutación que falló no se reenvía. ¿Se acepta esta limitación en la Fase 1? (Es la misma pregunta de las demás specs de tareas.)

## Dudas de implementación (E5)
Lo que la spec dejó abierto o ambiguo al implementarla. No se cambió el comportamiento de la spec: se anota la decisión tomada y el usuario la confirma o la corrige.
- **D-1. Caché tras un `401` (resuelta).** El usuario decidió (2026-12-16) que ante `401` se redirige a login, se descarta el JWT y también se vacía la caché. `login.md` (política ante 401, AC-22) y `task-edit-delete.md` AC-27 quedan alineados y la política lo implementa (`queryClient.clear()`).
- **D-2. Crear con la lista aún cargando o en error.** Las specs de crear suponen que la lista está visible. Implementado: el formulario funciona siempre y la creación se confirma o se revierte igual, pero la tarea optimista solo se ve cuando la lista está cargada (con el spinner o el error en su lugar, el refresco posterior la trae).

## Trazabilidad
Pruebas implementadas en E5 y en verde. Usan MSW derivado de `gateway.yaml` (`contractResponse('listTasks', …)`).

| AC | Requisito | operationId | Prueba |
|---|---|---|---|
| AC-01 | RF-03 | listTasks | `src/features/tasks/TaskList.test.tsx` › carga y petición: una sola petición con Bearer y sin parámetros |
| AC-02 | RF-03 | listTasks | `src/features/tasks/TaskList.test.tsx` › carga y petición: estado de carga |
| AC-03 | RF-03 | listTasks | `src/features/tasks/TaskList.test.tsx` › estado vacío con formulario disponible |
| AC-04 | RF-03 | listTasks | `src/features/tasks/TaskList.test.tsx` › un `<li>` por tarea en el orden de la API |
| AC-05 | RF-03 | listTasks | `src/features/tasks/TaskItem.test.tsx` › descripción opcional (AC-05 y S-4) |
| AC-06 | RF-03 | listTasks | `src/features/tasks/format-date.test.ts` › dd-mmm-yy y hh:mm, zona del navegador; `src/features/tasks/TaskItem.test.tsx` › fecha de creación |
| AC-07 | RF-03, RF-07 | listTasks | `src/features/tasks/toggle-task.test.tsx` › AC-07: 200 sustituye, conserva posición y reconcilia |
| AC-08 | RF-03, RF-07 | listTasks | `src/features/tasks/TaskItem.test.tsx` › completedAt omitido o null |
| AC-09 | RNF-05 | listTasks | `src/features/tasks/TaskItem.test.tsx` › payload XSS como texto |
| AC-10 | RNF-05 | listTasks | `src/features/tasks/TaskItem.test.tsx` › URL y javascript: sin enlaces |
| AC-11 | RF-03 | listTasks | `src/features/tasks/TaskList.test.tsx` › error con alerta y "Reintentar", sin el message del servidor |
| AC-12 | RF-03 | listTasks | `src/features/tasks/TaskList.test.tsx` › 502 y 504 |
| AC-13 | RF-03 | listTasks | `src/features/tasks/TaskList.test.tsx` › 400 inesperado |
| AC-14 | RF-03 | listTasks | `src/features/tasks/TaskList.test.tsx` › respuesta malformada |
| AC-15 | RF-03 | listTasks | `src/features/tasks/TaskList.test.tsx` › reintentar |
| AC-16 | RF-03 | listTasks | `src/features/tasks/TaskList.test.tsx` › sin reintento automático |
| AC-17 | RF-03, RF-04 | listTasks | `src/features/tasks/TaskList.test.tsx` › el formulario y el header siguen operativos con error |
| AC-18 | RF-08 | listTasks | `src/features/tasks/TaskList.test.tsx` › 401 delega en la política |
| AC-19 | RF-01 | listTasks | `src/features/tasks/TaskList.test.tsx` › sin JWT no hay petición |
| AC-20 | RF-08, RNF-05 | listTasks | `src/features/tasks/TaskList.test.tsx` › logout vacía la caché y descarta respuestas tardías |
| AC-21 | RNF-05 | listTasks | `src/features/tasks/no-persistence.test.tsx` › ninguna clave contiene el JWT ni datos de tareas |
| AC-22 | RF-03 | listTasks | `src/features/tasks/TaskList.test.tsx` › roles de estado y alerta |
| AC-23 | RF-03 | listTasks | `src/features/tasks/TaskItem.test.tsx` › identificador visible (AC-23) |

Estado `draft` por el AC-23 (añadido tras la implementación inicial): solo el usuario la pasa a `approved`.
