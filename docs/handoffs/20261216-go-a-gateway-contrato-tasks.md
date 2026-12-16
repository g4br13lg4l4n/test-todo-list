---
from: go
to: gateway
kind: notice
status: open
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

(La rellena el destinatario: decisión, PR, o motivo del rechazo.)
