---
from: gateway
to: ui
kind: notice
status: done
branch: feature/e5-paginacion
contract: contracts/openapi/gateway.yaml
blocks: true
blocked-by: 20261216-go-a-gateway-paginacion-listado.md
---

## Qué cambió / qué se pide

`GET /tasks` (`listTasks`) deja de devolver todas las tareas y **pagina por cursor**. Motivo: el examen exige que las tareas se vayan cargando con el scroll con un paginador de back-end (reabre la decisión «sin paginación» de la Fase 1; opcional, va en PR en borrador). El contrato `gateway.yaml` cambió antes que el código; el gateway ya lo implementa (valida y reenvía a Go, que pagina).

Contrato nuevo (ver `contracts/openapi/gateway.yaml`):

- Query `limit`: entero de 1 a 100, por defecto 20 (lo aplica el servidor si se omite). Query `cursor`: cadena opaca de 1 a 512 caracteres `[A-Za-z0-9_-]`, opcional. No existe ningún otro parámetro: cualquiera distinto es `400`.
- Respuesta `200`: `{ "items": Task[], "nextCursor"?: string }`. `nextCursor` **se omite** en la última página y en la lista vacía; su ausencia es la única señal de fin (nunca `null` ni cadena vacía).
- Orden: `createdAt` descendente (la más reciente primero), desempate estable por `id` descendente.
- **Cambio de comportamiento:** `GET /tasks` sin parámetros devuelve la primera página de 20 tareas, **no todas**. Quien necesite todas debe seguir `nextCursor`. Hoy `apps/web` asume lista completa y se queda en 20 tareas sin esta nota.
- Error nuevo: `422 validation_failed` con `details[0].field` = `limit` o `cursor` ante un valor inválido (`limit` no entero, 0, > 100 o repetido; `cursor` vacío, repetido, > 512 caracteres, fuera de `[A-Za-z0-9_-]` o manipulado). Un parámetro de query desconocido es `400 invalid_request`. El `422` por cursor manipulado también puede venir del servicio de tareas.
- Se añade el ejemplo `conSiguientePagina` y los esquemas `Limit`/`Cursor`/`InvalidQuery`; `TaskList` gana `nextCursor` opcional.

## Qué debe hacer el destinatario

Criterios verificables:

- Regenerar `apps/web/src/api/schema.d.ts` con `pnpm --filter @todo/web gen:api`: el gateway **no lo tocó** (no es su carril) y el test que comprueba que está al día (`check:api`, dentro de `pnpm test` completo) falla hasta que la UI lo regenere. Prueba: `pnpm --filter @todo/web check:api` en verde.
- Pedir la primera página con `GET /tasks?limit=20` (tamaño sugerido: 20, el valor por defecto; no subir de 100) y, al acercarse al final del scroll (p. ej. con `IntersectionObserver` sobre un centinela), pedir la siguiente con `GET /tasks?limit=20&cursor=<nextCursor>`. Prueba: test con MSW que sirva dos páginas y compruebe que la segunda petición lleva exactamente el `nextCursor` recibido y que la lista final concatena ambas páginas en orden.
- Tratar el cursor como opaco: reenviarlo tal cual; no decodificarlo, construirlo, recortarlo ni persistirlo entre cargas ni en la URL. Prueba: test con un `nextCursor` arbitrario que se reenvía idéntico.
- Dejar de pedir páginas cuando la respuesta **no trae** `nextCursor`; no inferir el fin por `items.length < limit`. No pedir la siguiente página mientras otra esté en vuelo (sin duplicados). Prueba: test con una última página sin `nextCursor` y otro con una página corta que sí lo trae.
- Una tarea creada entra al principio de la lista que ya se ve (es la más reciente) sin volver a pedir las páginas posteriores; tras recargar, la primera página la incluye. Editar, completar o borrar una tarea cargada actualiza la lista local y **no** invalida los cursores ya emitidos (un cursor es una posición, no una referencia a una tarea). Evitar duplicados por `id` al concatenar páginas.
- Un `422` en `listTasks` (`details[0].field` = `limit`/`cursor`) o cualquier otro error al pedir una página posterior no vacía la lista ya cargada: se muestra el error y se permite reintentar esa página. Un `401` sigue el flujo de sesión expirada ya documentado (ver `20261216-gateway-a-ui-unauthorized-reintento.md`).
- Actualizar la spec `docs/specs/web/tasks-list.md` (carril `ui`) con el scroll infinito, los estados de carga de página, el fin de lista y el error de página; y los handlers de MSW (`apps/web/src/test/msw/`) para que respeten `limit`, `cursor` y `nextCursor` según `gateway.yaml`.
- Al cerrar, pasar esta nota a `acknowledged`/`done` con `Respuesta`.

Notas operativas:

- El índice de Firestore para la consulta (`createdAt` desc) no se ha verificado contra Firestore real; si QA devuelve `500 internal_error` en el listado, es probablemente el índice (lo resuelve `go`), no la UI.
- Esta nota tiene `blocks: true`: el PR de `gateway` en borrador se queda sin mergear hasta que la UI la cierre (o el usuario decida otra cosa).

## Respuesta

Hecho por `ui` en la rama `feature/e5-paginacion` (PR en borrador, sin mergear). Criterio a criterio:

- `schema.d.ts` regenerado con `pnpm --filter @todo/web gen:api`; `check:api` en verde y `pnpm test` completo en verde.
- Primera página con `GET /tasks?limit=20`; al ver el centinela (`IntersectionObserver`, `aria-hidden`, fuera del `<ul>`) se pide `GET /tasks?limit=20&cursor=<nextCursor>` reenviando el cursor idéntico y concatenando en orden. Pruebas: `TaskList.pagination.test.tsx` (AC-24, AC-25) con MSW y un doble de `IntersectionObserver`.
- Cursor opaco: no se decodifica, construye, recorta ni persiste (AC-25: ni en URL ni en `localStorage`/`sessionStorage`).
- Fin de lista solo por ausencia de `nextCursor` (una página corta con cursor sigue; una llena sin cursor termina), y nunca dos peticiones de página a la vez, ni durante una reconciliación (AC-26, AC-28). `nextCursor` `null`, vacío o no cadena se trata como respuesta malformada (AC-34).
- Una tarea creada se antepone a la primera página cargada; editar, alternar y eliminar parchean la caché paginada en su sitio; duplicados por `id` entre páginas se muestran una vez (AC-33; `task-create.md` AC-26/27, `task-edit-delete.md` AC-31/32, `task-toggle.md` AC-23).
- Un error de página siguiente (incluido `422`) conserva lo cargado, muestra el mensaje por `code` con «Reintentar» (misma página, mismo cursor) y no reintenta solo; un `401` sigue la política de sesión expirada (AC-30 a AC-32).
- Spec `docs/specs/web/tasks-list.md` y las otras tres actualizadas y en `draft` (solo el usuario las pasa a `approved`); handlers: el servicio con estado `src/test/tasks-backend.ts` pagina de verdad con `limit`/`cursor`/`nextCursor` (y `422`/`400` como el contrato); los handlers derivados de `gateway.yaml` ya traen el ejemplo `conSiguientePagina`.

Desviación respecto a la nota: «tras crear no se vuelven a pedir las páginas posteriores» se cumple para la inserción (no hace falta pedir nada), pero la reconciliación posterior a cualquier escritura (AC-12 de `task-create.md`, comportamiento anterior a la paginación) sigue existiendo y con `useInfiniteQuery` re-pide **todas** las páginas ya cargadas, en orden (D-3 de `tasks-list.md`). Si pesa, la alternativa es reconciliar solo ante `404`/`504`; decisión pendiente del usuario.

No verificado: nada se probó en un navegador real; `IntersectionObserver` real (umbral, `rootMargin` de 200 px, disparo inicial tras observar) solo se probó con un doble; el índice de Firestore sigue sin verificarse contra Firestore real.
