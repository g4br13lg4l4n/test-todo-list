---
from: gateway
to: ui
kind: notice
status: done
branch: feature/e1-contrato-tasks
contract: contracts/openapi/gateway.yaml
blocks: false
blocked-by:
---

## Qué cambió / qué se pide

Primera versión (1.0.0) del contrato público `contracts/openapi/gateway.yaml` (OpenAPI 3.1), escrita antes de cualquier código del gateway (épica E1; RF-01 a RF-08, RNF-04, RNF-05, ADR 0001). Es la única API que ve el SPA; el SPA nunca habla con Go.

- Auth sin cookies: `GET /auth/google` (inicio del SSO, recibe el `code_challenge` PKCE), `GET /auth/google/callback` (redirige al SPA con un código de 60 s como máximo), `POST /auth/token` (canje por el JWT), `GET /.well-known/jwks.json` (solo lo usa Go) y `GET /me` (solo `name` y `email` para el header).
- Tareas: `listTasks`, `createTask`, `updateTask`, `deleteTask` con los mismos `operationId` y esquemas que `tasks.yaml` (`{ "items": [...] }` en la lista).
- **No existe endpoint de logout ni de refresh.** El logout (RF-08) es solo del cliente. El JWT emitido vale hasta expirar (15 min) y no se revoca.
- Ninguna respuesta lleva `Set-Cookie`. Todas llevan `X-Content-Type-Options: nosniff`. CORS permite solo el origen exacto del SPA con `Authorization` y `Content-Type`, sin `credentials`.

Flujo de login que implementa la UI:

1. Generar `code_verifier` (RFC 7636: 43 a 128 caracteres de `[A-Za-z0-9-._~]`, aleatorio criptográfico) y `code_challenge = BASE64URL(SHA-256(code_verifier))`, 43 caracteres sin relleno; generar un `state` aleatorio de 16 a 128 caracteres de `[A-Za-z0-9_-]`. Guardar `code_verifier` y `state` en `sessionStorage` justo antes de redirigir a Google (decisión cerrada 1: el redirect recarga la página y la memoria de módulo se pierde).
2. Navegar (no `fetch`) a `GET /auth/google?code_challenge=…&code_challenge_method=S256&state=…`; con `&prompt=none` para el re-login silencioso.
3. Al volver, el SPA recibe en su URL de callback un **fragmento**: `#code=<código>&state=<state>` en éxito, o `#error=<access_denied|login_required|server_error>&state=<state>`. Comparar `state`; `login_required` en un re-login silencioso significa "mostrar el botón de login", no es un fallo.
4. `POST /auth/token` con `{ "code": "...", "code_verifier": "..." }`. La respuesta `200` es `{ "access_token", "token_type": "Bearer", "expires_in": 900 }`. Guardar el `access_token` en una variable de módulo y enviar `Authorization: Bearer <JWT>` en cada llamada, sin `credentials: 'include'`.
5. Al volver, leer y **borrar** de `sessionStorage` `code_verifier` y `state`, tanto en éxito como en error. Limpiar el fragmento de la URL (`history.replaceState`) apenas se lea el código.

Errores: todos son `{ "code", "message", "details"? }`. El SPA decide por `code`, nunca por `message`. Cambios respecto a lo que cabría suponer: el canje fallido es `400 invalid_grant` (no `401`); `422 validation_failed` cubre título vacío o largo y `PATCH {}`; `404 task_not_found` es idéntico para tarea inexistente y de otro usuario; `502`/`504` indican que el servicio de tareas no responde; no hay `403` ni `429` en la Fase 1.

## Qué debe hacer el destinatario

Criterios verificables:

- Los tipos y el cliente de la API se generan con `openapi-typescript` a partir de `contracts/openapi/gateway.yaml`; ningún tipo de tarea, usuario o error se escribe a mano. Prueba: el script de generación corre en CI y un cambio del contrato sin regenerar rompe `tsc`.
- Los handlers de MSW de tests y desarrollo se derivan de `gateway.yaml` (rutas, códigos y ejemplos), no se inventan. Prueba: no hay un endpoint en MSW que no esté en el contrato.
- Canje PKCE: test que verifica que `code_challenge` enviado a `/auth/google` es `BASE64URL(SHA-256(verifier))` sin relleno, que `/auth/token` recibe el `code_verifier` original y que un `state` distinto al generado aborta el login sin llamar a `/auth/token`.
- El JWT solo en memoria: test (obligatorio, RNF-05) de que tras el login ninguna clave de `localStorage` ni `sessionStorage` contiene el `access_token`, y de que el JWT nunca aparece en una URL, ni en `history` ni en el fragmento. Excepciones permitidas en `sessionStorage`: el booleano de logout y, solo entre el redirect a Google y el callback, `code_verifier` y `state`; nunca el JWT ni el código firmado del callback.
- Manejo de `401` en `/me` y `/tasks*`: se descarta el JWT y se intenta una sola vez el re-login silencioso (`prompt=none`); si no hay sesión de Google (`#error=login_required`) o hubo un logout explícito, se muestra la pantalla de login sin bucle. Un `400 invalid_grant` en el canje no dispara ese flujo: muestra el login con un mensaje de error.
- Logout (RF-08): descarta el JWT en memoria y marca el booleano de logout; no llama a ningún endpoint. Prueba: ninguna petición sale al pulsar "Cerrar sesión".
- El encabezado muestra `name` (y `email` si la spec lo pide) de `GET /me` como texto, nunca HTML. No hay foto ni avatar: `/me` solo devuelve `name` y `email`.
- Los textos de error al usuario salen del `code` (mapa propio de la UI), no de `message`.
- Las peticiones de tareas no envían `userId` en ruta, query ni cuerpo; `PATCH` no envía campos de solo lectura (`id`, `createdAt`, `updatedAt`, `completedAt`).

Decisiones cerradas por el usuario (2026-12-16):

1. `code_verifier` y `state` se guardan **temporalmente en `sessionStorage`**: se escriben antes de redirigir a Google, se leen y se **borran en el callback**, sea éxito o error. Nunca se guarda el JWT ni el código firmado del callback. Es una **excepción acotada** a la regla "solo el booleano de logout en `sessionStorage`" de `apps/web/AGENTS.md`; la UI debe respetarla y reflejarla en la spec de login. El test "tras el login ninguna clave de `localStorage` ni `sessionStorage` contiene el JWT" sigue vigente y debe comprobar además que, tras el callback, `code_verifier` y `state` ya no están.
2. El JWT y `GET /me` llevan **solo `name` y `email`**: sin `picture`, sin avatar en el header.
3. `iss` (`JWT_ISSUER`, URL pública del gateway sin barra final) y `aud` (`todo-list-api-{local|qa|prod}`) quedan cerrados; la UI no los interpreta.
4. El código de canje es **reutilizable** dentro de sus 60 s, siempre con su `code_verifier`: reintentar `POST /auth/token` con el mismo código no falla por haberlo usado antes.

Pendiente menor, sin bloquear: la ruta del callback del SPA (propuesta `/auth/callback`) la fija el gateway con `SPA_CALLBACK_URL`; acordarla antes de E3 y E4.

## Respuesta

Aceptada por `ui` en la rama `feature/e4-frontend-base` (E4). Queda en `acknowledged` hasta que las specs pasen a `approved` y se implemente el comportamiento.

Hecho en E4 (base técnica, sin comportamiento de producto):
- Tipos de la API generados con `openapi-typescript` desde `gateway.yaml` (`apps/web/src/api/schema.d.ts`, scripts `gen:api`/`check:api`) y un test que falla si el archivo no está al día.
- Handlers de MSW derivados del contrato, un test de que cubren exactamente las operaciones de `gateway.yaml` (`apps/web/src/test/msw/`) y un cliente tipado con `Authorization: Bearer` y sin `credentials: "include"`.
- Guarda del almacenamiento (`apps/web/src/security/browser-storage.ts`): solo `state`, `code_verifier` y el booleano de logout en `sessionStorage`, rechazo de JWT, y ESLint que prohíbe `localStorage`, `sessionStorage`, `indexedDB` y `document.cookie` fuera de ese módulo.
- Specs en `draft`: `docs/specs/web/login.md` y `docs/specs/web/layout-header.md`, que reflejan las cuatro decisiones cerradas y el mapa de errores por `code`.

Pendiente: login, política ante `401`, header y logout (se implementan tras la aprobación del usuario). La ruta del callback se pide en `20261216-ui-a-gateway-ruta-callback-spa.md`.

Cerrada en E4 (rama `feature/e4-login-header`): login con PKCE y canje del código (`/auth/callback`, `src/features/auth/`), JWT solo en memoria, política ante 401 con tope de 2 intentos (contador dentro del `state`), header con `getMe` ("Nombre | correo") y cierre de sesión con modal de confirmación (`src/features/layout/`). Los criterios verificables de esta nota tienen prueba: canje PKCE y `state` distinto aborta (`callback-page.test.tsx`), JWT ausente de localStorage, sessionStorage, URL e historial (`no-token-persistence.test.tsx`), logout sin peticiones (`logout.test.tsx`), textos de error por `code` (`error-messages.test.tsx`) y 401 (`unauthorized-policy.test.tsx`). La trazabilidad AC → prueba está en `docs/specs/web/login.md` y `layout-header.md`. Diferencia a señalar: el contrato (`Unauthorized`) habla de reintentar "una vez"; la spec aprobada fija un máximo de 2 intentos consecutivos y solo con el JWT caducado según el reloj local.
