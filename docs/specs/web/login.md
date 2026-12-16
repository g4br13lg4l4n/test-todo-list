---
feature: login
status: draft              # draft | approved | implemented. Solo el usuario la pasa a `approved`.
requirements: [RF-01, RF-08, RNF-05, RNF-03]
api: [startGoogleLogin, googleLoginCallback, exchangeToken, getMe]
---

# Login con Google (PKCE, JWT en memoria)

## Intención
Un usuario sin sesión ve solo la pantalla de login y entra con su cuenta de Google. La sesión es un JWT de acceso que el SPA guarda únicamente en memoria (ADR 0001); al recargar, la app intenta un re-login silencioso una vez, salvo tras un cierre de sesión explícito.

Esta spec cubre el arranque de sesión (pantalla de login, re-login silencioso, callback, canje del código y política ante `401`). El header y el botón de cerrar sesión están en `layout-header.md`.

## Contrato y decisiones que la gobiernan
- Nota `docs/handoffs/20261216-gateway-a-ui-contrato-gateway.md` y `contracts/openapi/gateway.yaml` (v1.0.0). El SPA no ve cookies ni refresh tokens; no existe endpoint de logout.
- Decisiones cerradas por el usuario (2026-12-16): `state` y `code_verifier` temporalmente en `sessionStorage` y borrados en el callback; el JWT y `/me` llevan solo `name` y `email`; el código de canje es reutilizable dentro de sus 60 s.
- Solo `src/security/browser-storage.ts` toca `sessionStorage`. Claves permitidas: `state`, `code_verifier` y el booleano de logout. Nunca el JWT ni el código del callback.

## Rutas
| Ruta | Contenido |
|---|---|
| `/login` | Pantalla de login (estado "sin sesión"). Nunca dispara el re-login silencioso. |
| `/auth/callback` | Destino de la redirección del gateway (`SPA_CALLBACK_URL`). Procesa el fragmento y canjea el código. Ruta propuesta; ver Preguntas abiertas. |
| `/` y demás rutas de la app | Protegidas: exigen JWT en memoria. |

## Flujo
1. **Arranque en una ruta protegida sin JWT (recarga o primera visita).** Si la marca de logout no está, se navega una sola vez a `GET /auth/google` con `prompt=none` (re-login silencioso). Si está, se va a `/login`.
2. **Botón "Iniciar sesión con Google".** Se genera `code_verifier` y `state`, se derivan el `code_challenge` (S256), se guardan `state` y `code_verifier` y se navega (no `fetch`) a `GET /auth/google?code_challenge=…&code_challenge_method=S256&state=…`.
3. **Callback `/auth/callback`.** El gateway devuelve el control con un fragmento: `#code=<código>&state=<state>` o `#error=<access_denied|login_required|server_error>&state=<state>`. La app limpia el fragmento, lee y borra `state` y `code_verifier`, compara `state` y, con `code`, hace `POST /auth/token` con `{ code, code_verifier }`.
4. **Éxito (`200`).** El `access_token` se guarda en una variable de módulo, se limpia la marca de logout y se navega a `/` sin dejar el callback en el historial. Todas las llamadas llevan `Authorization: Bearer`, sin `credentials: 'include'`.
5. **`401` posterior.** Se descarta el JWT y se aplica la política de la sección "Política ante 401".

## Estados de UI
| Estado | Cuándo | Qué ve el usuario |
|---|---|---|
| Restaurando sesión (carga) | Arranque sin JWT y sin marca de logout, mientras el navegador sale hacia `GET /auth/google?prompt=none` | Pantalla completa con `Spinner` y el texto "Comprobando tu sesión…". Sin contenido de la app. |
| Sin sesión (vacío) | `/login`, `login_required`, logout explícito, `401` sin reintento | Solo el título "TO-DO List" y el botón "Iniciar sesión con Google". Sin header ni datos de tareas (RF-01). |
| Iniciando (carga) | Tras pulsar el botón y hasta que el navegador sale hacia Google | El botón queda deshabilitado en estado `loading` (evita doble navegación). |
| Canjeando (carga) | `/auth/callback` con `code` y `state` válidos, mientras dura `POST /auth/token` | Pantalla completa con `Spinner` y el texto "Iniciando sesión…". |
| Error | `state` inválido, `access_denied`, `server_error`, `invalid_grant`, fallo de red o `5xx` en el canje, `401` sin reintento | Pantalla de login con un mensaje `role="alert"` debajo del título. El botón sigue disponible. En fallo transitorio del canje, además "Reintentar". |
| Autenticado | JWT en memoria | La app (ver `layout-header.md`). |

Mapa de mensajes (la UI decide por `code`, nunca por `message`; texto provisional, ver Pendiente de UX):

| Origen | Mensaje |
|---|---|
| `login_required` (re-login silencioso) | Ninguno: se muestra el login sin error. |
| `access_denied` | "Google no autorizó el acceso. Puedes intentarlo de nuevo." |
| `server_error`, `error` desconocido, `upstream_*`, `internal_error`, red | "No pudimos iniciar sesión por un problema del servicio. Inténtalo de nuevo en unos minutos." |
| `invalid_grant`, `invalid_request`, `state` inválido o ausente | "No se pudo completar el inicio de sesión. Inténtalo de nuevo." |
| `401` sin reintento | "Tu sesión no es válida. Inicia sesión de nuevo." |

## Política ante 401
- `401` (`code: unauthorized`) en `getMe` o en cualquier operación de tareas: se descarta el JWT de memoria y se cancelan las consultas en curso.
- Se intenta **una vez** el re-login silencioso (`prompt=none`) solo si no hay marca de logout **y** el JWT descartado ya había superado su vigencia (`expires_in`, medida con el reloj de la pestaña desde que se recibió) o no había JWT. Un `401` con un JWT aún vigente según el reloj local no es una expiración, es un fallo del gateway: se muestra el login con el mensaje "Tu sesión no es válida", sin reintento. Así no hay bucle de redirecciones y no hace falta guardar un contador en el navegador (propuesta, ver Preguntas abiertas).
- `#error=login_required` en el callback termina la cadena: se muestra el login sin mensaje y sin reintento.
- `400 invalid_grant` en el canje **no** dispara este flujo: muestra el login con el mensaje de error.

## Criterios de aceptación
Arranque y re-login silencioso
- AC-01: WHEN la app arranca en una ruta protegida sin JWT en memoria y sin marca de logout, THE SYSTEM SHALL mostrar el estado "Restaurando sesión" y navegar una sola vez a `GET /auth/google` con `prompt=none`, `code_challenge_method=S256`, un `code_challenge` y un `state` válidos según el contrato.
- AC-02: WHEN la marca de logout está presente al arrancar, THE SYSTEM SHALL mostrar `/login` sin navegar a `GET /auth/google`.
- AC-03: WHILE no hay JWT en memoria, THE SYSTEM SHALL NOT renderizar contenido protegido ni llamar a `getMe` ni a las operaciones de tareas.
- AC-04: WHEN un usuario con JWT en memoria abre `/login`, THE SYSTEM SHALL redirigirlo a `/`.

Pantalla de login
- AC-05: WHEN se muestra el estado "Sin sesión", THE SYSTEM SHALL mostrar únicamente el título de la app y el botón "Iniciar sesión con Google" (sin header ni lista de tareas).
- AC-06: WHEN el usuario pulsa "Iniciar sesión con Google", THE SYSTEM SHALL generar un `code_verifier` de 43 a 128 caracteres de `[A-Za-z0-9-._~]` con `crypto.getRandomValues`, un `code_challenge` igual a `BASE64URL(SHA-256(code_verifier))` de 43 caracteres sin relleno y un `state` aleatorio de 16 a 128 caracteres de `[A-Za-z0-9_-]`.
- AC-07: WHEN se generan esos valores, THE SYSTEM SHALL guardar `state` y `code_verifier` solo mediante `browser-storage.ts` y navegar (no `fetch`) a `GET /auth/google` con `code_challenge`, `code_challenge_method=S256` y `state`, sin `prompt`.
- AC-08: WHEN el usuario pulsa el botón, THE SYSTEM SHALL deshabilitarlo en estado `loading` hasta que el navegador salga hacia Google.

Callback y canje
- AC-09: WHEN la app carga `/auth/callback` con un fragmento, THE SYSTEM SHALL eliminar el fragmento de la URL (`history.replaceState`) antes de cualquier operación asíncrona.
- AC-10: WHEN la app carga `/auth/callback`, THE SYSTEM SHALL leer y borrar `state` y `code_verifier` de `sessionStorage`, tanto en éxito como en error.
- AC-11: IF el `state` del fragmento falta o no coincide con el guardado, o no hay `state` guardado, THEN THE SYSTEM SHALL abortar sin llamar a `exchangeToken` y mostrar el login con el mensaje de "no se pudo completar".
- AC-12: IF el callback se abre sin fragmento (acceso directo), THEN THE SYSTEM SHALL mostrar el login sin llamar a `exchangeToken`.
- AC-13: WHEN el fragmento trae `code` y el `state` coincide, THE SYSTEM SHALL mostrar "Canjeando" y llamar a `POST /auth/token` con exactamente `{ code, code_verifier }`, donde `code_verifier` es el original.
- AC-14: WHEN `exchangeToken` responde `200`, THE SYSTEM SHALL guardar `access_token` solo en una variable de módulo, borrar la marca de logout, registrar la hora de recepción y `expires_in`, y navegar a `/` sin dejar `/auth/callback` en el historial.
- AC-15: WHEN `exchangeToken` responde `400 invalid_grant`, THE SYSTEM SHALL mostrar el login con el mensaje de error, sin reintento silencioso.
- AC-16: WHEN el fragmento trae `#error=login_required` con `state` válido, THE SYSTEM SHALL mostrar el login sin mensaje de error y sin nuevo intento silencioso.
- AC-17: WHEN el fragmento trae `#error=access_denied`, THE SYSTEM SHALL mostrar el mensaje de acceso denegado; WHEN trae `server_error` o un valor desconocido, THE SYSTEM SHALL mostrar el mensaje genérico de servicio.
- AC-18: WHEN el canje falla por red o con `5xx`, THE SYSTEM SHALL mostrar el error con la acción "Reintentar", que repite `POST /auth/token` con el mismo `code` y el `code_verifier` conservado en memoria mientras no hayan pasado 60 s desde que se recibió el fragmento; pasado ese plazo la acción vuelve a iniciar el login.

Sesión en memoria y seguridad (RNF-05)
- AC-19: WHEN el login termina con éxito, THE SYSTEM SHALL no dejar el `access_token` en ninguna clave ni valor de `localStorage`, `sessionStorage` ni `IndexedDB`, ni en `location`, ni en el historial, ni en el fragmento.
- AC-20: WHEN el login termina (éxito o error), THE SYSTEM SHALL no dejar `state`, `code_verifier` ni el `code` del callback en el almacenamiento del navegador.
- AC-21: WHILE hay sesión, THE SYSTEM SHALL enviar `Authorization: Bearer <JWT>` en cada petición autenticada, sin `credentials: 'include'` y sin leer ni escribir cookies.
- AC-22: WHEN una operación autenticada responde `401` con `code: unauthorized`, THE SYSTEM SHALL descartar el JWT de memoria y cancelar las consultas en curso.
- AC-23: WHEN se aplica el `401` anterior sin marca de logout y el JWT descartado superó su vigencia o no existía, THE SYSTEM SHALL intentar una sola vez el re-login silencioso (AC-01).
- AC-24: IF el `401` llega con un JWT aún vigente según el reloj local, o hay marca de logout, THEN THE SYSTEM SHALL mostrar el login sin reintento silencioso (sin bucle de redirecciones).
- AC-25: WHEN se muestra cualquier error de login, THE SYSTEM SHALL elegir el texto por `code` (mapa propio de la UI) y nunca mostrar el `message` del servidor; el texto se renderiza siempre como texto, no como HTML.

## Fuera de alcance
- Header, nombre del usuario y botón de cerrar sesión (`layout-header.md`).
- Listado y operaciones de tareas (E5).
- Refresh de token, revocación del JWT, límite de intentos de login (RF-09, Fase 2).
- Cabeceras CSP (E6, hosting) y emisión del JWT (gateway).
- Soporte de varias pestañas sincronizadas.

## Pendiente de UX
Sally (`bmad-agent-ux-designer`) no estuvo disponible al redactar la spec. Preguntas para el usuario antes de aprobar:
1. Textos finales (español) del título, del botón, de los estados "Comprobando tu sesión…" / "Iniciando sesión…" y de los cuatro mensajes de error. Los de arriba son provisionales.
2. ¿El botón sigue las guías de marca de Google (logo oficial "G" y colores) o es un botón propio con el texto "Iniciar sesión con Google"? El logo implica empaquetar un SVG propio, nunca una URL externa.
3. ¿La pantalla de login lleva algo más que título y botón (tagline, ilustración)? RF-01 dice "solo la pantalla de login"; esta spec asume lo mínimo.
4. En el login explícito, ¿se usa `prompt=select_account` para que el usuario elija cuenta, o se deja que Google decida?
5. Pantalla de "Restaurando sesión": ¿spinner centrado a pantalla completa o esqueleto del layout? ¿Se retrasa su aparición unos ms para evitar parpadeos?
6. ¿"Reintentar" y "Iniciar sesión con Google" conviven en el error del canje, o solo uno de los dos?

## Preguntas abiertas
Lo que bloquea la aprobación:
1. **Ruta del callback.** Se propone `/auth/callback` (con `SPA_CALLBACK_URL = <SPA_ORIGIN>/auth/callback`; local `http://localhost:5173/auth/callback`). Hay que acordarla con `gateway` antes de E3: ver `docs/handoffs/20261216-ui-a-gateway-ruta-callback-spa.md`.
2. **Guardia anti-bucle del `401`.** La regla de "JWT aún vigente según el reloj local" evita guardar un contador, pero depende del reloj de la pestaña. Alternativa: permitir un solo reintento silencioso por carga de página sin más estado, a costa de un posible bucle si el gateway emite tokens que rechaza. ¿Se aprueba la regla propuesta?
3. **Marca de logout por pestaña.** `sessionStorage` es por pestaña: tras cerrar sesión en una pestaña, una pestaña nueva intentará el re-login silencioso y, con la sesión de Google activa, entrará sin pulsar nada. Es consecuencia de la decisión de guardar el booleano en `sessionStorage` (ADR 0001). ¿Se acepta?
4. **Reintento del canje (AC-18).** Aprovecha que el código es reutilizable 60 s. ¿Se quiere en la Fase 1 o basta con volver a iniciar el login?
5. **URL del gateway.** Se propone `VITE_GATEWAY_URL` (en `apps/web/.env.example`), con `connect-src` limitado a ese origen en el hosting (E6). ¿Se acepta el nombre?

## Trazabilidad
Las pruebas se escribirán tras la aprobación; las rutas son la propuesta de organización. Todas usan MSW derivado de `gateway.yaml` (`src/test/msw/contract-handlers.ts`).

| AC | Requisito | operationId | Prueba (por escribir) |
|---|---|---|---|
| AC-01 | RF-01, RF-08 | startGoogleLogin | `src/features/auth/silent-login.test.tsx` › arranque sin JWT |
| AC-02 | RF-08 | — | `src/features/auth/silent-login.test.tsx` › marca de logout |
| AC-03 | RF-01 | — | `src/features/auth/protected-route.test.tsx` › sin JWT no hay contenido ni llamadas |
| AC-04 | RF-01 | — | `src/features/auth/login-page.test.tsx` › autenticado redirige |
| AC-05 | RF-01 | — | `src/features/auth/login-page.test.tsx` › solo título y botón |
| AC-06 | RF-01 | startGoogleLogin | `src/features/auth/pkce.test.ts` › verifier, challenge y state |
| AC-07 | RF-01, RNF-05 | startGoogleLogin | `src/features/auth/login-page.test.tsx` › navega con los parámetros PKCE |
| AC-08 | RF-01 | — | `src/features/auth/login-page.test.tsx` › botón en loading |
| AC-09 | RNF-05 | googleLoginCallback | `src/features/auth/callback-page.test.tsx` › limpia el fragmento |
| AC-10 | RNF-05 | googleLoginCallback | `src/features/auth/callback-page.test.tsx` › borra state y verifier |
| AC-11 | RNF-05 | googleLoginCallback | `src/features/auth/callback-page.test.tsx` › state inválido no canjea |
| AC-12 | RF-01 | googleLoginCallback | `src/features/auth/callback-page.test.tsx` › sin fragmento |
| AC-13 | RF-01 | exchangeToken | `src/features/auth/callback-page.test.tsx` › canje con el verifier original |
| AC-14 | RF-01, RNF-05 | exchangeToken | `src/features/auth/callback-page.test.tsx` › guarda JWT y navega |
| AC-15 | RF-01 | exchangeToken | `src/features/auth/callback-page.test.tsx` › invalid_grant |
| AC-16 | RF-01 | googleLoginCallback | `src/features/auth/callback-page.test.tsx` › login_required |
| AC-17 | RF-01 | googleLoginCallback | `src/features/auth/callback-page.test.tsx` › access_denied y server_error |
| AC-18 | RF-01 | exchangeToken | `src/features/auth/callback-page.test.tsx` › reintento del canje |
| AC-19 | RNF-05 | exchangeToken | `src/features/auth/no-token-persistence.test.tsx` › ninguna clave contiene el JWT |
| AC-20 | RNF-05 | exchangeToken | `src/features/auth/no-token-persistence.test.tsx` › no quedan state ni verifier |
| AC-21 | RNF-05 | getMe | `src/api/client.test.ts` › Authorization Bearer sin credentials (existe) y `src/features/auth/session.test.ts` |
| AC-22 | RF-08 | getMe | `src/features/auth/unauthorized-policy.test.tsx` › descarta el JWT |
| AC-23 | RF-08 | getMe, startGoogleLogin | `src/features/auth/unauthorized-policy.test.tsx` › un reintento silencioso |
| AC-24 | RF-08 | getMe | `src/features/auth/unauthorized-policy.test.tsx` › sin bucle |
| AC-25 | RNF-05 | exchangeToken | `src/features/auth/error-messages.test.tsx` › texto por código |
