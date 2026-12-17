---
feature: task-edit-delete
status: draft              # draft | approved | implemented. Solo el usuario la pasa a `approved`.
requirements: [RF-05, RF-06, RNF-03, RNF-05]
api: [updateTask, deleteTask]
---

# Editar y eliminar tarea

## Intención
Un usuario autenticado cambia el título y la descripción de una tarea (RF-05) o la elimina tras confirmar (RF-06). Ambas operaciones se reflejan al instante en la lista (actualización optimista) y, si el servidor las rechaza, la lista vuelve a su estado anterior y se explica el motivo.

Usa la estructura, el mapa de mensajes y la región de avisos de `tasks-list.md`. Alternar completada es `task-toggle.md`. La política ante `401` está en `login.md`.

## Contrato
- `PATCH /tasks/{id}` (`updateTask`), cuerpo con uno o más de `title`, `description` (`null` la elimina) y `completed`; los omitidos no cambian. No admite `userId`, `id`, `createdAt`, `updatedAt` ni `completedAt` (se rechazan con `400`). Un cuerpo `{}` produce `422`. Respuestas: `200` con la `Task` completa, `400`, `401`, `404 task_not_found`, `413`, `422 validation_failed` (con `details`), `500`, `502`, `504`.
- `DELETE /tasks/{id}` (`deleteTask`): borrado **físico e irreversible**; la confirmación es responsabilidad del SPA. Respuestas: `204` sin cuerpo, `400`, `401`, `404 task_not_found` (también si ya se eliminó), `500`, `502`, `504`.
- Reglas de validación como en `task-create.md`: título de 1 a 200 caracteres Unicode tras recortar, descripción de hasta 2000.
- `404` es idéntico para tarea inexistente y de otro usuario: la UI no distingue ni deduce nada.
- Una actualización sin cambios efectivos devuelve `200` y no cambia `updatedAt`; aun así la UI evita enviarla (AC-06).

## Estructura
- Cada tarea del listado tiene dos botones, a la derecha: "Editar" (icono `faPen`) y "Eliminar" (icono `faTrash`), construidos con `Button` e `Icon` de `@libs` (iconos de `@fortawesome/free-solid-svg-icons`, empaquetados). El icono es decorativo; el nombre accesible incluye el título como texto: "Editar tarea: <título>" y "Eliminar tarea: <título>".
- **Edición en línea:** al pulsar "Editar", el elemento sustituye título y descripción por los campos "Título" y "Descripción (opcional)" (los mismos `Input` y `Textarea` de `task-create.md`) con los valores actuales, más los botones "Guardar" y "Cancelar".
- **Confirmación de eliminación:** un diálogo modal accesible (`role="alertdialog"`) construido con el componente `Modal` de `@libs` definido en `layout-header.md` (que también sirve a la confirmación de cerrar sesión; cubre foco atrapado, Escape, click en el fondo y devolución del foco), con el título de la tarea como texto, el aviso "Esta acción no se puede deshacer" y los botones "Cancelar" y "Eliminar".
- Los botones Editar y Eliminar, y todo lo que hay dentro del modo edición y del diálogo, detienen la propagación del evento para no disparar el toggle de completar (RF-07).
- Sin textos de usuario como HTML: título y descripción, también dentro del diálogo y de los nombres accesibles, son siempre texto.

## Estados de UI
| Estado | Cuándo | Qué ve el usuario |
|---|---|---|
| Lectura | Estado normal de una tarea | Título, descripción, fecha y botones Editar y Eliminar. |
| Editando | Tras pulsar "Editar" | Campos con los valores actuales (foco en "Título"), botones "Guardar" y "Cancelar". Sin errores de campo. |
| Editando con errores | Validación del cliente o `422` | Mensaje bajo cada campo inválido; el foco va al primero. |
| Guardando (optimista) | Tras "Guardar" válido y hasta la respuesta | El elemento ya muestra los valores nuevos, en modo lectura, con `aria-busy`; no se puede completar, editar ni eliminar hasta que termine. |
| Confirmando eliminación | Tras pulsar "Eliminar" | Diálogo modal con el título de la tarea y las acciones "Cancelar" (foco inicial) y "Eliminar". |
| Eliminando (optimista) | Tras confirmar y hasta la respuesta | La tarea ya no está en la lista. |
| Error | Fallo de la operación | La tarea vuelve a su estado y posición anteriores (o reabre la edición con lo escrito) y el aviso explica el error. |
| Tarea inexistente | `404` | La tarea desaparece de la lista y el aviso informa "La tarea ya no existe." |
| Sesión inválida | `401` | No es un estado de la tarea: aplica la política de `login.md`. |

## Criterios de aceptación
Editar: abrir y cancelar
- AC-01: THE SYSTEM SHALL mostrar en cada tarea confirmada un botón "Editar" con nombre accesible "Editar tarea: <título>", con icono decorativo y operable con teclado.
- AC-02: WHEN el usuario pulsa "Editar", THE SYSTEM SHALL mostrar los campos de título y descripción con los valores actuales (descripción vacía si la tarea no tiene) y mover el foco a "Título".
- AC-03: WHEN el usuario pulsa "Cancelar" o la tecla Escape en modo edición, THE SYSTEM SHALL cerrar la edición, descartar los cambios sin llamar a `updateTask` y devolver el foco al botón "Editar".

Editar: validación y envío
- AC-04: IF al guardar el título, tras recortar, está vacío o tiene más de 200 caracteres Unicode, o la descripción tiene más de 2000, THEN THE SYSTEM SHALL no llamar a `updateTask` y mostrar el error en el campo correspondiente.
- AC-05: WHEN el usuario guarda con título y descripción iguales a los actuales (comparados tras recortar), THE SYSTEM SHALL cerrar la edición sin llamar a `updateTask`.
- AC-06: WHEN el usuario guarda cambios válidos, THE SYSTEM SHALL llamar exactamente una vez a `PATCH /tasks/{id}` con `Authorization: Bearer` y solo los campos modificados entre `title` y `description`, sin `userId`, `id`, `completed`, `createdAt`, `updatedAt` ni `completedAt`.
- AC-07: WHEN el usuario deja la descripción vacía (tras recortar) y la tarea tenía una, THE SYSTEM SHALL enviar `description: null`; WHEN la tarea no tenía descripción y sigue vacía, THE SYSTEM SHALL no enviar `description`.
- AC-08: WHEN el usuario guarda un cambio válido, THE SYSTEM SHALL, antes de recibir la respuesta, mostrar los valores nuevos en modo lectura con `aria-busy`, y devolver el foco al botón "Editar".
- AC-09: WHILE una operación sobre una tarea está pendiente, THE SYSTEM SHALL NOT permitir completarla, editarla ni eliminarla.
- AC-10: WHEN `updateTask` responde `200`, THE SYSTEM SHALL sustituir la tarea por la devuelta por el servidor y volver a pedir `listTasks` para reconciliar sin duplicados.

Editar: errores y rollback
- AC-11: WHEN `updateTask` responde `422 validation_failed`, THE SYSTEM SHALL restaurar los valores anteriores de la tarea, reabrir la edición con lo que escribió el usuario y mostrar un error en cada campo de `details[].field` (`title` o `description`) con texto propio de la UI elegido por `field`, nunca `details[].message`.
- AC-12: WHEN `updateTask` responde `400`, `413`, `500` o falla por red, THE SYSTEM SHALL restaurar los valores anteriores, reabrir la edición con lo escrito y mostrar en la región de avisos el mensaje genérico de escritura, sin el `message` del servidor.
- AC-13: WHEN `updateTask` responde `502 upstream_unavailable`, THE SYSTEM SHALL restaurar los valores anteriores, reabrir la edición con lo escrito y mostrar "El servicio de tareas no está disponible…".
- AC-14: WHEN `updateTask` responde `504 upstream_timeout`, THE SYSTEM SHALL restaurar los valores anteriores, reabrir la edición con lo escrito, mostrar "No pudimos confirmar si el cambio se guardó. Revisa tu lista antes de repetirlo." y volver a pedir `listTasks`.
- AC-15: WHEN `updateTask` responde `404 task_not_found`, THE SYSTEM SHALL quitar la tarea de la lista, mostrar "La tarea ya no existe." y volver a pedir `listTasks`, sin reabrir la edición.

Eliminar
- AC-16: THE SYSTEM SHALL mostrar en cada tarea confirmada un botón "Eliminar" con nombre accesible "Eliminar tarea: <título>", con icono decorativo y operable con teclado.
- AC-17: WHEN el usuario pulsa "Eliminar", THE SYSTEM SHALL abrir un diálogo modal (`role="alertdialog"`) con el título de la tarea y el aviso "Esta acción no se puede deshacer", sin llamar a `deleteTask`, con el foco inicial en "Cancelar" y el foco contenido dentro del diálogo.
- AC-18: WHEN el usuario pulsa "Cancelar", la tecla Escape o fuera del diálogo, THE SYSTEM SHALL cerrar el diálogo sin llamar a `deleteTask` y devolver el foco al botón "Eliminar" de esa tarea.
- AC-19: WHEN el usuario confirma, THE SYSTEM SHALL llamar exactamente una vez a `DELETE /tasks/{id}` con `Authorization: Bearer`, cerrar el diálogo y quitar la tarea de la lista antes de recibir la respuesta.
- AC-20: WHEN la tarea eliminada deja la lista, THE SYSTEM SHALL mover el foco al botón "Eliminar" de la tarea siguiente, o de la anterior si era la última, o al campo "Título" del formulario si la lista queda vacía (el foco nunca se pierde en `body`).
- AC-21: WHEN `deleteTask` responde `204`, THE SYSTEM SHALL mantener la tarea eliminada y volver a pedir `listTasks` para reconciliar.
- AC-22: WHEN `deleteTask` responde `404 task_not_found`, THE SYSTEM SHALL mantener la tarea fuera de la lista (la tarea ya no existe), mostrar "La tarea ya no existe." y no revertir.
- AC-23: WHEN `deleteTask` responde `400`, `500`, `502`, `504` o falla por red, THE SYSTEM SHALL devolver la tarea a su posición original en la lista y mostrar el mensaje correspondiente del mapa de `tasks-list.md`.
- AC-24: WHEN `deleteTask` responde `504 upstream_timeout`, THE SYSTEM SHALL, además, volver a pedir `listTasks` para saber si la tarea sigue existiendo y mostrar "No pudimos confirmar si el cambio se guardó. Revisa tu lista antes de repetirlo.".
- AC-25: THE SYSTEM SHALL NOT reintentar `updateTask` ni `deleteTask` de forma automática.

Propagación, sesión y seguridad (RNF-05)
- AC-26: WHEN el usuario pulsa "Editar" o "Eliminar", o interactúa con los campos, botones o diálogo de edición o eliminación, THE SYSTEM SHALL detener la propagación del evento: ninguna de esas interacciones llama a `updateTask` con `completed` ni cambia el estado de completada.
- AC-27: WHEN `updateTask` o `deleteTask` responden `401 unauthorized`, THE SYSTEM SHALL dejar la lista sin cambios definitivos (se descarta la caché con la política de `login.md`) y delegar en esa política, sin reenviar la operación tras volver a iniciar sesión.
- AC-28: WHEN el título o la descripción contienen marcado HTML (por ejemplo `<img src=x onerror=alert(1)>`), THE SYSTEM SHALL mostrarlos como texto en el modo edición, en la tarea guardada, en el diálogo de confirmación y en los nombres accesibles de los botones, sin crear elementos ni ejecutar nada.
- AC-29: THE SYSTEM SHALL NOT guardar el JWT, el texto en edición ni los datos de las tareas en `localStorage`, `sessionStorage` ni `IndexedDB`.
- AC-30: WHEN una operación falla y se revierte, THE SYSTEM SHALL no alterar otras tareas de la lista ni otras operaciones en curso.

Paginación (AC-31 y AC-32 añadidos al implementar la paginación de `tasks-list.md`)
- AC-31: WHEN el usuario edita o elimina una tarea de cualquier página cargada, THE SYSTEM SHALL aplicar el cambio en su sitio (la caché paginada) sin mover tareas entre páginas, sin reordenar y sin pedir páginas nuevas por ello (la reconciliación de AC-21 y AC-24 es aparte); un rollback devuelve la tarea a su posición en su página.
- AC-32: WHEN se elimina una tarea con `nextCursor` pendiente, THE SYSTEM SHALL seguir pidiendo la página siguiente con el `nextCursor` que tenga la caché en ese momento (un cursor es una posición, no una referencia a una tarea: eliminar una tarea no lo invalida) y NOT mostrar duplicados ni huecos.

## Fuera de alcance
- Alternar `completed` (`task-toggle.md`); crear (`task-create.md`).
- Deshacer una eliminación, papelera o borrado lógico (decisión del análisis §7: borrado físico).
- Eliminar o editar varias tareas a la vez.
- Edición de otros campos (`completed` salvo toggle, fechas, `id`).
- Reintentos automáticos y resolución de conflictos entre pestañas o dispositivos.

## Supuestos
- **S-1.** `description: null` solo se envía cuando la descripción existía y el usuario la vació; nunca se envía `description: ""`.
- **S-2.** Se puede abrir la edición de más de una tarea a la vez, cada una con su estado local; las operaciones pendientes bloquean solo a su tarea.
- **S-3.** Tras `404` en la edición, el texto escrito se pierde (la tarea ya no existe): es lo esperable.
- **S-4.** Un `400 invalid_request` al editar no debería ocurrir con la validación del cliente; se trata como error genérico.

## Pendiente de UX
Sally (`bmad-agent-ux-designer`) no estuvo disponible. Preguntas para el usuario antes de aprobar:
1. Textos finales: "Editar", "Eliminar", "Guardar", "Cancelar", aviso de confirmación, "La tarea ya no existe.", mensajes de error de campo.
2. ¿Edición en línea dentro del elemento (propuesta) o en un diálogo?
3. Confirmación de eliminar: ¿diálogo propio (propuesta, accesible y comprobable en pruebas) o el `confirm()` del navegador? ¿El texto cita el título de la tarea?
4. ¿Se puede editar más de una tarea a la vez, o abrir una cierra las demás?
5. Botones en móvil: ¿texto e icono, o solo icono con etiqueta accesible? ¿Tamaño mínimo táctil?
6. Estado "Guardando" de una tarea editada: ¿indicador visual propio o basta la atenuación?
7. Foco tras eliminar (AC-20): ¿se acepta mover el foco al siguiente "Eliminar", o se prefiere llevarlo a la lista?

## Preguntas abiertas
Lo que bloquea la aprobación:
1. **PA-1. Pérdida de lo no guardado ante un `401` con re-login.** Misma pregunta que PA-4 de `tasks-list.md`: el re-login recarga la página y se pierde la edición en curso. ¿Se acepta en la Fase 1?
2. **PA-2. Confirmación con diálogo propio o `confirm()` nativo.** Se propone diálogo propio con el componente `Modal` de `@libs` (ya requerido por `layout-header.md`). ¿Se acepta?
3. **PA-3. Una edición a la vez o varias.** Se propone permitir varias (S-2). ¿Se acepta?

## Dudas de implementación (E5)
Lo que la spec dejó abierto o ambiguo al implementarla. No se cambió el comportamiento de la spec: se anota la decisión tomada y el usuario la confirma o la corrige.
- **D-1. Botones "no operables" durante una operación pendiente.** Implementado con `aria-disabled` y guarda en el manejador, no con `disabled`: AC-08 devuelve el foco al botón "Editar" mientras la tarea sigue en "Guardando", y un botón `disabled` no admite foco.
- **D-2. Texto del diálogo de eliminar.** La spec pide el título de la tarea y el aviso "Esta acción no se puede deshacer", sin fijar la frase. Implementado: encabezado `¿Eliminar "<título>"?` y descripción "Esta acción no se puede deshacer".
- **D-3. `422` de edición con un campo desconocido.** AC-11 solo cubre `title`/`description` (para crear, AC-15 de `task-create.md` manda el aviso genérico). Implementado igual que crear: restaura, reabre la edición con lo escrito y muestra el aviso genérico, sin errores de campo.
- **D-4. Foco tras eliminar (AC-20).** El "siguiente" botón "Eliminar" salta las tareas con una operación en vuelo (en "Guardando…", con o sin `id`).
- **D-5.** AC-27 y "se descarta la caché": resuelta, ver D-1 de `tasks-list.md`.

## Trazabilidad
Pruebas implementadas en E5 y en verde. Usan MSW derivado de `gateway.yaml` (`contractResponse('updateTask' | 'deleteTask', { status, example })`).

| AC | Requisito | operationId | Prueba |
|---|---|---|---|
| AC-01 | RF-05 | — | `src/features/tasks/TaskItem.test.tsx` › botón Editar accesible |
| AC-02 | RF-05 | — | `src/features/tasks/edit-task.test.tsx` › abre con los valores actuales y foco |
| AC-03 | RF-05 | — | `src/features/tasks/edit-task.test.tsx` › cancelar y Escape |
| AC-04 | RF-05 | — | `src/features/tasks/edit-task.test.tsx` › validación sin petición |
| AC-05 | RF-05 | — | `src/features/tasks/edit-task.test.tsx` › sin cambios no hay petición |
| AC-06 | RF-05 | updateTask | `src/features/tasks/edit-task.test.tsx` › PATCH con solo los campos cambiados |
| AC-07 | RF-05 | updateTask | `src/features/tasks/edit-task.test.tsx` › descripción vacía envía null |
| AC-08 | RF-05 | updateTask | `src/features/tasks/edit-task.test.tsx` › valores nuevos al instante |
| AC-09 | RF-05, RF-06 | updateTask, deleteTask | `src/features/tasks/pending-lock.test.tsx` › la tarea pendiente no es operable |
| AC-10 | RF-05 | updateTask, listTasks | `src/features/tasks/edit-task.test.tsx` › 200 sustituye y reconcilia |
| AC-11 | RF-05 | updateTask | `src/features/tasks/edit-task.test.tsx` › 422 por campo con rollback |
| AC-12 | RF-05 | updateTask | `src/features/tasks/edit-task.test.tsx` › 400, 413, 500 y red revierten |
| AC-13 | RF-05 | updateTask | `src/features/tasks/edit-task.test.tsx` › 502 revierte |
| AC-14 | RF-05 | updateTask, listTasks | `src/features/tasks/edit-task.test.tsx` › 504 revierte, avisa y refresca |
| AC-15 | RF-05 | updateTask | `src/features/tasks/edit-task.test.tsx` › 404 quita la tarea |
| AC-16 | RF-06 | — | `src/features/tasks/TaskItem.test.tsx` › botón Eliminar accesible |
| AC-17 | RF-06 | — | `src/features/tasks/delete-task.test.tsx` › diálogo de confirmación |
| AC-18 | RF-06 | — | `src/features/tasks/delete-task.test.tsx` › cancelar, Escape y click fuera sin petición |
| AC-19 | RF-06 | deleteTask | `src/features/tasks/delete-task.test.tsx` › confirmar elimina al instante |
| AC-20 | RF-06 | deleteTask | `src/features/tasks/delete-task.test.tsx` › gestión del foco |
| AC-21 | RF-06 | deleteTask, listTasks | `src/features/tasks/delete-task.test.tsx` › 204 mantiene y reconcilia |
| AC-22 | RF-06 | deleteTask | `src/features/tasks/delete-task.test.tsx` › 404 no revierte |
| AC-23 | RF-06 | deleteTask | `src/features/tasks/delete-task.test.tsx` › errores restauran la posición |
| AC-24 | RF-06 | deleteTask, listTasks | `src/features/tasks/delete-task.test.tsx` › 504 avisa y refresca |
| AC-25 | RF-05, RF-06 | updateTask, deleteTask | `src/features/tasks/delete-task.test.tsx` › sin reintento automático; `src/features/tasks/edit-task.test.tsx` › sin reintento automático |
| AC-26 | RF-07 | updateTask | `src/features/tasks/TaskItem.test.tsx` › editar y eliminar no alternan; `src/features/tasks/toggle-task.test.tsx` › AC-02 y AC-03 |
| AC-27 | RF-08 | updateTask, deleteTask | `src/features/tasks/edit-task.test.tsx` › 401 delega en la política; `src/features/tasks/delete-task.test.tsx` › 401 delega en la política |
| AC-28 | RNF-05 | updateTask, deleteTask | `src/features/tasks/xss.test.tsx` › payload XSS como texto en edición, diálogo y nombres; `src/features/tasks/TaskItem.test.tsx` › nombres accesibles |
| AC-29 | RNF-05 | updateTask, deleteTask | `src/features/tasks/no-persistence.test.tsx` › nada en el almacenamiento |
| AC-30 | RF-05, RF-06 | updateTask, deleteTask | `src/features/tasks/pending-lock.test.tsx` › el rollback no toca otras tareas; `src/features/tasks/delete-task.test.tsx` › AC-30 |
| AC-31 | RF-05, RF-06 | updateTask, deleteTask | `src/features/tasks/edit-task.test.tsx` › AC-31: edita en la segunda página; `src/features/tasks/delete-task.test.tsx` › AC-31: elimina en la segunda página y el rollback conserva la posición |
| AC-32 | RF-06 | deleteTask, listTasks | `src/features/tasks/delete-task.test.tsx` › AC-32: eliminar no invalida el cursor emitido |
