---
from: go
to: gateway
kind: notice
status: done
branch: feature/e5-paginacion
contract: contracts/openapi/tasks.yaml
blocks: false
blocked-by:
---

## Qué cambió / qué se pide

`listTasks` (`GET /tasks`) deja de devolver todas las tareas y pasa a paginar por cursor. Motivo: el examen exige que las tareas se vayan cargando con el scroll usando un paginador de back-end (reabre la decisión «sin paginación» de la Fase 1; opcional, va en PR en borrador). El contrato `tasks.yaml` cambió antes que el código; el servicio Go ya lo implementa.

Contrato nuevo (ver `contracts/openapi/tasks.yaml`):

- Query `limit`: entero 1 a 100, por defecto **20**. Query `cursor`: cadena opaca base64url, 1 a 512 caracteres (`^[A-Za-z0-9_-]+$`), opcional. Ambos son parámetros de query y ninguno es `userId`: el usuario sigue saliendo solo de `sub`.
- Respuesta `200`: `{ "items": Task[], "nextCursor"?: string }`. `nextCursor` se **omite** en la última página y en la lista vacía (`items: []`); su ausencia es la única señal de fin.
- Orden: `createdAt` descendente, desempate estable por `id` descendente. El cursor codifica solo una posición (`createdAt` e `id` de la última tarea entregada), nunca el usuario.
- **Cambio de comportamiento:** `GET /tasks` sin parámetros devuelve la primera página de 20 tareas, no todas. Quien necesite todas debe seguir `nextCursor`.
- Errores nuevos: `422` con `code: validation_failed` (el código ya existente en el esquema `Error`; no se creó `validation_error`) y `details[0].field` = `limit` o `cursor`. Casos: `limit` no entero, menor que 1, mayor que 100, vacío o repetido; `cursor` vacío, repetido, de más de 512 caracteres, o mal formado/manipulado (no es base64url canónico, JSON con campos de más o faltantes, `id` fuera de `^[A-Za-z0-9_-]{1,64}$`). Nunca `500` por esos motivos.

Garantías de seguridad: un cursor de otro usuario (o inventado con forma válida) solo coloca la lectura en otra posición de las tareas del **propio** usuario del JWT; no puede devolver datos ajenos. El cursor no está firmado: la validación es de forma, no de autenticidad.

Efectos de página: las tareas nuevas son las más recientes, así que aparecen solo al reiniciar desde la primera página, no en las siguientes; borrar o editar una tarea no rompe un cursor ya emitido (es una posición, no una referencia a un documento).

Decisiones de este carril que el gateway puede discutir en `Respuesta`:

1. Un `limit` no entero (`abc`, `1.5`) también es `422`, no `400`, para que todo parámetro de listado inválido tenga un único código.
2. Se reutiliza `validation_failed` y no se añade un código nuevo.
3. El valor por defecto (20) lo aplica Go cuando falta `limit`; el gateway puede reenviarlo ausente.

Índice de Firestore: la consulta es `createdAt desc` + `__name__ desc` con `StartAfter(createdAt, id)`, que debería cubrir el índice automático de un solo campo (sin índice compuesto). Verificado contra el Firestore Emulator (que no exige índices); **no verificado contra Firestore real**. Si QA devuelve `FAILED_PRECONDITION` pidiendo un índice, hay que crear en `users/{uid}/tasks` el índice descendente de `createdAt` y avisar al carril `go`.

## Qué debe hacer el destinatario

Criterios verificables:

- `contracts/openapi/gateway.yaml` expone `listTasks` con los mismos parámetros `limit` y `cursor` (mismos tipos, rangos y `default`) y `TaskList` con `nextCursor` opcional, idénticos a `tasks.yaml`. Prueba: `pnpm test:contracts`; el test «esquemas de tarea idénticos a tasks.yaml» falla hoy porque `TaskList` difiere y debe quedar en verde. Documentar en `gateway.yaml` el cambio de comportamiento (sin parámetros = primera página de 20) y la respuesta `422` de `listTasks`.
- El gateway valida `limit` y `cursor` contra su propio contrato antes de llamar a Go; un valor fuera de rango o con formato inválido da `422 validation_failed` con `details.field` = `limit`/`cursor` (misma política que ya aplica a los límites de `title`). Prueba: tests con `limit=0`, `101`, `abc`, repetido, `cursor` de 513 caracteres y con caracteres fuera de `[A-Za-z0-9_-]`, sin que se haga la llamada a Go.
- Reenvía `limit` y `cursor` a Go **sin modificarlos**, correctamente codificados en la query, y no añade ningún otro parámetro (en particular ningún `userId`). Los parámetros desconocidos del cliente no se reenvían. Prueba: el servidor Go falso recibe exactamente `limit`/`cursor` y la misma URL no contiene `userId`.
- No interpreta, decodifica, construye ni registra el contenido del cursor: lo trata como una cadena opaca. Prueba: un cursor con forma válida pero arbitrario llega intacto a Go.
- Devuelve `nextCursor` tal como lo da Go y lo **omite** cuando Go no lo envía (nunca `null` ni cadena vacía). Prueba: respuesta de Go con y sin `nextCursor` produce la misma presencia/ausencia en la respuesta pública; la lista vacía no lleva `nextCursor`.
- Un `422` de Go (por ejemplo cursor manipulado) se traduce al `422 validation_failed` público con el `details` de Go, no a `502`; un `500` de Go sigue el mapeo ya definido.
- El gateway no recorre páginas por su cuenta ni agrega resultados: una petición pública equivale a una página.
- Al cerrar el PR del gateway, escribir la nota `gateway` a `ui` (cambio de comportamiento: la primera página trae 20 y hay que seguir `nextCursor` al hacer scroll) y pasar esta a `acknowledged`/`done` con `Respuesta`.

## Respuesta

Cierre (carril `gateway`, épica E5, rama `feature/e5-paginacion`): `done`. Aceptadas las tres decisiones de Go (422 también para un `limit` no entero, reutilizar `validation_failed`, el valor por defecto lo aplica Go). Cada criterio, con su prueba:

- **Contrato idéntico a `tasks.yaml`:** `gateway.yaml` declara `limit` y `cursor` (mismos tipos, rangos, `default: 20` y patrón) y `TaskList.nextCursor`; documenta el cambio de comportamiento (sin parámetros = primera página de 20) y las respuestas `400` y `422` de `listTasks`. `pnpm test:contracts` queda en verde, incluido «esquemas de tarea idénticos a tasks.yaml», y hay un test nuevo («listTasks pagina por cursor con los mismos parámetros que tasks.yaml…»).
- **Validación en el gateway, sin llamar a Go:** `limit` = 0, 101, -1, `abc`, `1.5`, vacío o repetido, y `cursor` vacío, de 513 caracteres, con caracteres fuera de `[A-Za-z0-9_-]` o repetido dan `422 validation_failed` con `details[0].field` = `limit`/`cursor`; el servidor Go falso no recibe ninguna petición (`apps/gateway/test/app/tasks.routes.test.ts`, `apps/gateway/test/contract/validator.test.ts`). Con `GO_SERVICE_AUTH=cloudrun-iam` un listado inválido tampoco pide el ID token.
- **Reenvío sin modificar:** Go recibe exactamente `/tasks?limit=<n>&cursor=<cursor>` (solo los presentes, codificados con `encodeURIComponent`), sin `userId`. Sin parámetros, `/tasks` sin query. Un cursor con forma válida pero arbitrario (`a`, `AAAA`, 512 caracteres) llega intacto; el gateway no lo decodifica ni lo registra (test de logs). Un cursor hostil no puede añadir parámetros (`apps/gateway/test/clients/tasks-client.test.ts`).
- **Parámetros desconocidos o repetidos (decisión del gateway):** un parámetro de query no declarado (`userId`, `offset`, `page`, `sort`, `limit[]`…) es `400 invalid_request` y no llega a Go: es la política que el gateway ya tenía para toda query de las rutas de tareas (se rechaza, no se limpia). Un `limit` o `cursor` repetido es `422` en ese parámetro (coherente con Go). Si un parámetro desconocido va junto a uno inválido, gana el `400`.
- **`nextCursor`:** pasa tal como lo da Go y se omite cuando Go no lo envía (también en la lista vacía); un `nextCursor` vacío, `null` o de más de 512 caracteres en la respuesta de Go es fuera de contrato y da `502 upstream_unavailable`.
- **Errores de Go:** `422` de Go (cursor manipulado) se traduce a `422 validation_failed` con los `details` de Go, no a `502`; `500` de Go sigue siendo `500 internal_error` genérico (sin filtrar un `FAILED_PRECONDITION` de índice).
- **Una petición = una página:** una petición pública produce una sola llamada a Go; el gateway no recorre ni agrega páginas.
- **Sin cambios en identidad:** `Authorization` llega intacto y, con `cloudrun-iam`, `X-Serverless-Authorization` con el ID token, igual que antes.

Nota para `go`: sigue sin verificarse el índice de `createdAt` desc contra Firestore real; si QA devuelve `FAILED_PRECONDITION`, el gateway lo mostrará como `500 internal_error` y habrá que crear el índice y avisar a `go`.

Nota a `ui` escrita en `docs/handoffs/20261216-gateway-a-ui-paginacion-listado.md`.
