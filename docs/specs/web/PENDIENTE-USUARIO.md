# Qué debe decidir el usuario

Consolida en un solo lugar lo que bloquea la aprobación de las specs de `docs/specs/web/`. Cada pregunta enlaza la spec donde nació; la recomendación es del agente `ui` y no es una decisión. Cuando el usuario responda, el agente actualiza la spec correspondiente y solo entonces el usuario la pasa a `approved`.

Estado a 2026-12-16:
- `login.md` y `layout-header.md`: todas sus preguntas están cerradas por el usuario (sección B); quedan en `draft` solo a la espera de que el usuario las pase a `approved`.
- `tasks-list.md`, `task-create.md`, `task-edit-delete.md` y `task-toggle.md`: siguen en `draft` con las preguntas de las secciones A y C.

Sally (`bmad-agent-ux-designer`) no estuvo disponible: las preguntas de UX de las tareas están en la sección C.

## A. Preguntas que bloquean la aprobación de las specs de tareas

| N.º | Spec | Pregunta | Recomendación del agente |
|---|---|---|---|
| 1 | `tasks-list.md` PA-1 | Fecha de creación: zona horaria del navegador (frente a UTC) y formato `dd-mmm-yy` / `hh:mm` con meses en español abreviados ("sep"). | Zona horaria del navegador y el formato indicado. |
| 2 | `tasks-list.md` PA-2 | ¿Reintento automático de lecturas (`listTasks`) o solo el botón "Reintentar"? | Solo manual. |
| 3 | `tasks-list.md` PA-3 | Región de avisos común sobre la lista para los errores de crear, editar, eliminar y alternar. ¿Se acepta este mecanismo? | Aceptar (una sola región `role="alert"` / `role="status"` con "Cerrar aviso"). |
| 4 | `tasks-list.md` PA-4, `task-create.md` PA-1, `task-edit-delete.md` PA-1, `task-toggle.md` PA-2 | Sesión que caduca a mitad de uso (JWT de 15 min, sin refresh): el primer `401` provoca un re-login que recarga la página; se pierde el texto escrito o la edición en curso y la operación fallida no se reenvía. ¿Se acepta esta limitación en la Fase 1? | Aceptar en la Fase 1. Guardar borradores exigiría ampliar `sessionStorage`, contra la decisión cerrada. El refresh de token es de la Fase 2 (RF-09). |
| 5 | `task-create.md` PA-2 | La UI recorta los espacios laterales de la descripción y la omite si queda vacía (el servidor no la recorta). ¿Se acepta? | Aceptar. |
| 6 | `task-create.md` PA-3 | Limpiar el formulario al enviar (optimista) y recuperar lo escrito si falla, en lugar de limpiarlo solo tras el `201`. | Aceptar la propuesta optimista. |
| 7 | `task-edit-delete.md` PA-2 | Confirmación de eliminar: diálogo propio con el componente `Modal` de `@libs` (el mismo del cierre de sesión) o `confirm()` nativo. | Diálogo propio con `Modal`. |
| 8 | `task-edit-delete.md` PA-3 | ¿Se puede editar más de una tarea a la vez? | Sí (sin pérdida de datos y más simple). |
| 9 | `task-toggle.md` PA-1 | Clicks sobre una tarea con operación pendiente: ignorarlos o encolarlos. | Ignorarlos. |
| 10 | `task-toggle.md` PA-3 | Área clicable del toggle: el `<li>` completo (RF-07, "click sobre el elemento") o solo indicador y título. | El `<li>` completo; los botones Editar/Eliminar detienen la propagación. |

## B. Decididas por el usuario (2026-12-16, incorporadas a las specs)

`login.md`:
- Ruta del callback `/auth/callback` (`SPA_CALLBACK_URL=<SPA_ORIGIN>/auth/callback`; local `http://localhost:5173/auth/callback`).
- Re-login silencioso tras un `401` solo si el JWT descartado ya no es vigente según el reloj local, con un máximo de 2 intentos consecutivos.
- Mecanismo del máximo de 2 intentos: el contador viaja en el sufijo `-n<k>` del `state`, sin ampliar `sessionStorage`.
- El canje del código no se reintenta con el mismo código: si falla, el usuario vuelve a iniciar sesión.
- Nombre de la variable `VITE_GATEWAY_URL`.
- UX: textos de la spec como definitivos; botón propio con texto (sin marca de Google); solo título y botón; sin `prompt=select_account`; `Spinner` a pantalla completa para "Restaurando sesión"; mensaje genérico tras fallo del canje.
- Marca de logout por pestaña: limitación aceptada.
- Antes: `state` y `code_verifier` temporalmente en `sessionStorage`; el JWT y `/me` solo con `name` y `email`; código de canje reutilizable dentro de 60 s (la UI no lo aprovecha); borrado físico con confirmación (análisis §7).

`layout-header.md`:
- El header muestra "Nombre | correo".
- Cerrar sesión lleva confirmación mediante un modal (componente `Modal` en `@libs`).
- Tras el logout: caché de TanStack Query vaciada e historial sustituido para que "Atrás" no recupere datos.
- Pestañas: una pestaña nueva puede entrar sola por el re-login silencioso con la sesión de Google activa; limitación aceptada.
- Textos, spinner de carga, título como texto y paleta por defecto: propuestas de la spec aceptadas.

## C. Preguntas de UX de las specs de tareas

Las specs asumen lo mínimo; ninguna de estas respuestas cambia un criterio de aceptación salvo donde se indica.

| Spec | Tema | Propuesta por defecto del agente |
|---|---|---|
| `tasks-list.md` | Textos (vacío, errores, carga); spinner o esqueleto; vacío con o sin llamada a la acción; tarjeta o fila; posición de fecha y hora; descripción completa o truncada; texto largo partido o truncado y saltos de línea; avisos fijos, toasts o junto a la tarea; botones en móvil | Spinner; vacío solo texto; fila con fecha bajo el título; descripción completa con saltos de línea y palabras largas partidas; región de avisos fija; icono con etiqueta accesible en móvil. |
| `task-create.md` | Textos; formulario siempre visible o tras un botón "Nueva tarea"; contador de caracteres; marca visual de "Guardando…"; descripción de una línea creciente o varias filas; anuncio visual de "Tarea creada" | Siempre visible; sin contador, solo mensaje al enviar; atenuación más texto "Guardando…"; área de texto de 3 filas; anuncio solo para lectores de pantalla. |
| `task-edit-delete.md` | Textos; edición en línea o en diálogo; confirmación propia o `confirm()` (pregunta 7); una edición o varias (pregunta 8); botones en móvil; indicador de "Guardando" de la edición; foco tras eliminar (AC-20) | Edición en línea; diálogo propio con el título de la tarea; foco al siguiente "Eliminar". |
| `task-toggle.md` | Indicador (check relleno y círculo vacío, casilla, solo tachado); colores y contraste de completada; cursor y efecto hover/foco; descripción también tachada; animación; área clicable en táctil (pregunta 10) | Check relleno con círculo vacío; gris atenuado con contraste AA; cursor `pointer`; solo el título tachado; sin animación; `<li>` completo. |

## C bis. Dudas surgidas al implementar E5

Las cuatro specs de tareas pasaron a `implemented`. Al implementarlas quedaron estas decisiones abiertas, detalladas en la sección "Dudas de implementación (E5)" de cada spec; ninguna cambia un criterio de aceptación:

- `tasks-list.md` D-1: la política ante `401` no vacía la caché de tareas (`login.md` solo pide descartar el JWT y cancelar consultas; `task-edit-delete.md` AC-27 habla de "descartar la caché").
- `tasks-list.md` D-2: la tarea optimista solo se ve cuando la lista ya cargó.
- `task-create.md` D-1: un `422` cuando el usuario ya escribió otra cosa no pisa el formulario y se explica con el aviso genérico.
- `task-edit-delete.md` D-1 a D-4: botones con `aria-disabled` (no `disabled`) durante una operación pendiente, frase del diálogo de eliminar, `422` con campo desconocido en edición y foco tras eliminar.

## D. Efectos secundarios a tener presentes

- El componente `Modal` de `@libs` (definido en `layout-header.md`) debe cubrir `role="dialog"`/`alertdialog`, `aria-modal`, título y descripción accesibles, foco inicial y atrapado, fondo inerte, Escape, click en el fondo, devolución del foco y bloqueo del desplazamiento, con cobertura alta (RNF-03). Se reutiliza en la confirmación de eliminar.
- Las specs de tareas necesitan además componentes nuevos en `src/libs/` (`Textarea` y, probablemente, un contenedor de aviso), exportados por el barrel `@libs`.
- `apps/web/.env.example` conserva el comentario "se confirma al aprobarla" sobre `VITE_GATEWAY_URL`; se actualiza al implementar `login.md` (carril `ui`, fuera de esta fase de specs).
- El `state` pasa a tener el sufijo `-n<k>`: el gateway lo trata como opaco (solo valida el formato de 16 a 128 caracteres de `[A-Za-z0-9_-]`), por lo que no hay cambio de contrato.
- El gateway puede devolver `400` por parámetros de query desconocidos en algún `GET` aunque `gateway.yaml` no lo declare; la UI no envía query en `listTasks` y trata un `400` inesperado como error genérico. No se abrió ninguna petición a `gateway`.
- La nota `docs/handoffs/20261216-ui-a-gateway-ruta-callback-spa.md` sigue `open` hasta que `gateway` la confirme; refleja ya la decisión del usuario.
