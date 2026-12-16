---
from: gateway
to: ui
kind: notice
status: open
branch: feature/e1-contrato-tasks
contract: contracts/openapi/gateway.yaml
blocks: false
blocked-by:
---

## Qué cambió / qué se pide

Primera versión (1.0.0) del contrato público `contracts/openapi/gateway.yaml` (OpenAPI 3.1), escrita antes de cualquier código del gateway (épica E1; RF-01 a RF-08, RNF-04, RNF-05, ADR 0001). Es la única API que ve el SPA; el SPA nunca habla con Go.

- Auth sin cookies: `GET /auth/google` (inicio del SSO, recibe el `code_challenge` PKCE), `GET /auth/google/callback` (redirige al SPA con un código de 60 s como máximo), `POST /auth/token` (canje por el JWT), `GET /.well-known/jwks.json` (solo lo usa Go) y `GET /me` (nombre, correo y foto para el header).
- Tareas: `listTasks`, `createTask`, `updateTask`, `deleteTask` con los mismos `operationId` y esquemas que `tasks.yaml` (`{ "items": [...] }` en la lista).
- **No existe endpoint de logout ni de refresh.** El logout (RF-08) es solo del cliente. El JWT emitido vale hasta expirar (15 min) y no se revoca.
- Ninguna respuesta lleva `Set-Cookie`. Todas llevan `X-Content-Type-Options: nosniff`. CORS permite solo el origen exacto del SPA con `Authorization` y `Content-Type`, sin `credentials`.

Flujo de login que implementa la UI:

1. Generar `code_verifier` (RFC 7636: 43 a 128 caracteres de `[A-Za-z0-9-._~]`, aleatorio criptográfico) y `code_challenge = BASE64URL(SHA-256(code_verifier))`, 43 caracteres sin relleno; generar un `state` aleatorio de 16 a 128 caracteres de `[A-Za-z0-9_-]`. Guardar `code_verifier` y `state` solo en memoria de la pestaña (el redirect recarga la página, ver decisión abierta 1).
2. Navegar (no `fetch`) a `GET /auth/google?code_challenge=…&code_challenge_method=S256&state=…`; con `&prompt=none` para el re-login silencioso.
3. Al volver, el SPA recibe en su URL de callback un **fragmento**: `#code=<código>&state=<state>` en éxito, o `#error=<access_denied|login_required|server_error>&state=<state>`. Comparar `state`; `login_required` en un re-login silencioso significa "mostrar el botón de login", no es un fallo.
4. `POST /auth/token` con `{ "code": "...", "code_verifier": "..." }`. La respuesta `200` es `{ "access_token", "token_type": "Bearer", "expires_in": 900 }`. Guardar el `access_token` en una variable de módulo y enviar `Authorization: Bearer <JWT>` en cada llamada, sin `credentials: 'include'`.
5. Limpiar el fragmento de la URL (`history.replaceState`) apenas se lea el código.

Errores: todos son `{ "code", "message", "details"? }`. El SPA decide por `code`, nunca por `message`. Cambios respecto a lo que cabría suponer: el canje fallido es `400 invalid_grant` (no `401`); `422 validation_failed` cubre título vacío o largo y `PATCH {}`; `404 task_not_found` es idéntico para tarea inexistente y de otro usuario; `502`/`504` indican que el servicio de tareas no responde; no hay `403` ni `429` en la Fase 1.

## Qué debe hacer el destinatario

Criterios verificables:

- Los tipos y el cliente de la API se generan con `openapi-typescript` a partir de `contracts/openapi/gateway.yaml`; ningún tipo de tarea, usuario o error se escribe a mano. Prueba: el script de generación corre en CI y un cambio del contrato sin regenerar rompe `tsc`.
- Los handlers de MSW de tests y desarrollo se derivan de `gateway.yaml` (rutas, códigos y ejemplos), no se inventan. Prueba: no hay un endpoint en MSW que no esté en el contrato.
- Canje PKCE: test que verifica que `code_challenge` enviado a `/auth/google` es `BASE64URL(SHA-256(verifier))` sin relleno, que `/auth/token` recibe el `code_verifier` original y que un `state` distinto al generado aborta el login sin llamar a `/auth/token`.
- El JWT solo en memoria: test (obligatorio, RNF-05) de que tras el login ninguna clave de `localStorage` ni `sessionStorage` contiene el `access_token`, y de que el JWT nunca aparece en una URL, ni en `history` ni en el fragmento. Única excepción permitida en `sessionStorage`: el booleano de logout.
- Manejo de `401` en `/me` y `/tasks*`: se descarta el JWT y se intenta una sola vez el re-login silencioso (`prompt=none`); si no hay sesión de Google (`#error=login_required`) o hubo un logout explícito, se muestra la pantalla de login sin bucle. Un `400 invalid_grant` en el canje no dispara ese flujo: muestra el login con un mensaje de error.
- Logout (RF-08): descarta el JWT en memoria y marca el booleano de logout; no llama a ningún endpoint. Prueba: ninguna petición sale al pulsar "Cerrar sesión".
- El encabezado muestra `name` de `GET /me` como texto (nunca HTML) y `picture` solo como `src` de imagen; `picture` puede faltar.
- Los textos de error al usuario salen del `code` (mapa propio de la UI), no de `message`.
- Las peticiones de tareas no envían `userId` en ruta, query ni cuerpo; `PATCH` no envía campos de solo lectura (`id`, `createdAt`, `updatedAt`, `completedAt`).

Decisiones abiertas (para el usuario o la spec de login; no bloquean esta nota):

1. El redirect de Google recarga la página y se pierde la memoria de módulo: `code_verifier` y `state` no pueden esperar en una variable. Opciones: guardarlos en `sessionStorage` solo durante el login y borrarlos al canjear (viola la regla "solo el booleano de logout en sessionStorage" de `apps/web/AGENTS.md`, aunque no son el JWT), o hacer el login en una ventana emergente cuya opener conserva el estado en memoria. Decídelo en la spec de login con el usuario; el contrato admite ambas.
2. La ruta del callback del SPA (propuesta `/auth/callback`) la fija el gateway con `SPA_CALLBACK_URL`; hay que acordarla antes de E3 y E4.
3. Para `GET /me` el gateway lee `name`, `email` y `picture` de los claims del JWT (no hay estado ni Firestore en el gateway). Si el usuario prefiere guardar el perfil en `users/{uid}`, haría falta un `request` a `go`.

## Respuesta

(La rellena el destinatario: decisión, PR, o motivo del rechazo.)
