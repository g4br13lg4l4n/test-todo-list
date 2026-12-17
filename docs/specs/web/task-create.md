---
feature: task-create
status: draft              # draft | approved | implemented. Solo el usuario la pasa a `approved`.
requirements: [RF-04, RF-03, RNF-03, RNF-05]
api: [createTask]
---

# Crear tarea

## Intención
Un usuario autenticado escribe un título (y, si quiere, una descripción), envía el formulario y la tarea aparece al instante arriba de la lista sin recargar la página (actualización optimista). Si el servidor la rechaza, la tarea desaparece, el formulario recupera lo escrito y se explica qué pasó.

Usa la estructura, el mapa de mensajes y la región de avisos de `tasks-list.md`. La política ante `401` está en `login.md`.

## Contrato
- `POST /tasks` (`createTask`), cuerpo `{ title, description? }` con `additionalProperties: false`: no admite `userId`, `id`, `completed` ni fechas.
- Reglas del servidor: `title` se recorta de espacios laterales antes de validar y debe tener de 1 a 200 caracteres; `description` es opcional, hasta 2000, y una descripción vacía equivale a no enviarla. La longitud se cuenta en caracteres Unicode (puntos de código), no en unidades UTF-16 de JavaScript. El servidor no recorta la descripción.
- Respuestas: `201` con la `Task` completa (`completed: false`); `400 invalid_request`; `401`; `413 payload_too_large`; `422 validation_failed` con `details[{ field, message }]`; `500`; `502 upstream_unavailable`; `504 upstream_timeout`.
- El `id` lo asigna el servicio: la UI nunca lo genera ni lo envía. Un identificador temporal solo existe en el cliente, para la tarea optimista, y no sale en ninguna petición.

## Estructura
- Formulario en la parte superior de `/`, siempre visible (también con la lista cargando, vacía o en error): campo "Título" (`Input` de `@libs`), campo "Descripción (opcional)" (área de texto; hace falta un componente `Textarea` en `@libs`, con etiqueta y mensaje de error como `Input`) y botón "Agregar tarea" (`Button`).
- Los errores de campo se muestran con el mensaje del propio campo (`aria-invalid`, `aria-describedby`, `role="alert"` como `Input`); el error general de la operación va en la región de avisos de `tasks-list.md`.
- Título y descripción se envían tal como los escribió el usuario (recortados, ver AC-06): la UI no sanea ni transforma el contenido; la defensa anti-XSS es mostrarlo siempre como texto.

## Estados de UI
| Estado | Cuándo | Qué ve el usuario |
|---|---|---|
| Inicial | Formulario sin interacción | Campos vacíos, botón "Agregar tarea" habilitado. Sin errores. |
| Con errores de validación | Envío con datos inválidos (cliente) o `422` (servidor) | Mensaje bajo cada campo inválido; el foco va al primer campo con error. No hay petición si el error es del cliente. |
| Guardando (optimista) | Tras un envío válido y hasta la respuesta | La tarea aparece arriba de la lista con el indicador "Guardando…" (`aria-busy`); aún no se puede completar, editar ni eliminar. El formulario ya está limpio y el foco vuelve a "Título". |
| Éxito | `201` | La tarea optimista pasa a ser la tarea real (con `id` y `createdAt` del servidor) y se anuncia "Tarea creada" en una región `role="status"`. |
| Error | `400`, `413`, `5xx`, red, `422` | La tarea optimista desaparece, el formulario recupera lo enviado (si el usuario no ha escrito otra cosa) y el aviso explica el error (mapa de `tasks-list.md`). |
| Sesión inválida | `401` | No es un estado del formulario: aplica la política de `login.md`. |

## Criterios de aceptación
Formulario
- AC-01: WHEN un usuario autenticado abre `/`, THE SYSTEM SHALL mostrar el formulario con los campos "Título" y "Descripción (opcional)" etiquetados y el botón "Agregar tarea", sin esperar a que cargue la lista.
- AC-02: WHEN el usuario pulsa Enter con el foco en "Título" o activa el botón con teclado, THE SYSTEM SHALL enviar el formulario (envío nativo de `<form>`, no solo `onClick`).

Validación en el cliente (alineada con el contrato)
- AC-03: IF el título, tras recortar espacios, está vacío, THEN THE SYSTEM SHALL no llamar a `createTask`, mostrar el error del campo "Título" y mover el foco a ese campo.
- AC-04: IF el título, tras recortar, tiene más de 200 caracteres Unicode, THEN THE SYSTEM SHALL no llamar a `createTask` y mostrar el error del campo "Título".
- AC-05: IF la descripción tiene más de 2000 caracteres Unicode, THEN THE SYSTEM SHALL no llamar a `createTask` y mostrar el error del campo "Descripción".
- AC-06: WHEN el título es válido, THE SYSTEM SHALL contar la longitud en puntos de código (un título de 200 emojis de un solo punto de código es válido; uno de 201, no) y enviar el título recortado.
- AC-07: WHEN el valor de un campo con error pasa a ser válido, THE SYSTEM SHALL retirar su mensaje de error.

Envío y actualización optimista
- AC-08: WHEN el envío es válido, THE SYSTEM SHALL llamar exactamente una vez a `POST /tasks` con `Authorization: Bearer` y un cuerpo con solo `title` y, únicamente si la descripción no está vacía tras recortar, `description`; sin `userId`, `id`, `completed` ni fechas.
- AC-09: WHEN se envía el formulario, THE SYSTEM SHALL, antes de recibir la respuesta, insertar la tarea arriba de la lista con el título y la descripción enviados, marcada "Guardando…", limpiar el formulario y devolver el foco a "Título".
- AC-10: WHILE la tarea está en estado "Guardando…", THE SYSTEM SHALL NOT permitir completarla, editarla ni eliminarla.
- AC-11: WHEN `createTask` responde `201`, THE SYSTEM SHALL sustituir la tarea optimista por la tarea devuelta, sin duplicados ni parpadeo del orden, y anunciar "Tarea creada" en una región `role="status"`.
- AC-12: WHEN la operación termina (éxito o error), THE SYSTEM SHALL reconciliar la lista volviendo a pedir `listTasks` (todas las páginas ya cargadas: `tasks-list.md` AC-39), de modo que el resultado final coincida con el servidor y no haya tareas duplicadas.
- AC-13: WHEN el usuario envía dos tareas seguidas antes de que responda la primera, THE SYSTEM SHALL mostrar ambas tareas optimistas y confirmar o revertir cada una de forma independiente.

Errores y rollback
- AC-14: WHEN `createTask` responde `422 validation_failed`, THE SYSTEM SHALL quitar la tarea optimista, recuperar el contenido enviado en el formulario y mostrar un error en cada campo indicado en `details[].field` (`title` o `description`) con un texto propio de la UI elegido por `field`, nunca con `details[].message`.
- AC-15: IF el `field` de un detalle no es `title` ni `description`, THEN THE SYSTEM SHALL mostrar el error genérico de escritura en la región de avisos.
- AC-16: WHEN `createTask` responde `400`, `413`, `500` o falla por red, THE SYSTEM SHALL quitar la tarea optimista, recuperar el contenido enviado y mostrar en la región de avisos el mensaje genérico de escritura, sin el `message` del servidor.
- AC-17: WHEN `createTask` responde `502 upstream_unavailable`, THE SYSTEM SHALL quitar la tarea optimista, recuperar el contenido enviado y mostrar "El servicio de tareas no está disponible…".
- AC-18: WHEN `createTask` responde `504 upstream_timeout`, THE SYSTEM SHALL quitar la tarea optimista, recuperar el contenido enviado, mostrar "No pudimos confirmar si el cambio se guardó. Revisa tu lista antes de repetirlo." y volver a pedir `listTasks` (la tarea puede haberse creado).
- AC-19: WHEN se recupera el contenido enviado tras un error, THE SYSTEM SHALL no sobrescribir lo que el usuario haya escrito mientras tanto en el formulario.
- AC-20: THE SYSTEM SHALL NOT reintentar `createTask` de forma automática en ningún caso (se evita crear duplicados).
- AC-21: WHEN un error revierte la tarea optimista, THE SYSTEM SHALL no alterar ninguna otra tarea de la lista ni otra operación en curso.

Sesión y seguridad (RNF-05)
- AC-22: WHEN `createTask` responde `401 unauthorized`, THE SYSTEM SHALL descartar la tarea optimista y delegar en la política ante `401` de `login.md`, sin reenviar la petición después de volver a iniciar sesión.
- AC-23: WHEN el título o la descripción enviados contienen marcado HTML (por ejemplo `<img src=x onerror=alert(1)>`), THE SYSTEM SHALL enviarlos sin modificar y mostrarlos como texto en la tarea optimista y en la confirmada, sin crear elementos ni ejecutar nada.
- AC-24: THE SYSTEM SHALL NOT guardar el JWT, ni el texto escrito en el formulario, ni la tarea creada en `localStorage`, `sessionStorage` ni `IndexedDB`.

Accesibilidad
- AC-25: THE SYSTEM SHALL asociar cada mensaje de error de campo con su campo (`aria-invalid`, `aria-describedby`) y permitir completar todo el flujo (escribir, enviar, corregir) solo con teclado.

Paginación (AC-26 y AC-27 añadidos al implementar la paginación de `tasks-list.md`)
- AC-26: WHEN el usuario crea una tarea y la lista tiene una o más páginas cargadas (con o sin `nextCursor`), THE SYSTEM SHALL insertar la tarea, optimista y luego confirmada, al principio de lo cargado (antes de las tareas de la primera página), sin reordenar las demás y sin pedir páginas nuevas por ello (la reconciliación de AC-12 es aparte).
- AC-27: IF la reconciliación o una página siguiente devuelve de nuevo la tarea ya creada (mismo `id`, en cualquier página), THEN THE SYSTEM SHALL mostrarla una sola vez (`tasks-list.md` AC-33).

## Fuera de alcance
- Edición, eliminación y alternar completada (`task-edit-delete.md`, `task-toggle.md`).
- Guardar borradores del formulario, ni siquiera en `sessionStorage`.
- Reintentar automáticamente o encolar creaciones sin conexión.
- Campos adicionales (fecha límite, etiquetas, prioridad); crear varias tareas a la vez.
- Contador visible de caracteres, salvo que el usuario lo pida (ver Pendiente de UX).

## Supuestos
- **S-1.** La UI recorta los espacios laterales de la descripción y la omite si queda vacía. El servidor no la recorta, así que es una decisión de la UI (ver PA-2).
- **S-2.** El formulario se limpia en el momento del envío (optimista) y recupera lo escrito si hay error; el resultado final es el mismo que limpiarlo solo tras el éxito, sin esperar a la red.
- **S-3.** Tras la confirmación o el error se vuelve a pedir `listTasks` para reconciliar (AC-12); si ese refetch falla, aplica el estado de error de la lista sin tocar el formulario.
- **S-4.** Un `400` o `413` no debería ocurrir con la validación del cliente; si ocurre se trata como error genérico.
- **S-5.** La longitud del título que ve el servidor puede diferir mínimamente de la del cliente en espacios raros (el servidor usa `TrimSpace` de Go y el cliente `trim` de JavaScript). Manda el servidor: un `422` se muestra como error de campo (AC-14).

## Pendiente de UX
Sally (`bmad-agent-ux-designer`) no estuvo disponible. Preguntas para el usuario antes de aprobar:
1. Textos finales: etiquetas "Título" y "Descripción (opcional)", botón "Agregar tarea", "Guardando…", "Tarea creada" y los mensajes de error de campo ("El título es obligatorio y admite hasta 200 caracteres", "La descripción admite hasta 2000 caracteres").
2. ¿Formulario siempre visible arriba (propuesta) o un botón "Nueva tarea" que lo abre?
3. ¿Contador de caracteres (por ejemplo "35/200") o solo el mensaje al enviar? ¿Se bloquea escribir al llegar al límite o se avisa?
4. Marca visual de la tarea en "Guardando…" (opacidad reducida, texto, spinner).
5. Descripción: ¿área de texto de una línea que crece, o varias filas fijas?
6. ¿El anuncio "Tarea creada" también se muestra visualmente (aviso breve) o solo para lectores de pantalla?

## Preguntas abiertas
Lo que bloquea la aprobación:
1. **PA-1. Pérdida de lo escrito ante un `401` con re-login.** Es la pregunta PA-4 de `tasks-list.md`: si el JWT caducó, el re-login recarga la página y se pierde el texto del formulario. No se guarda en `sessionStorage` (decisión cerrada). ¿Se acepta en la Fase 1?
2. **PA-2. Recorte de la descripción.** Se propone recortar los espacios laterales y omitirla si queda vacía. Alternativa: enviarla tal cual (solo omitir si es la cadena vacía). ¿Se acepta la propuesta?
3. **PA-3. Limpiar el formulario al enviar.** Se propone limpiarlo al instante (optimista) y recuperar lo escrito si falla. Alternativa: limpiarlo solo tras el `201`. ¿Se acepta la propuesta?

## Dudas de implementación (E5)
Lo que la spec dejó abierto o ambiguo al implementarla. No se cambió el comportamiento de la spec: se anota la decisión tomada y el usuario la confirma o la corrige.
- **D-1. `422` con el formulario ya ocupado.** AC-14 manda recuperar el contenido y marcar los campos; AC-19 manda no pisar lo que el usuario escribió mientras tanto. Si ambos chocan, implementado: no se pisa nada, no se marcan campos (el usuario está escribiendo otra tarea) y el fallo se explica con el mensaje genérico en la región de avisos.
- **D-2. Fecha de la tarea optimista.** La tarea en "Guardando…" no muestra fecha (`createdAt` no existe hasta el `201`); muestra solo "Guardando…". La spec no lo dice.
- **D-3.** Crear con la lista aún cargando o en error: ver D-2 de `tasks-list.md`.

## Trazabilidad
Pruebas implementadas en E5 y en verde. Usan MSW derivado de `gateway.yaml` (`contractResponse('createTask', { status, example })`).

| AC | Requisito | operationId | Prueba |
|---|---|---|---|
| AC-01 | RF-04 | — | `src/features/tasks/TaskForm.test.tsx` › campos y botón etiquetados, sin esperar a la lista |
| AC-02 | RF-04 | — | `src/features/tasks/TaskForm.test.tsx` › Enter y teclado envían el formulario |
| AC-03 | RF-04 | — | `src/features/tasks/TaskForm.test.tsx` › título vacío no envía |
| AC-04 | RF-04 | — | `src/features/tasks/TaskForm.test.tsx` › título de más de 200 no envía |
| AC-05 | RF-04 | — | `src/features/tasks/TaskForm.test.tsx` › descripción de más de 2000 no envía |
| AC-06 | RF-04 | createTask | `src/features/tasks/validation.test.ts` › longitud en puntos de código y recorte; `src/features/tasks/TaskForm.test.tsx` › 200 emojis son válidos |
| AC-07 | RF-04 | — | `src/features/tasks/TaskForm.test.tsx` › el error se retira al corregir |
| AC-08 | RF-04 | createTask | `src/features/tasks/TaskForm.test.tsx` › cuerpo con solo title y description válida |
| AC-09 | RF-04 | createTask | `src/features/tasks/create-task.test.tsx` › aparece al instante y limpia el formulario |
| AC-10 | RF-04 | createTask | `src/features/tasks/create-task.test.tsx` › la tarea pendiente no es operable |
| AC-11 | RF-04 | createTask | `src/features/tasks/create-task.test.tsx` › 201 sustituye la optimista |
| AC-12 | RF-04 | createTask, listTasks | `src/features/tasks/create-task.test.tsx` › reconcilia con listTasks sin duplicados |
| AC-13 | RF-04 | createTask | `src/features/tasks/create-task.test.tsx` › dos envíos seguidos |
| AC-14 | RF-04 | createTask | `src/features/tasks/create-task.test.tsx` › 422 con errores por campo |
| AC-15 | RF-04 | createTask | `src/features/tasks/create-task.test.tsx` › 422 con campo desconocido |
| AC-16 | RF-04 | createTask | `src/features/tasks/create-task.test.tsx` › 400, 413, 500 y red revierten |
| AC-17 | RF-04 | createTask | `src/features/tasks/create-task.test.tsx` › 502 revierte con mensaje de servicio |
| AC-18 | RF-04 | createTask, listTasks | `src/features/tasks/create-task.test.tsx` › 504 revierte, avisa y refresca |
| AC-19 | RF-04 | createTask | `src/features/tasks/create-task.test.tsx` › no pisa lo escrito tras un error |
| AC-20 | RF-04 | createTask | `src/features/tasks/create-task.test.tsx` › sin reintento automático |
| AC-21 | RF-04 | createTask | `src/features/tasks/create-task.test.tsx` › el rollback no toca otras tareas |
| AC-22 | RF-08 | createTask | `src/features/tasks/create-task.test.tsx` › 401 delega en la política y no reenvía |
| AC-23 | RNF-05 | createTask | `src/features/tasks/create-task.test.tsx` › payload XSS como texto |
| AC-24 | RNF-05 | createTask | `src/features/tasks/no-persistence.test.tsx` › nada de la tarea ni del JWT en el almacenamiento |
| AC-25 | RF-04 | — | `src/features/tasks/TaskForm.test.tsx` › errores asociados y uso solo con teclado |
| AC-26 | RF-03, RF-04 | createTask | `src/features/tasks/create-task.test.tsx` › AC-26: con varias páginas cargadas la tarea entra al principio, sin pedir más páginas |
| AC-27 | RF-03, RF-04 | createTask, listTasks | `src/features/tasks/create-task.test.tsx` › AC-27: si otra página trae la tarea creada se muestra una sola vez |
