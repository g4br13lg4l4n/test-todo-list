---
feature: task-toggle
status: draft              # draft | approved | implemented. Solo el usuario la pasa a `approved`.
requirements: [RF-07, RNF-03, RNF-05]
api: [updateTask]
---

# Completar y descompletar una tarea (toggle)

## Intención
Un usuario autenticado hace click sobre una tarea y esta alterna entre pendiente y completada, con un indicador visual claro (tachado e icono). El cambio se ve al instante (actualización optimista) y se revierte si el servidor falla. Los botones Editar y Eliminar no disparan el toggle.

Usa la estructura, el mapa de mensajes y la región de avisos de `tasks-list.md`. Editar y eliminar están en `task-edit-delete.md`. La política ante `401` está en `login.md`.

## Contrato
- `PATCH /tasks/{id}` (`updateTask`) con cuerpo `{ "completed": true | false }` y nada más.
- `completed: true` hace que el servidor fije `completedAt` (si no lo estaba); `completed: false` lo borra. `completedAt` es de solo lectura: la UI no lo envía y lo trata como omitido o `null` por igual cuando la tarea no está completada.
- Respuestas: `200` con la `Task` completa, `400`, `401`, `404 task_not_found`, `413`, `422` (no esperable con este cuerpo), `500`, `502`, `504`.
- El cambio es idempotente (fijar `completed` al valor deseado, no "invertir"): repetirlo no daña, pero la UI no lo reintenta sola.

## Estructura
- Cada tarea confirmada (`<li>` de `tasks-list.md`) expone un control de estado: un `<button>` con `role="checkbox"` y `aria-checked="true|false"` cuyo nombre accesible es el título de la tarea (texto). Es el elemento enfocable por teclado y el que anuncian los lectores de pantalla.
- Un click en **cualquier parte del `<li>`** (título, descripción, fecha, indicador, espacio vacío) alterna la tarea. Un único manejador en el `<li>` recibe también el click que genera el teclado sobre el control (Espacio o Enter), de modo que cada acción dispara exactamente una petición.
- Los botones Editar y Eliminar son hermanos del control y detienen la propagación (`stopPropagation`), igual que todo el contenido del modo edición y del diálogo de confirmación (`task-edit-delete.md`).
- Indicador de completada: texto del título tachado (`line-through`), tono atenuado e icono `faCircleCheck` (de `@fortawesome/free-solid-svg-icons`, empaquetado, vía `Icon`). Pendiente: círculo vacío dibujado con CSS (el paquete regular de Font Awesome no está instalado y `faCircle` sólido se vería como "marcado"). El estado nunca se comunica solo por color: lo expresan el tachado, el icono y `aria-checked`.
- La tarea no cambia de posición al completarse: el orden es el de la API (`tasks-list.md`).

## Estados de UI
| Estado | Cuándo | Qué ve el usuario |
|---|---|---|
| Pendiente | `completed: false` | Círculo vacío, título normal, `aria-checked="false"`. |
| Completada | `completed: true` | Icono de check, título tachado y atenuado, `aria-checked="true"`. |
| Guardando (optimista) | Tras el click y hasta la respuesta | Ya se ve el estado nuevo, con `aria-busy`; nuevos clicks sobre esa tarea se ignoran hasta terminar. |
| Error | Fallo de la operación | La tarea vuelve a su estado anterior y el aviso explica el error. |
| Tarea inexistente | `404` | La tarea desaparece de la lista y el aviso informa "La tarea ya no existe." |
| Sesión inválida | `401` | No es un estado de la tarea: aplica la política de `login.md`. |

## Criterios de aceptación
Alternar con click
- AC-01: WHEN el usuario hace click en cualquier parte de una tarea confirmada que no sea Editar ni Eliminar, THE SYSTEM SHALL llamar exactamente una vez a `PATCH /tasks/{id}` con `Authorization: Bearer` y un cuerpo que contiene solo `completed` con el valor opuesto al actual.
- AC-02: WHEN el usuario hace click sobre "Editar" o "Eliminar" de una tarea, THE SYSTEM SHALL NOT llamar a `updateTask` con `completed` (la propagación se detiene).
- AC-03: WHEN el usuario interactúa con los campos o botones del modo edición, o con el diálogo de confirmación de eliminar, THE SYSTEM SHALL NOT alternar la tarea.
- AC-04: THE SYSTEM SHALL NOT enviar `userId`, `id`, `createdAt`, `updatedAt` ni `completedAt` al alternar.

Optimismo e indicador
- AC-05: WHEN el usuario alterna una tarea, THE SYSTEM SHALL, antes de recibir la respuesta, mostrar el estado nuevo: título tachado y atenuado más icono de check al completar, o título normal y círculo vacío al descompletar, y actualizar `aria-checked`.
- AC-06: THE SYSTEM SHALL expresar el estado de completada con tachado, icono y `aria-checked`, y no solo con el color.
- AC-07: WHEN `updateTask` responde `200`, THE SYSTEM SHALL sustituir la tarea por la devuelta por el servidor, sin alterar su posición en la lista, y volver a pedir `listTasks` para reconciliar.
- AC-08: WHEN la tarea devuelta trae `completedAt` omitido o `null` con `completed: false`, THE SYSTEM SHALL mostrarla igual, sin error ni fecha inválida.
- AC-09: WHILE una operación sobre una tarea está pendiente, THE SYSTEM SHALL ignorar nuevos clicks sobre esa misma tarea; las demás tareas siguen siendo operables.
- AC-10: WHILE una tarea está en estado "Guardando…" de su creación (sin `id` del servidor), THE SYSTEM SHALL NOT permitir alternarla.

Errores y rollback
- AC-11: WHEN `updateTask` responde `400`, `413`, `422`, `500` o falla por red, THE SYSTEM SHALL devolver la tarea a su estado anterior y mostrar en la región de avisos el mensaje genérico de escritura, sin el `message` del servidor.
- AC-12: WHEN `updateTask` responde `502 upstream_unavailable`, THE SYSTEM SHALL devolver la tarea a su estado anterior y mostrar "El servicio de tareas no está disponible…".
- AC-13: WHEN `updateTask` responde `504 upstream_timeout`, THE SYSTEM SHALL devolver la tarea a su estado anterior, mostrar "No pudimos confirmar si el cambio se guardó. Revisa tu lista antes de repetirlo." y volver a pedir `listTasks`.
- AC-14: WHEN `updateTask` responde `404 task_not_found`, THE SYSTEM SHALL quitar la tarea de la lista, mostrar "La tarea ya no existe." y volver a pedir `listTasks`.
- AC-15: THE SYSTEM SHALL NOT reintentar `updateTask` de forma automática.
- AC-16: WHEN una operación falla y se revierte, THE SYSTEM SHALL restaurar solo la tarea afectada y no alterar otras tareas ni otras operaciones en curso.

Sesión y seguridad (RNF-05)
- AC-17: WHEN `updateTask` responde `401 unauthorized`, THE SYSTEM SHALL delegar en la política ante `401` de `login.md` (se descartan el JWT y la caché), sin reenviar el cambio tras volver a iniciar sesión.
- AC-18: WHEN el título o la descripción de la tarea contienen marcado HTML (por ejemplo `<img src=x onerror=alert(1)>`), THE SYSTEM SHALL mostrarlos como texto también en estado completada, y usarlos solo como texto en el nombre accesible del control.
- AC-19: THE SYSTEM SHALL NOT guardar el JWT ni el estado de las tareas en `localStorage`, `sessionStorage` ni `IndexedDB` al alternar.

Accesibilidad
- AC-20: THE SYSTEM SHALL permitir alternar cada tarea solo con teclado: el control (`role="checkbox"`) es enfocable por tabulación, se activa con Espacio (y Enter) y provoca exactamente una petición por activación.
- AC-21: WHILE el usuario alterna una tarea con teclado, THE SYSTEM SHALL mantener el foco en el control de esa tarea (no se pierde al actualizar la lista).
- AC-22: THE SYSTEM SHALL anunciar el cambio de estado mediante `aria-checked` del control y NOT usar una alerta para un éxito.

Paginación (AC-23 añadido al implementar la paginación de `tasks-list.md`)
- AC-23: WHEN el usuario alterna una tarea de cualquier página cargada, THE SYSTEM SHALL cambiar su estado en su sitio, sin moverla de página ni reordenar la lista y sin pedir páginas nuevas por ello (la reconciliación es aparte); un error revierte solo esa tarea.

## Fuera de alcance
- Editar y eliminar (`task-edit-delete.md`); crear (`task-create.md`).
- Reordenar o agrupar las tareas completadas (la lista conserva el orden de la API).
- Mostrar la fecha de completado (`completedAt`).
- Marcar o desmarcar varias tareas a la vez; deshacer (más allá del rollback por error).
- Reintentos automáticos y sincronización entre pestañas.

## Supuestos
- **S-1.** Mientras una operación sobre una tarea está pendiente, los clicks sobre esa tarea se ignoran en lugar de encolarse (AC-09). Evita estados intermedios que un rollback pisaría; el coste es que un doble click rápido solo cuenta como uno.
- **S-2.** Seleccionar texto con el ratón dentro de una tarea también cuenta como click y la alterna; no se intenta distinguir arrastres.
- **S-3.** El nombre accesible del control es el título de la tarea; la descripción no forma parte de él.
- **S-4.** Un `422` o `400` no son esperables con el cuerpo `{ completed }`; se tratan como error genérico si ocurren.
- **S-5.** Iconos: solo `@fortawesome/free-solid-svg-icons`, ya instalado y empaquetado por Vite (nunca CDN, por la CSP).

## Pendiente de UX
Sally (`bmad-agent-ux-designer`) no estuvo disponible. Preguntas para el usuario antes de aprobar:
1. Indicador: ¿check relleno al completar y círculo vacío al pendiente (propuesta), casilla cuadrada, o solo tachado?
2. ¿Colores y atenuación de una tarea completada (gris, opacidad) y contraste mínimo exigido (WCAG AA)?
3. Todo el elemento es clicable: ¿se muestra cursor `pointer` y un efecto al pasar el ratón o al enfocar?
4. ¿Se muestra la descripción también tachada, o solo el título?
5. ¿Una animación breve al completar, o ninguna (preferencia de movimiento reducido)?
6. En táctil, un click accidental alterna la tarea: ¿se acepta (el usuario puede volver a pulsar) o se limita el área clicable al indicador y al título?

## Preguntas abiertas
Lo que bloquea la aprobación:
1. **PA-1. Clicks durante una operación pendiente.** Se propone ignorarlos (S-1). Alternativa: encolarlos y aplicar el último. ¿Se acepta la propuesta?
2. **PA-2. Pérdida de estado ante un `401` con re-login.** Es la pregunta PA-4 de `tasks-list.md`: tras el re-login la página se recarga y el cambio pendiente no se reenvía; el usuario debe repetir el click. ¿Se acepta?
3. **PA-3. Área clicable.** RF-07 dice "click sobre el elemento": se propone el `<li>` completo. ¿Se acepta, o solo indicador y título?

## Dudas de implementación (E5)
Lo que la spec dejó abierto o ambiguo al implementarla. No se cambió el comportamiento de la spec: se anota la decisión tomada y el usuario la confirma o la corrige.
- **D-1. Alcance de "ignorar clicks".** AC-09 habla de una operación pendiente de alternar; implementado para cualquier operación en vuelo sobre la tarea (editar, eliminar, alternar), y la tarea en creación tampoco responde (AC-10).
- **D-2. Doble guarda.** Además del estado pintado, el manejador consulta las mutaciones pendientes de la caché: dos clicks tan seguidos que el estado optimista aún no se pintó cuentan como uno.

## Trazabilidad
Pruebas implementadas en E5 y en verde. Usan MSW derivado de `gateway.yaml` (`contractResponse('updateTask', { status, example })`).

| AC | Requisito | operationId | Prueba |
|---|---|---|---|
| AC-01 | RF-07 | updateTask | `src/features/tasks/toggle-task.test.tsx` › un click envía solo completed opuesto |
| AC-02 | RF-07 | updateTask | `src/features/tasks/toggle-task.test.tsx` › Editar y Eliminar no alternan |
| AC-03 | RF-07 | updateTask | `src/features/tasks/toggle-task.test.tsx` › edición y diálogo no alternan |
| AC-04 | RF-07 | updateTask | `src/features/tasks/toggle-task.test.tsx` › sin campos de solo lectura |
| AC-05 | RF-07 | updateTask | `src/features/tasks/toggle-task.test.tsx` › estado nuevo al instante |
| AC-06 | RF-07 | — | `src/features/tasks/TaskItem.test.tsx` › tachado, icono y aria-checked |
| AC-07 | RF-07 | updateTask, listTasks | `src/features/tasks/toggle-task.test.tsx` › 200 sustituye, conserva posición y reconcilia |
| AC-08 | RF-07 | updateTask | `src/features/tasks/toggle-task.test.tsx` › completedAt omitido o null |
| AC-09 | RF-07 | updateTask | `src/features/tasks/toggle-task.test.tsx` › clicks ignorados mientras está pendiente |
| AC-10 | RF-04, RF-07 | updateTask | `src/features/tasks/toggle-task.test.tsx` › tarea en creación no alterna |
| AC-11 | RF-07 | updateTask | `src/features/tasks/toggle-task.test.tsx` › errores revierten |
| AC-12 | RF-07 | updateTask | `src/features/tasks/toggle-task.test.tsx` › 502 revierte |
| AC-13 | RF-07 | updateTask, listTasks | `src/features/tasks/toggle-task.test.tsx` › 504 revierte, avisa y refresca |
| AC-14 | RF-07 | updateTask | `src/features/tasks/toggle-task.test.tsx` › 404 quita la tarea |
| AC-15 | RF-07 | updateTask | `src/features/tasks/toggle-task.test.tsx` › sin reintento automático |
| AC-16 | RF-07 | updateTask | `src/features/tasks/toggle-task.test.tsx` › el rollback solo toca la tarea afectada |
| AC-17 | RF-08 | updateTask | `src/features/tasks/toggle-task.test.tsx` › 401 delega en la política y no reenvía |
| AC-18 | RNF-05 | updateTask | `src/features/tasks/xss.test.tsx` › payload XSS como texto en completada; `src/features/tasks/TaskItem.test.tsx` › nombres accesibles |
| AC-19 | RNF-05 | updateTask | `src/features/tasks/no-persistence.test.tsx` › nada en el almacenamiento |
| AC-20 | RF-07 | updateTask | `src/features/tasks/toggle-task.test.tsx` › teclado: Espacio y Enter, una petición |
| AC-21 | RF-07 | updateTask | `src/features/tasks/toggle-task.test.tsx` › el foco se conserva |
| AC-22 | RF-07 | — | `src/features/tasks/TaskItem.test.tsx` › estado por aria-checked, sin alerta; `src/features/tasks/toggle-task.test.tsx` › AC-22 |
| AC-23 | RF-07 | updateTask | `src/features/tasks/toggle-task.test.tsx` › AC-23: alterna en la segunda página, en su sitio y con rollback propio |
