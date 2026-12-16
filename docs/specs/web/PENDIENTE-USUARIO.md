# Qué debe decidir el usuario

Consolida en un solo lugar lo que bloquea la aprobación de las specs de `docs/specs/web/` (todas en `draft`). Cada pregunta enlaza la spec donde nació; la recomendación es del agente `ui` y no es una decisión. Cuando el usuario responda, el agente actualiza la spec correspondiente y solo entonces el usuario la pasa a `approved`.

Fecha de esta lista: 2026-12-16. Sally (`bmad-agent-ux-designer`) no estuvo disponible: las preguntas de UX están al final.

## A. Preguntas que bloquean la aprobación

| N.º | Spec | Pregunta | Recomendación del agente |
|---|---|---|---|
| 1 | `login.md` PA-1 | Cómo aplicar "máximo 2 intentos" del re-login silencioso, si `prompt=none` recarga la página y la única excepción de `sessionStorage` son `state`, `code_verifier` y el booleano de logout. A) contador solo en memoria (no cumple el 2 entre recargas); B) contador dentro del `state` (`<aleatorio>-n<k>`), sin ampliar la excepción; C) añadir una cuarta clave de `sessionStorage`, un entero sin secretos (`auth.silent_attempts`, 0 a 2). | **C** (más simple, robusto y fácil de probar; implica actualizar `apps/web/AGENTS.md`). Si no se quiere ampliar la excepción, **B**. A no cumple el requisito. |
| 2 | `login.md` PA-2, `layout-header.md` PA-4 | Marca de logout por pestaña: `sessionStorage` es por pestaña, así que una pestaña nueva tras cerrar sesión puede entrar sola por el re-login silencioso. ¿Se acepta? | Aceptar: es consecuencia de la decisión cerrada del ADR 0001. |
| 3 | `layout-header.md` PA-1 | ¿Se mantiene el correo (`email`) junto al nombre en el header? | Sí (el usuario ya confirmó "name y email"). |
| 4 | `layout-header.md` PA-2 | ¿Cerrar sesión sin confirmación? | Sí: RF-08 no la pide y el costo de volver a entrar es bajo. |
| 5 | `layout-header.md` PA-3 | Tras logout, ¿basta vaciar la caché y sustituir el historial, o se recarga la página? | Basta vaciar la caché y sustituir el historial (AC-12, AC-13). |
| 6 | `tasks-list.md` PA-1 | Fecha de creación: zona horaria del navegador (frente a UTC) y formato `dd-mmm-yy` / `hh:mm` con meses en español abreviados ("sep"). | Zona horaria del navegador y el formato indicado. |
| 7 | `tasks-list.md` PA-2 | ¿Reintento automático de lecturas (`listTasks`) o solo el botón "Reintentar"? | Solo manual. |
| 8 | `tasks-list.md` PA-3 | Región de avisos común sobre la lista para los errores de crear, editar, eliminar y alternar. ¿Se acepta este mecanismo? | Aceptar (una sola región `role="alert"` / `role="status"` con "Cerrar aviso"). |
| 9 | `tasks-list.md` PA-4, `task-create.md` PA-1, `task-edit-delete.md` PA-1, `task-toggle.md` PA-2 | Sesión que caduca a mitad de uso (JWT de 15 min, sin refresh): el primer `401` provoca un re-login que recarga la página; se pierde el texto escrito o la edición en curso y la operación fallida no se reenvía. ¿Se acepta esta limitación en la Fase 1? | Aceptar en la Fase 1. Guardar borradores exigiría ampliar `sessionStorage`, contra la decisión cerrada. El refresh de token es de la Fase 2 (RF-09). |
| 10 | `task-create.md` PA-2 | La UI recorta los espacios laterales de la descripción y la omite si queda vacía (el servidor no la recorta). ¿Se acepta? | Aceptar. |
| 11 | `task-create.md` PA-3 | Limpiar el formulario al enviar (optimista) y recuperar lo escrito si falla, en lugar de limpiarlo solo tras el `201`. | Aceptar la propuesta optimista. |
| 12 | `task-edit-delete.md` PA-2 | Confirmación de eliminar: diálogo propio accesible (requiere un componente nuevo en `libs`) o `confirm()` nativo. | Diálogo propio. |
| 13 | `task-edit-delete.md` PA-3 | ¿Se puede editar más de una tarea a la vez? | Sí (sin pérdida de datos y más simple). |
| 14 | `task-toggle.md` PA-1 | Clicks sobre una tarea con operación pendiente: ignorarlos o encolarlos. | Ignorarlos. |
| 15 | `task-toggle.md` PA-3 | Área clicable del toggle: el `<li>` completo (RF-07, "click sobre el elemento") o solo indicador y título. | El `<li>` completo; los botones Editar/Eliminar detienen la propagación. |

## B. Ya decididas por el usuario (2026-12-16, incorporadas)

- Ruta del callback `/auth/callback` (`SPA_CALLBACK_URL=<SPA_ORIGIN>/auth/callback`; local `http://localhost:5173/auth/callback`).
- Re-login silencioso tras un `401` solo si el JWT descartado ya no es vigente según el reloj local, con un máximo de 2 intentos (el mecanismo es la pregunta 1).
- El canje del código no se reintenta con el mismo código: si falla, el usuario vuelve a iniciar sesión.
- Nombre de la variable `VITE_GATEWAY_URL`.
- Antes: `state` y `code_verifier` temporalmente en `sessionStorage`; el JWT y `/me` solo con `name` y `email`; código de canje reutilizable dentro de 60 s (la UI no lo aprovecha); borrado físico con confirmación (análisis §7).

## C. Preguntas de UX para Sally o para el usuario

Las specs asumen lo mínimo; ninguna de estas respuestas cambia un criterio de aceptación salvo donde se indica.

| Spec | Tema | Propuesta por defecto del agente |
|---|---|---|
| `login.md` | Textos del login y de los 4 mensajes de error; botón con marca de Google (SVG propio) o botón propio; algo más que título y botón; `prompt=select_account` en el login explícito; spinner o esqueleto en "Restaurando sesión" (con o sin retardo); texto del mensaje tras el fallo del canje (sin "Reintentar") | Textos provisionales de la spec; botón propio con texto; solo título y botón; dejar que Google decida (sin `select_account`); spinner centrado a pantalla completa; mensaje genérico del mapa. |
| `layout-header.md` | Textos del header; qué mostrar en móvil; jerarquía nombre/correo; carga con spinner o esqueleto; título como enlace a `/` o texto; ancho máximo y paleta | Nombre en negrita y correo en gris debajo; spinner; título como texto; Tailwind por defecto con azul de acento. |
| `tasks-list.md` | Textos (vacío, errores, carga); spinner o esqueleto; vacío con o sin llamada a la acción; tarjeta o fila; posición de fecha y hora; descripción completa o truncada; texto largo partido o truncado y saltos de línea; avisos fijos, toasts o junto a la tarea; botones en móvil | Spinner; vacío solo texto; fila con fecha bajo el título; descripción completa con saltos de línea y palabras largas partidas; región de avisos fija; icono con etiqueta accesible en móvil. |
| `task-create.md` | Textos; formulario siempre visible o tras un botón "Nueva tarea"; contador de caracteres; marca visual de "Guardando…"; descripción de una línea creciente o varias filas; anuncio visual de "Tarea creada" | Siempre visible; sin contador, solo mensaje al enviar; atenuación más texto "Guardando…"; área de texto de 3 filas; anuncio solo para lectores de pantalla. |
| `task-edit-delete.md` | Textos; edición en línea o en diálogo; diálogo propio o `confirm()` (pregunta 12); una edición o varias (pregunta 13); botones en móvil; indicador de "Guardando" de la edición; foco tras eliminar (AC-20) | Edición en línea; diálogo propio con el título de la tarea; foco al siguiente "Eliminar". |
| `task-toggle.md` | Indicador (check relleno y círculo vacío, casilla, solo tachado); colores y contraste de completada; cursor y efecto hover/foco; descripción también tachada; animación; área clicable en táctil (pregunta 15) | Check relleno con círculo vacío; gris atenuado con contraste AA; cursor `pointer`; solo el título tachado; sin animación; `<li>` completo. |

## D. Efectos secundarios a tener presentes al aprobar

- Si se elige la opción C de la pregunta 1, hay que ampliar `apps/web/AGENTS.md` y `src/security/browser-storage.ts` (nueva clave, entero sin secretos), y el test de almacenamiento.
- Las specs de tareas necesitan componentes nuevos en `src/libs/` (`Textarea`, `ConfirmDialog` y, probablemente, un contenedor de aviso), exportados por el barrel `@libs`, con cobertura alta (RNF-03).
- `apps/web/.env.example` conserva el comentario "se confirma al aprobarla" sobre `VITE_GATEWAY_URL`; se actualiza al implementar `login.md` (carril `ui`, fuera de esta fase de specs).
- El gateway puede devolver `400` por parámetros de query desconocidos en algún `GET` aunque `gateway.yaml` no lo declare; la UI no envía query en `listTasks` y trata un `400` inesperado como error genérico. No se abrió ninguna petición a `gateway`.
- La nota `docs/handoffs/20261216-ui-a-gateway-ruta-callback-spa.md` sigue `open` hasta que `gateway` la confirme; refleja ya la decisión del usuario.
