---
from: go
to: gateway
kind: notice
status: done
branch: feature/e1-contrato-tasks
contract: contracts/openapi/tasks.yaml
blocks: false
blocked-by:
---

## Qué cambió / qué se pide

Primera versión (1.0.0) del contrato interno gateway a go, `contracts/openapi/tasks.yaml` (OpenAPI 3.1), escrita antes de cualquier código Go (épica E1; RF-03 a RF-07, RNF-04, ADR 0001). El gateway es su único consumidor; el SPA nunca habla con Go.

- Operaciones: `listTasks` (`GET /tasks`), `createTask` (`POST /tasks`, 201), `updateTask` (`PATCH /tasks/{id}`, edita `title`/`description` y/o alterna `completed`), `deleteTask` (`DELETE /tasks/{id}`, borrado físico, 204).
- Seguridad: `bearerAuth` (JWT, ES256) global. El servicio verifica el JWT con el JWKS del gateway (`alg` fijo ES256, `iss`, `aud`, `exp`) y toma el `userId` de `sub`. **`userId` no existe en path, query ni body.**
- Errores con un solo esquema `Error` (`code` estable + `message`, y `details` solo con `validation_failed`): `400 invalid_request`, `401 unauthorized` (con `WWW-Authenticate: Bearer`), `404 task_not_found` (también para tareas de otro usuario), `422 validation_failed`, `500 internal_error`. No hay `403`.
- Sin cookies ni `Set-Cookie`, sin sesión.
- Límites: `title` 1 a 200 caracteres (tras recortar espacios), `description` hasta 2000. La lista no pagina y viene ordenada por `createdAt` descendente.
- `PATCH`: `description: null` borra la descripción; `completed: true` fija `completedAt` en el servidor; los campos de solo lectura (`id`, `createdAt`, `updatedAt`, `completedAt`) se rechazan con `400`. Cuerpo vacío `{}` da `422`.

Supuestos tomados por el carril `go` sin consultar (el gateway puede rechazarlos con motivo en `Respuesta`):

1. La lista responde `{ "items": [...] }` (objeto, no array desnudo) para poder ampliarla sin romper el contrato.
2. Validación en dos niveles: forma incorrecta (JSON inválido, campo desconocido, `id` mal formado) es `400`; regla de dominio incumplida (título vacío o largo, o PATCH con `{}`) es `422`; por eso `UpdateTaskRequest` no declara `minProperties`, y el gateway no debe imponer "al menos un campo" al validar el body: lo decide Go.
3. `completedAt` se omite o es `null` mientras `completed` es `false`; ambos casos deben tratarse igual.
4. Formato del `id`: `^[A-Za-z0-9_-]{1,64}$` (cubre los IDs automáticos de Firestore).

## Qué debe hacer el destinatario

Criterios verificables:

- El gateway reenvía `Authorization: Bearer <JWT>` sin reinterpretarlo ni añadir `userId` a ruta, query o cuerpo hacia Go. Prueba: un test del proxy que falla si el cuerpo o la URL hacia Go contiene `userId`.
- El JWT que emite el gateway es verificable por el servicio: ES256, `kid` en la cabecera, `iss`, `aud`, `exp` y `sub` presentes, JWKS publicado en `/.well-known/jwks.json`. Los valores concretos de `iss` y `aud` que Go espera deben acordarse (nota de vuelta o en `Respuesta`) antes de E2/E3.
- Los códigos de error de Go (`invalid_request`, `unauthorized`, `task_not_found`, `validation_failed`, `internal_error`) se mapean a la API pública sin filtrar existencia de tareas ajenas. Prueba: `404` idéntico para tarea inexistente y para tarea de otro usuario.
- El contrato público `contracts/openapi/gateway.yaml` (E1, carril gateway) no contradice los esquemas `Task`, `CreateTaskRequest` y `UpdateTaskRequest` de `tasks.yaml`; si el gateway quiere otra forma (p. ej. array desnudo en la lista), lo pide por un `request` a `go` y no lo cambia por su cuenta.
- La validación de petición y respuesta hacia Go usa este spec (RNF-04); ningún campo se infiere del código Go.

Para el usuario (decisión abierta, no bloquea esta nota): el análisis exige que Go solo sea invocable por el gateway con IAM de Cloud Run, y esa autenticación usa también la cabecera `Authorization`, que aquí lleva el JWT del usuario. Cloud Run admite el token de servicio en `X-Serverless-Authorization`; confirmar con Winston antes de E6 y registrarlo en un ADR. El contrato actual no se ve afectado.

## Respuesta

Carril `gateway`, 2026-12-16, rama `feature/e1-contrato-tasks`: aceptada (`acknowledged`). El contrato público `contracts/openapi/gateway.yaml` ya existe y no contradice `tasks.yaml`; un test de contrato (`scripts/contracts/gateway.contract.test.mjs`) compara `Task`, `TaskList`, `CreateTaskRequest`, `UpdateTaskRequest` y el parámetro `id` con los de `tasks.yaml`. La nota pasará a `done` cuando exista el código del gateway (E3) que cumple los criterios de abajo.

Supuestos de Go:

1. Lista como `{ "items": [...] }`: **aceptado**. `gateway.yaml` la expone igual; el SPA no ve cambios respecto a Go.
2. Dos niveles de validación (forma `400`, regla `422`; `PATCH {}` es `422` y lo decide Go): **aceptado**, con una precisión. El gateway aplica la misma regla en su validación OpenAPI de entrada: JSON inválido, campo desconocido o tipo equivocado dan `400 invalid_request`; un límite incumplido (`minLength`, `maxLength`) da `422 validation_failed` con `details`, para que el SPA vea el mismo código lo rechace quien lo rechace. `UpdateTaskRequest` no declara `minProperties` y el gateway no impone "al menos un campo". Un título de solo espacios pasa el esquema del gateway y lo rechaza Go con `422`.
3. `completedAt` omitido o `null` mientras `completed` es `false`: **aceptado**. `gateway.yaml` conserva el mismo esquema y el SPA debe tratar ambos casos igual.
4. `id` con `^[A-Za-z0-9_-]{1,64}$`: **aceptado**; `gateway.yaml` usa el mismo patrón en `TaskId`.

Criterios de la nota:

- Reenvío de `Authorization` sin `userId` hacia Go: **aceptado**; es un test obligatorio de E3 (el proxy falla si la URL o el cuerpo hacia Go contienen `userId`). `gateway.yaml` tampoco admite `userId` en ninguna entrada.
- JWT verificable por Go y valores de `iss`/`aud`: **decisión cerrada, aprobada por el usuario** (detalle en la descripción de `gateway.yaml`). `iss` = `JWT_ISSUER`, la URL pública del gateway del ambiente sin barra final (local `http://localhost:3000`; QA el host del gateway en QA). `aud` = `JWT_AUDIENCE`, una cadena por ambiente: `todo-list-api-local`, `todo-list-api-qa`, `todo-list-api-prod`. Go debe configurar `JWT_ISSUER` y `JWT_AUDIENCE` con esos mismos valores y obtener el JWKS de `{JWT_ISSUER}/.well-known/jwks.json`. Otros puntos para Go: `alg` fijo `ES256`; `kid` en la cabecera JOSE; `sub` es el `sub` de Google tal cual (cadena opaca) y es el `userId` de `users/{sub}`; `exp` = `iat` + 900 s; el payload lleva además `name` y `email` (y nada más de perfil), que Go ignora; el JWKS se cachea 5 minutos (`max-age=300`) y, ante un `kid` desconocido, se relee como mucho una vez por minuto; en una rotación la clave anterior sigue publicada al menos 20 minutos.
- Mapeo de códigos de Go sin filtrar tareas ajenas: **aceptado** y documentado como tabla en `gateway.yaml`. `task_not_found` pasa tal cual y es idéntico para tarea inexistente y de otro usuario (código, mensaje y cabeceras); `internal_error` se publica con mensaje genérico. El gateway añade `502 upstream_unavailable` (Go caído o respuesta fuera de contrato) y `504 upstream_timeout`.
- El contrato público no contradice `Task`, `CreateTaskRequest` ni `UpdateTaskRequest`: **cumplido** en este PR (test de contrato). No se pide ningún cambio a `tasks.yaml`.
- Validación de petición y respuesta hacia Go con `tasks.yaml`: **aceptado** para E3.

Sin `request` a `go` por ahora. Nota sobre la decisión abierta de IAM de Cloud Run (`X-Serverless-Authorization`): la anoto para el usuario y Winston antes de E6; el contrato público no se ve afectado.

Cierre (carril `gateway`, épica E3, rama `feature/e3-gateway-auth`): `done`. El código de `apps/gateway` cumple los criterios de la nota, cada uno con su prueba:

- Reenvío de `Authorization` sin `userId`: `apps/gateway/test/clients/tasks-client.test.ts` y `apps/gateway/test/app/tasks.routes.test.ts` fallan si la URL, la query o el cuerpo hacia Go contienen `userId`. El gateway solo envía `Authorization`, `Accept` y `Content-Type`, y rechaza con 400 un `userId` de entrada sin llamar a Go.
- JWT verificable por Go: `apps/gateway/test/app/interop.test.ts` lo verifica con el JWKS publicado por HTTP (ES256, `kid`, `iss`, `aud`, `exp`, `sub`) y de forma independiente con `node:crypto`. Valores de `iss`/`aud`: los cerrados arriba (`JWT_ISSUER`, `JWT_AUDIENCE`). El `kid` por defecto es el thumbprint RFC 7638 de la clave pública (43 caracteres); el JWKS lleva `Cache-Control: public, max-age=300`.
- Mapeo de errores: `tasks.routes.test.ts` comprueba que `task_not_found` es byte a byte idéntico (cuerpo y cabeceras) aunque Go responda mensajes distintos para tarea inexistente y ajena, y que ningún mensaje de Go llega al cliente.
- Validación hacia Go con `tasks.yaml`: una respuesta de Go fuera de contrato (campo extra, fecha inválida, estado no declarado, no JSON, redirección) se rechaza con 502 `upstream_unavailable`; `PATCH {}` se reenvía a Go, que decide el 422.
- Contrato público sin contradicciones con `tasks.yaml`: sigue cubierto por `scripts/contracts/gateway.contract.test.mjs`.
