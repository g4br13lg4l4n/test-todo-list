---
feature: login
status: implemented        # draft | approved | implemented. Aprobada por el usuario el 2026-12-16; implementada en E4 con todos los AC en verde.
requirements: [RF-01, RF-08, RNF-05, RNF-03]
api: [startGoogleLogin, googleLoginCallback, exchangeToken, getMe]
---

# Login con Google (PKCE, JWT en memoria)

## Intención
Un usuario sin sesión ve solo la pantalla de login y entra con su cuenta de Google. La sesión es un JWT de acceso que el SPA guarda únicamente en memoria (ADR 0001); al recargar, la app intenta un re-login silencioso, salvo tras un cierre de sesión explícito. Ante un `401` el re-login silencioso se reintenta solo si el JWT ya expiró según el reloj local y con un máximo de 2 intentos consecutivos.

Esta spec cubre el arranque de sesión (pantalla de login, re-login silencioso, callback, canje del código y política ante `401`). El header y el botón de cerrar sesión están en `layout-header.md`.

## Contrato y decisiones que la gobiernan
- Nota `docs/handoffs/20261216-gateway-a-ui-contrato-gateway.md` y `contracts/openapi/gateway.yaml` (v1.0.0). El SPA no ve cookies ni refresh tokens; no existe endpoint de logout.
- Decisiones cerradas por el usuario (2026-12-16, primera tanda): `state` y `code_verifier` temporalmente en `sessionStorage` y borrados en el callback; el JWT y `/me` llevan solo `name` y `email`; el código de canje es reutilizable dentro de sus 60 s (propiedad del gateway; la UI no la aprovecha, ver la decisión sobre el canje).
- Decisiones cerradas por el usuario (2026-12-16, segunda y tercera tanda, incorporadas a esta spec):
  1. **Ruta del callback:** `/auth/callback`. El gateway la fija con `SPA_CALLBACK_URL = <SPA_ORIGIN>/auth/callback` (local: `http://localhost:5173/auth/callback`). Nota ui→gateway: `docs/handoffs/20261216-ui-a-gateway-ruta-callback-spa.md`.
  2. **Guardia del `401`:** el re-login silencioso tras un `401` solo se permite si el JWT descartado ya no es vigente según el reloj local (superó su `expires_in`) o no había JWT, y el **máximo es de 2 intentos** consecutivos. El máximo se cuenta entre recargas con el contador dentro del `state` (decisión 5), sin ampliar `sessionStorage`.
  3. **Canje del código:** no se reintenta reutilizando el código. Si el canje falla, el usuario vuelve a iniciar sesión con el botón (nuevo `state` y nuevo `code_verifier`).
  4. **URL del gateway:** la variable se llama `VITE_GATEWAY_URL` (`apps/web/.env.example`).
  5. **Contador del máximo de 2 intentos: dentro del `state`.** El `state` ya está permitido en `sessionStorage`; el contador viaja en su sufijo (ver "Contador de intentos en el `state`"). No se añade ninguna clave a `sessionStorage`.
  6. **Textos y UX:** se aceptan como definitivos los textos, el botón propio, el título y el botón como único contenido, la ausencia de `prompt=select_account` y el spinner a pantalla completa propuestos en la sección "Decisiones de UX".
  7. **Marca de logout por pestaña:** limitación aceptada (ver "Limitaciones conocidas").
- Solo `src/security/browser-storage.ts` toca `sessionStorage`. Claves permitidas: `state`, `code_verifier` y el booleano de logout. Nunca el JWT ni el código del callback. Esta spec no amplía esa lista.

## Rutas
| Ruta | Contenido |
|---|---|
| `/login` | Pantalla de login (estado "sin sesión"). Nunca dispara el re-login silencioso. |
| `/auth/callback` | Destino de la redirección del gateway (`SPA_CALLBACK_URL`). Procesa el fragmento y canjea el código. Ruta confirmada por el usuario. |
| `/` y demás rutas de la app | Protegidas: exigen JWT en memoria. |

## Flujo
1. **Arranque en una ruta protegida sin JWT (recarga o primera visita).** Si la marca de logout no está, se navega una sola vez a `GET /auth/google` con `prompt=none` (re-login silencioso). Si está, se va a `/login`. Este arranque no cuenta para el máximo de 2 intentos de la política ante `401`.
2. **Botón "Iniciar sesión con Google".** Se genera `code_verifier` y `state` (con contador `-n0`), se derivan el `code_challenge` (S256), se guardan `state` y `code_verifier` y se navega (no `fetch`) a `GET /auth/google?code_challenge=…&code_challenge_method=S256&state=…`. La base de la URL es el origen de `VITE_GATEWAY_URL`.
3. **Callback `/auth/callback`.** El gateway devuelve el control con un fragmento: `#code=<código>&state=<state>` o `#error=<access_denied|login_required|server_error>&state=<state>`. La app limpia el fragmento, lee y borra `state` y `code_verifier`, compara `state` y, con `code`, hace `POST /auth/token` con `{ code, code_verifier }`. Una sola vez: el canje no se reintenta. Con `state` válido, el contador de intentos silenciosos se toma del sufijo del `state` (ver "Contador de intentos en el `state`").
4. **Éxito (`200`).** El `access_token` se guarda en una variable de módulo, se limpia la marca de logout, se registra la hora de recepción y `expires_in`, y se navega a `/` sin dejar el callback en el historial. Todas las llamadas llevan `Authorization: Bearer`, sin `credentials: 'include'`. El contador de intentos silenciosos se conserva en memoria hasta que lo reinicie una respuesta `2xx` (AC-27).
5. **Fallo del canje.** Se muestra el login con el mensaje de error y el botón. El `code` ya usado, el `state` y el `code_verifier` se descartan; recuperar la sesión exige pulsar el botón (flujo nuevo, paso 2).
6. **`401` posterior.** Se descarta el JWT y se aplica la política de la sección "Política ante 401".

## Estados de UI
| Estado | Cuándo | Qué ve el usuario |
|---|---|---|
| Restaurando sesión (carga) | Arranque sin JWT y sin marca de logout, o `401` que cumple la política, mientras el navegador sale hacia `GET /auth/google?prompt=none` | Pantalla completa con `Spinner` y el texto "Comprobando tu sesión…". Sin contenido de la app. |
| Sin sesión (vacío) | `/login`, `login_required`, logout explícito, `401` sin reintento | Solo el título "TO-DO List" y el botón "Iniciar sesión con Google". Sin header ni datos de tareas (RF-01). |
| Iniciando (carga) | Tras pulsar el botón y hasta que el navegador sale hacia Google | El botón queda deshabilitado en estado `loading` (evita doble navegación). |
| Canjeando (carga) | `/auth/callback` con `code` y `state` válidos, mientras dura `POST /auth/token` | Pantalla completa con `Spinner` y el texto "Iniciando sesión…". |
| Error | `state` inválido, `access_denied`, `server_error`, `invalid_grant`, fallo de red o `5xx` en el canje, `401` sin reintento | Pantalla de login con un mensaje `role="alert"` debajo del título. El botón "Iniciar sesión con Google" sigue disponible y es la única acción de recuperación (no hay "Reintentar"). |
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
- `401` (`code: unauthorized`) en `getMe` o en cualquier operación de tareas: se descarta el JWT de memoria, se cancelan las consultas en curso y se vacía la caché de consultas (decisión del usuario, 2026-12-16: los datos de tareas no sobreviven a un `401`). Una mutación en vuelo no se reenvía tras volver a iniciar sesión.
- Se intenta el re-login silencioso (`prompt=none`) solo si se cumplen **las tres** condiciones:
  1. no hay marca de logout;
  2. el JWT descartado ya había superado su vigencia (`expires_in`, medida con el reloj de la pestaña desde que se recibió) o no había JWT. Un `401` con un JWT aún vigente según el reloj local no es una expiración sino un fallo del gateway: se muestra el login con "Tu sesión no es válida", sin reintento;
  3. el contador de intentos silenciosos consecutivos es menor que 2.
- **Qué es un intento y cuándo se reinicia.** Un intento es cada navegación a `GET /auth/google?prompt=none` iniciada por esta política (el arranque del paso 1 del flujo no cuenta). El contador vuelve a 0 cuando una operación autenticada responde `2xx`, cuando el usuario inicia sesión con el botón y cuando cierra sesión. Es decir, el máximo es de 2 intentos **consecutivos sin ningún éxito entre medias**.
- **Alcance real de la guardia.** Con la condición 2 activa, un JWT recién emitido no puede provocar otro intento hasta que caduque, así que la condición 3 solo se alcanza si la sesión silenciosa se restauró pero ninguna operación autenticada llegó a responder `2xx` antes de que el JWT caducara (por ejemplo, el servicio de tareas estuvo caído). Es una red de seguridad contra bucles de redirección, no el mecanismo habitual.
- `#error=login_required` en el callback termina la cadena: se muestra el login sin mensaje y sin reintento.
- `400 invalid_grant` en el canje **no** dispara este flujo: muestra el login con el mensaje de error.

### Contador de intentos en el `state`
La navegación a `prompt=none` recarga la página y una variable de módulo se pierde; `sessionStorage` solo admite `state`, `code_verifier` y la marca de logout. Por eso el contador viaja dentro del `state` (decisión 5), que el gateway devuelve sin interpretarlo:
- Formato: `state = <parte aleatoria de al menos 22 caracteres [A-Za-z0-9_-]>-n<k>`, con `k` un dígito de `0` a `2`. El sufijo `-n<k>` está siempre presente; la longitud total respeta `[A-Za-z0-9_-]{16,128}` del contrato.
- El login con el botón y el arranque sin JWT usan `-n0`. Un intento de la política ante `401` usa `-n<k+1>`, donde `k` es el contador en memoria.
- En el callback, con el `state` ya verificado contra el guardado, la app lee `k` del sufijo y lo guarda en una variable de módulo. Si el flujo no vuelve por el callback, no hay bucle posible.
- El contador se reinicia a 0 con un `2xx` autenticado, con el login con el botón y con el logout (AC-27).
- Es una guardia anti-bucle, no un límite de seguridad: el usuario puede alterar `sessionStorage`. Una recarga manual del usuario (F5) también lo reinicia; es una acción suya y se acepta.
- Si el usuario prefiriera en el futuro una clave dedicada en `sessionStorage` (un entero sin secretos), habría que ampliar la excepción de forma expresa; no forma parte de esta spec.

## Limitaciones conocidas (aceptadas por el usuario)
- **Marca de logout por pestaña.** `sessionStorage` es por pestaña: tras cerrar sesión en una pestaña, una pestaña nueva intentará el re-login silencioso y, con la sesión de Google activa, entrará sin pulsar nada. Consecuencia de la decisión de guardar el booleano en `sessionStorage` (ADR 0001).
- **Reloj local.** La vigencia se mide con la hora de la pestaña desde la recepción más `expires_in`; si el usuario cambia la hora del sistema, la guardia puede equivocarse.

## Criterios de aceptación
Arranque y re-login silencioso
- AC-01: WHEN la app arranca en una ruta protegida sin JWT en memoria y sin marca de logout, THE SYSTEM SHALL mostrar el estado "Restaurando sesión" y navegar una sola vez a `GET /auth/google` con `prompt=none`, `code_challenge_method=S256`, un `code_challenge` y un `state` válidos según el contrato.
- AC-02: WHEN la marca de logout está presente al arrancar, THE SYSTEM SHALL mostrar `/login` sin navegar a `GET /auth/google`.
- AC-03: WHILE no hay JWT en memoria, THE SYSTEM SHALL NOT renderizar contenido protegido ni llamar a `getMe` ni a las operaciones de tareas.
- AC-04: WHEN un usuario con JWT en memoria abre `/login`, THE SYSTEM SHALL redirigirlo a `/`.

Pantalla de login
- AC-05: WHEN se muestra el estado "Sin sesión", THE SYSTEM SHALL mostrar únicamente el título de la app y el botón "Iniciar sesión con Google" (sin header ni lista de tareas).
- AC-06: WHEN el usuario pulsa "Iniciar sesión con Google", THE SYSTEM SHALL generar un `code_verifier` de 43 a 128 caracteres de `[A-Za-z0-9-._~]` con `crypto.getRandomValues`, un `code_challenge` igual a `BASE64URL(SHA-256(code_verifier))` de 43 caracteres sin relleno y un `state` de 16 a 128 caracteres de `[A-Za-z0-9_-]` formado por una parte aleatoria de al menos 22 caracteres más el sufijo `-n<k>` (`k` de 0 a 2), con `-n0` en el login con el botón.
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
- AC-18: WHEN el canje falla (red, `5xx` o cualquier error de `exchangeToken`), THE SYSTEM SHALL emitir `POST /auth/token` una sola vez, mostrar el login con el mensaje por `code` y el botón "Iniciar sesión con Google", y NOT ofrecer ni ejecutar ningún reintento del canje con el mismo `code`.

Sesión en memoria y seguridad (RNF-05)
- AC-19: WHEN el login termina con éxito, THE SYSTEM SHALL no dejar el `access_token` en ninguna clave ni valor de `localStorage`, `sessionStorage` ni `IndexedDB`, ni en `location`, ni en el historial, ni en el fragmento.
- AC-20: WHEN el login termina (éxito o error), THE SYSTEM SHALL no dejar `state`, `code_verifier` ni el `code` del callback en el almacenamiento del navegador.
- AC-21: WHILE hay sesión, THE SYSTEM SHALL enviar `Authorization: Bearer <JWT>` en cada petición autenticada, sin `credentials: 'include'` y sin leer ni escribir cookies.
- AC-22: WHEN una operación autenticada responde `401` con `code: unauthorized`, THE SYSTEM SHALL descartar el JWT de memoria, cancelar las consultas en curso y vaciar la caché de consultas.
- AC-23: WHEN se aplica el `401` anterior sin marca de logout, el JWT descartado superó su vigencia (o no existía) según el reloj local, y hay menos de 2 intentos silenciosos consecutivos, THE SYSTEM SHALL intentar el re-login silencioso (navegar a `GET /auth/google` con `prompt=none`) y contarlo como un intento.
- AC-24: IF el `401` llega con un JWT aún vigente según el reloj local, o hay marca de logout, THEN THE SYSTEM SHALL mostrar el login con "Tu sesión no es válida" sin reintento silencioso (sin bucle de redirecciones).
- AC-25: WHEN se muestra cualquier error de login, THE SYSTEM SHALL elegir el texto por `code` (mapa propio de la UI) y nunca mostrar el `message` del servidor; el texto se renderiza siempre como texto, no como HTML.
- AC-26: IF ya se hicieron 2 intentos silenciosos consecutivos sin que ninguna operación autenticada haya respondido `2xx` ni el usuario haya iniciado sesión con el botón entre medias, THEN THE SYSTEM SHALL mostrar el login sin iniciar un tercero, aunque el JWT descartado haya expirado, y aunque la página se haya recargado (por la redirección a Google) entre los intentos.
- AC-27: WHEN una operación autenticada responde `2xx`, o el usuario inicia sesión con el botón o cierra sesión, THE SYSTEM SHALL reiniciar a 0 el contador de intentos silenciosos.
- AC-28: THE SYSTEM SHALL tomar la base de todas las URL del gateway (llamadas de la API y navegaciones a `/auth/google`) únicamente del origen configurado en `VITE_GATEWAY_URL`, sin direcciones del gateway escritas en el código.
- AC-29: WHEN la política ante `401` navega a `prompt=none`, THE SYSTEM SHALL generar el `state` con el sufijo `-n<k+1>` (`k` es el contador en memoria); WHEN el callback devuelve un `state` que coincide con el guardado, THE SYSTEM SHALL tomar el contador del sufijo de ese `state`; THE SYSTEM SHALL NOT escribir ninguna clave nueva en `sessionStorage` para el contador.

## Fuera de alcance
- Header, nombre del usuario y botón de cerrar sesión (`layout-header.md`).
- Listado y operaciones de tareas (`tasks-list.md`, `task-create.md`, `task-edit-delete.md`, `task-toggle.md`).
- Reintento del canje reutilizando el código (descartado por el usuario) y cualquier reintento automático del login.
- Refresh de token, revocación del JWT, límite de intentos de login por IP (RF-09, Fase 2). No confundir con el máximo de 2 intentos silenciosos de esta spec, que es una guardia del cliente.
- Cabeceras CSP (E6, hosting) y emisión del JWT (gateway).
- Soporte de varias pestañas sincronizadas.

## Decisiones de UX
Sally (`bmad-agent-ux-designer`) no estuvo disponible al redactar la spec. El usuario aceptó el 2026-12-16 las propuestas del agente `ui`, que quedan como decisiones cerradas (decidido por el usuario 2026-12-16):
1. **Textos:** los de esta spec son definitivos: título "TO-DO List", botón "Iniciar sesión con Google", estados "Comprobando tu sesión…" e "Iniciando sesión…" y el mapa de mensajes de error.
2. **Botón:** botón propio (`Button` de `@libs`) con el texto "Iniciar sesión con Google"; sin logo ni SVG de marca de Google.
3. **Contenido de la pantalla:** solo el título y el botón (sin tagline ni ilustración).
4. **`prompt=select_account`:** no se usa; en el login explícito deja que Google decida (la URL de `startGoogleLogin` lleva solo `code_challenge`, `code_challenge_method` y `state`).
5. **"Restaurando sesión":** `Spinner` centrado a pantalla completa con el texto "Comprobando tu sesión…", sin esqueleto del layout y sin retardo de aparición.
6. **Fallo del canje:** se muestra el mensaje genérico del mapa según el `code`, con el botón "Iniciar sesión con Google" como única acción (sin "Reintentar" y sin pedir "vuelve a iniciar sesión" aparte).

## Preguntas abiertas
Ninguna: el máximo de 2 intentos (contador dentro del `state`), la marca de logout por pestaña, la ruta del callback, el canje sin reintento, el nombre de la variable y los puntos de UX están cerrados por el usuario. A la espera de que el usuario pase la spec a `approved`.

## Trazabilidad
Cada AC tiene prueba en verde (E4). Todas usan MSW derivado de `gateway.yaml` (`src/test/msw/contract-handlers.ts`).

| AC | Requisito | operationId | Prueba |
|---|---|---|---|
| AC-01 | RF-01, RF-08 | startGoogleLogin | `src/features/auth/silent-login.test.tsx` › AC-01 (una sola navegación, parámetros, StrictMode) |
| AC-02 | RF-08 | — | `src/features/auth/silent-login.test.tsx` › AC-02; `src/features/layout/logout.test.tsx` › AC-14 |
| AC-03 | RF-01 | — | `src/features/auth/protected-route.test.tsx` › AC-03 (sin JWT no hay contenido ni llamadas) |
| AC-04 | RF-01 | — | `src/features/auth/login-page.test.tsx` › AC-04 |
| AC-05 | RF-01 | — | `src/features/auth/login-page.test.tsx` › AC-05 (solo título y botón; sin re-login silencioso) |
| AC-06 | RF-01 | startGoogleLogin | `src/features/auth/pkce.test.ts` › AC-06 (verifier, challenge con el vector de RFC 7636, state con sufijo `-n0`) |
| AC-07 | RF-01, RNF-05 | startGoogleLogin | `src/features/auth/login-page.test.tsx` › AC-07 (navega con los parámetros PKCE, sin fetch ni prompt) |
| AC-08 | RF-01 | — | `src/features/auth/login-page.test.tsx` › AC-08 |
| AC-09 | RNF-05 | googleLoginCallback | `src/features/auth/callback-page.test.tsx` › AC-09 (el fragmento ya no está cuando sale el canje) |
| AC-10 | RNF-05 | googleLoginCallback | `src/features/auth/callback-page.test.tsx` › AC-10 (éxito y errores); `src/features/auth/no-token-persistence.test.tsx` › AC-20 |
| AC-11 | RNF-05 | googleLoginCallback | `src/features/auth/callback-page.test.tsx` › AC-11 |
| AC-12 | RF-01 | googleLoginCallback | `src/features/auth/callback-page.test.tsx` › AC-12 |
| AC-13 | RF-01 | exchangeToken | `src/features/auth/callback-page.test.tsx` › AC-13 (cuerpo exacto con el verifier original) |
| AC-14 | RF-01, RNF-05 | exchangeToken | `src/features/auth/callback-page.test.tsx` › AC-14 (JWT en memoria, marca de logout, vigencia, historial) |
| AC-15 | RF-01 | exchangeToken | `src/features/auth/callback-page.test.tsx` › AC-15 |
| AC-16 | RF-01 | googleLoginCallback | `src/features/auth/callback-page.test.tsx` › AC-16 |
| AC-17 | RF-01 | googleLoginCallback | `src/features/auth/callback-page.test.tsx` › AC-17 |
| AC-18 | RF-01 | exchangeToken | `src/features/auth/callback-page.test.tsx` › AC-18 (una sola petición, sin reintento, con botón; StrictMode; flujo nuevo) |
| AC-19 | RNF-05 | exchangeToken | `src/features/auth/no-token-persistence.test.tsx` › AC-19; `src/features/auth/session.test.ts` › AC-14 |
| AC-20 | RNF-05 | exchangeToken | `src/features/auth/no-token-persistence.test.tsx` › AC-20; `src/features/auth/callback-page.test.tsx` › AC-10 |
| AC-21 | RNF-05 | getMe | `src/features/auth/session-api.test.ts` › AC-21; `src/api/client.test.ts` › Authorization Bearer sin credentials; `src/security/source-guards.test.ts` › sin cookies ni credentials: include |
| AC-22 | RF-08 | getMe | `src/features/auth/session-api.test.ts` › AC-22; `src/features/auth/unauthorized-policy.test.tsx` › AC-22 |
| AC-23 | RF-08 | getMe, startGoogleLogin | `src/features/auth/unauthorized-policy.test.tsx` › AC-23 (JWT caducado o inexistente, menos de 2 intentos) |
| AC-24 | RF-08 | getMe | `src/features/auth/unauthorized-policy.test.tsx` › AC-24 (JWT vigente o logout: sin reintento) |
| AC-25 | RNF-05 | exchangeToken | `src/features/auth/error-messages.test.tsx` › AC-25; `src/features/auth/callback-page.test.tsx` › AC-25 (el message del servidor no se muestra) |
| AC-26 | RF-08 | getMe, startGoogleLogin | `src/features/auth/unauthorized-policy.test.tsx` › AC-26 y AC-29 (tope de 2 intentos entre recargas simuladas) |
| AC-27 | RF-08 | getMe | `src/features/auth/unauthorized-policy.test.tsx` › reinicio del contador (2xx, botón, logout); `src/features/auth/session-api.test.ts` › AC-27 |
| AC-28 | RNF-03 | startGoogleLogin | `src/features/auth/config.test.ts`; `src/features/auth/login-page.test.tsx` › AC-28; `src/features/auth/session-api.test.ts` › AC-28; `src/security/source-guards.test.ts` › AC-28 |
| AC-29 | RF-08 | getMe, startGoogleLogin | `src/features/auth/unauthorized-policy.test.tsx` › AC-29; `src/features/auth/callback-page.test.tsx` › AC-29; `src/features/auth/pkce.test.ts` › AC-29 |
