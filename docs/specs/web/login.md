---
feature: login
status: draft              # draft | approved | implemented. Solo el usuario la pasa a `approved`.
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
- Decisiones cerradas por el usuario (2026-12-16, segunda tanda, incorporadas a esta spec):
  1. **Ruta del callback:** `/auth/callback`. El gateway la fija con `SPA_CALLBACK_URL = <SPA_ORIGIN>/auth/callback` (local: `http://localhost:5173/auth/callback`). Nota ui→gateway: `docs/handoffs/20261216-ui-a-gateway-ruta-callback-spa.md`.
  2. **Guardia del `401`:** el re-login silencioso tras un `401` solo se permite si el JWT descartado ya no es vigente según el reloj local (superó su `expires_in`) o no había JWT, y el **máximo es de 2 intentos** consecutivos. Cómo se cuenta ese máximo entre recargas queda abierto (Preguntas abiertas, PA-1).
  3. **Canje del código:** no se reintenta reutilizando el código. Si el canje falla, el usuario vuelve a iniciar sesión con el botón (nuevo `state` y nuevo `code_verifier`).
  4. **URL del gateway:** la variable se llama `VITE_GATEWAY_URL` (`apps/web/.env.example`).
- Solo `src/security/browser-storage.ts` toca `sessionStorage`. Claves permitidas: `state`, `code_verifier` y el booleano de logout. Nunca el JWT ni el código del callback. Ninguna decisión de esta spec amplía esa lista sin permiso expreso del usuario (ver PA-1).

## Rutas
| Ruta | Contenido |
|---|---|
| `/login` | Pantalla de login (estado "sin sesión"). Nunca dispara el re-login silencioso. |
| `/auth/callback` | Destino de la redirección del gateway (`SPA_CALLBACK_URL`). Procesa el fragmento y canjea el código. Ruta confirmada por el usuario. |
| `/` y demás rutas de la app | Protegidas: exigen JWT en memoria. |

## Flujo
1. **Arranque en una ruta protegida sin JWT (recarga o primera visita).** Si la marca de logout no está, se navega una sola vez a `GET /auth/google` con `prompt=none` (re-login silencioso). Si está, se va a `/login`. Este arranque no cuenta para el máximo de 2 intentos de la política ante `401`.
2. **Botón "Iniciar sesión con Google".** Se genera `code_verifier` y `state`, se derivan el `code_challenge` (S256), se guardan `state` y `code_verifier` y se navega (no `fetch`) a `GET /auth/google?code_challenge=…&code_challenge_method=S256&state=…`. La base de la URL es el origen de `VITE_GATEWAY_URL`.
3. **Callback `/auth/callback`.** El gateway devuelve el control con un fragmento: `#code=<código>&state=<state>` o `#error=<access_denied|login_required|server_error>&state=<state>`. La app limpia el fragmento, lee y borra `state` y `code_verifier`, compara `state` y, con `code`, hace `POST /auth/token` con `{ code, code_verifier }`. Una sola vez: el canje no se reintenta.
4. **Éxito (`200`).** El `access_token` se guarda en una variable de módulo, se limpia la marca de logout, se registra la hora de recepción y `expires_in`, y se navega a `/` sin dejar el callback en el historial. Todas las llamadas llevan `Authorization: Bearer`, sin `credentials: 'include'`.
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
- `401` (`code: unauthorized`) en `getMe` o en cualquier operación de tareas: se descarta el JWT de memoria y se cancelan las consultas en curso. Una mutación en vuelo no se reenvía tras volver a iniciar sesión.
- Se intenta el re-login silencioso (`prompt=none`) solo si se cumplen **las tres** condiciones:
  1. no hay marca de logout;
  2. el JWT descartado ya había superado su vigencia (`expires_in`, medida con el reloj de la pestaña desde que se recibió) o no había JWT. Un `401` con un JWT aún vigente según el reloj local no es una expiración sino un fallo del gateway: se muestra el login con "Tu sesión no es válida", sin reintento;
  3. el contador de intentos silenciosos consecutivos es menor que 2.
- **Qué es un intento y cuándo se reinicia.** Un intento es cada navegación a `GET /auth/google?prompt=none` iniciada por esta política (el arranque del paso 1 del flujo no cuenta). El contador vuelve a 0 cuando una operación autenticada responde `2xx`, cuando el usuario inicia sesión con el botón y cuando cierra sesión. Es decir, el máximo es de 2 intentos **consecutivos sin ningún éxito entre medias**.
- **Alcance real de la guardia.** Con la condición 2 activa, un JWT recién emitido no puede provocar otro intento hasta que caduque, así que la condición 3 solo se alcanza si la sesión silenciosa se restauró pero ninguna operación autenticada llegó a responder `2xx` antes de que el JWT caducara (por ejemplo, el servicio de tareas estuvo caído). Es una red de seguridad contra bucles de redirección, no el mecanismo habitual.
- `#error=login_required` en el callback termina la cadena: se muestra el login sin mensaje y sin reintento.
- `400 invalid_grant` en el canje **no** dispara este flujo: muestra el login con el mensaje de error.
- Cómo persiste el contador entre las recargas que provoca `prompt=none` queda abierto: PA-1. Los criterios de aceptación se formulan por comportamiento y valen para cualquiera de las alternativas.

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
- AC-18: WHEN el canje falla (red, `5xx` o cualquier error de `exchangeToken`), THE SYSTEM SHALL emitir `POST /auth/token` una sola vez, mostrar el login con el mensaje por `code` y el botón "Iniciar sesión con Google", y NOT ofrecer ni ejecutar ningún reintento del canje con el mismo `code`.

Sesión en memoria y seguridad (RNF-05)
- AC-19: WHEN el login termina con éxito, THE SYSTEM SHALL no dejar el `access_token` en ninguna clave ni valor de `localStorage`, `sessionStorage` ni `IndexedDB`, ni en `location`, ni en el historial, ni en el fragmento.
- AC-20: WHEN el login termina (éxito o error), THE SYSTEM SHALL no dejar `state`, `code_verifier` ni el `code` del callback en el almacenamiento del navegador.
- AC-21: WHILE hay sesión, THE SYSTEM SHALL enviar `Authorization: Bearer <JWT>` en cada petición autenticada, sin `credentials: 'include'` y sin leer ni escribir cookies.
- AC-22: WHEN una operación autenticada responde `401` con `code: unauthorized`, THE SYSTEM SHALL descartar el JWT de memoria y cancelar las consultas en curso.
- AC-23: WHEN se aplica el `401` anterior sin marca de logout, el JWT descartado superó su vigencia (o no existía) según el reloj local, y hay menos de 2 intentos silenciosos consecutivos, THE SYSTEM SHALL intentar el re-login silencioso (navegar a `GET /auth/google` con `prompt=none`) y contarlo como un intento.
- AC-24: IF el `401` llega con un JWT aún vigente según el reloj local, o hay marca de logout, THEN THE SYSTEM SHALL mostrar el login con "Tu sesión no es válida" sin reintento silencioso (sin bucle de redirecciones).
- AC-25: WHEN se muestra cualquier error de login, THE SYSTEM SHALL elegir el texto por `code` (mapa propio de la UI) y nunca mostrar el `message` del servidor; el texto se renderiza siempre como texto, no como HTML.
- AC-26: IF ya se hicieron 2 intentos silenciosos consecutivos sin que ninguna operación autenticada haya respondido `2xx` ni el usuario haya iniciado sesión con el botón entre medias, THEN THE SYSTEM SHALL mostrar el login sin iniciar un tercero, aunque el JWT descartado haya expirado, y aunque la página se haya recargado entre los intentos.
- AC-27: WHEN una operación autenticada responde `2xx`, o el usuario inicia sesión con el botón o cierra sesión, THE SYSTEM SHALL reiniciar a 0 el contador de intentos silenciosos.
- AC-28: THE SYSTEM SHALL tomar la base de todas las URL del gateway (llamadas de la API y navegaciones a `/auth/google`) únicamente del origen configurado en `VITE_GATEWAY_URL`, sin direcciones del gateway escritas en el código.

## Fuera de alcance
- Header, nombre del usuario y botón de cerrar sesión (`layout-header.md`).
- Listado y operaciones de tareas (`tasks-list.md`, `task-create.md`, `task-edit-delete.md`, `task-toggle.md`).
- Reintento del canje reutilizando el código (descartado por el usuario) y cualquier reintento automático del login.
- Refresh de token, revocación del JWT, límite de intentos de login por IP (RF-09, Fase 2). No confundir con el máximo de 2 intentos silenciosos de esta spec, que es una guardia del cliente.
- Cabeceras CSP (E6, hosting) y emisión del JWT (gateway).
- Soporte de varias pestañas sincronizadas.

## Pendiente de UX
Sally (`bmad-agent-ux-designer`) no estuvo disponible al redactar la spec. Preguntas para el usuario antes de aprobar (siguen abiertas; no se han decidido):
1. Textos finales (español) del título, del botón, de los estados "Comprobando tu sesión…" / "Iniciando sesión…" y de los cuatro mensajes de error. Los de arriba son provisionales.
2. ¿El botón sigue las guías de marca de Google (logo oficial "G" y colores) o es un botón propio con el texto "Iniciar sesión con Google"? El logo implica empaquetar un SVG propio, nunca una URL externa.
3. ¿La pantalla de login lleva algo más que título y botón (tagline, ilustración)? RF-01 dice "solo la pantalla de login"; esta spec asume lo mínimo.
4. En el login explícito, ¿se usa `prompt=select_account` para que el usuario elija cuenta, o se deja que Google decida?
5. Pantalla de "Restaurando sesión": ¿spinner centrado a pantalla completa o esqueleto del layout? ¿Se retrasa su aparición unos ms para evitar parpadeos?
6. Tras un fallo del canje solo queda el botón principal (sin "Reintentar"). ¿El mensaje debe pedir explícitamente "vuelve a iniciar sesión" o basta el texto genérico del mapa?

## Preguntas abiertas
Lo que bloquea la aprobación:

1. **PA-1. Cómo aplicar "máximo 2 intentos" sin ampliar la excepción de `sessionStorage`.** `prompt=none` navega a Google y la página se recarga, así que un contador en una variable de módulo se pierde. La única excepción permitida a `sessionStorage` (decisión cerrada) son `state`, `code_verifier` y el booleano de logout. Alternativas:
   - **A. Contador solo en memoria (misma carga de página).** No toca el almacenamiento. Pero la navegación a Google descarga la página, así que dentro de una carga solo cabe un intento: no hace cumplir "2" entre recargas y deja la protección contra bucles únicamente a la condición del reloj local. No cumple literalmente el máximo de 2.
   - **B. El contador viaja dentro del `state`** (ya permitido). El `state` pasa a ser `<aleatorio de al menos 16 caracteres>-n<k>` (cumple `[A-Za-z0-9_-]{16,128}`); el gateway lo devuelve sin interpretarlo; en el callback la app lee `k` y lo guarda en una variable de módulo (la SPA no se recarga entre el callback y el siguiente `401`). No amplía la excepción ni toca el contrato, a costa de mezclar un dato de control con el valor anti-CSRF (el usuario puede editarlo, lo que no importa: es una guardia anti-bucle, no un límite de seguridad) y de que el contador se pierda si el flujo no regresa por el callback.
   - **C. Pedir al usuario que amplíe la excepción** con una cuarta clave en `browser-storage.ts`: un entero sin secretos (`auth.silent_attempts`, 0 a 2), borrado al reiniciar el contador. Es lo más simple y robusto de probar (sobrevive a cualquier recarga) y no almacena nada sensible; exige actualizar `apps/web/AGENTS.md` y la lista de claves permitidas.

   **Recomendación del agente `ui`: C**, porque es un entero sin secretos, de comprobación trivial, y evita acoplar el `state`. Si el usuario no quiere ampliar la excepción, **B**. A no cumple el requisito. Hasta que el usuario decida, esta spec NO amplía `sessionStorage`: AC-23, AC-26 y AC-27 están escritos por comportamiento y la prueba simula la recarga entre intentos.
2. **Marca de logout por pestaña.** `sessionStorage` es por pestaña: tras cerrar sesión en una pestaña, una pestaña nueva intentará el re-login silencioso y, con la sesión de Google activa, entrará sin pulsar nada. Es consecuencia de la decisión de guardar el booleano en `sessionStorage` (ADR 0001). ¿Se acepta?

Decididas por el usuario (2026-12-16) e incorporadas arriba: ruta del callback `/auth/callback`; guardia del `401` por vigencia según el reloj local y máximo de 2 intentos; canje sin reintento con el mismo código; nombre `VITE_GATEWAY_URL`.

Supuesto de reloj: la vigencia se mide con la hora de la pestaña desde la recepción más `expires_in`; si el usuario cambia la hora del sistema, la guardia puede equivocarse (consecuencia aceptada de elegir "reloj local").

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
| AC-18 | RF-01 | exchangeToken | `src/features/auth/callback-page.test.tsx` › fallo del canje: una sola petición, sin reintento y con botón de login |
| AC-19 | RNF-05 | exchangeToken | `src/features/auth/no-token-persistence.test.tsx` › ninguna clave contiene el JWT |
| AC-20 | RNF-05 | exchangeToken | `src/features/auth/no-token-persistence.test.tsx` › no quedan state ni verifier |
| AC-21 | RNF-05 | getMe | `src/api/client.test.ts` › Authorization Bearer sin credentials (existe) y `src/features/auth/session.test.ts` |
| AC-22 | RF-08 | getMe | `src/features/auth/unauthorized-policy.test.tsx` › descarta el JWT |
| AC-23 | RF-08 | getMe, startGoogleLogin | `src/features/auth/unauthorized-policy.test.tsx` › JWT expirado y menos de 2 intentos: reintento silencioso |
| AC-24 | RF-08 | getMe | `src/features/auth/unauthorized-policy.test.tsx` › JWT vigente o logout: sin reintento |
| AC-25 | RNF-05 | exchangeToken | `src/features/auth/error-messages.test.tsx` › texto por código |
| AC-26 | RF-08 | getMe, startGoogleLogin | `src/features/auth/unauthorized-policy.test.tsx` › tope de 2 intentos entre recargas (simula la recarga) |
| AC-27 | RF-08 | getMe | `src/features/auth/unauthorized-policy.test.tsx` › el contador se reinicia con 2xx, login y logout |
| AC-28 | RNF-03 | startGoogleLogin | `src/api/client.test.ts` y `src/features/auth/login-page.test.tsx` › base solo de `VITE_GATEWAY_URL` |
