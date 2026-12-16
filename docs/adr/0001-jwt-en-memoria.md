# ADR 0001 — Autenticación con JWT en memoria, sin cookies

- Estado: aceptado el 2026-12-16 por el usuario (opción A). Los detalles marcados como *pendiente* se cierran en E1/E3 y en las specs de UI.
- Sustituye: el requisito original "SSO, refresh token y cookies para las sesiones, validar httpOnly para QA" (`docs/requeriments.md`), RNF-05 y RF-08 del análisis.

## Contexto

El análisis proponía el patrón BFF: tokens en cookies `httpOnly; Secure; SameSite`, refresh con rotación y sesiones en Firestore. Se decidió no usar cookies y autenticar con JWT.

## Decisión

- El login con Google (OIDC, flujo code) lo ejecuta el **gateway** (Node). Tras autenticar, emite un JWT de acceso firmado con **ES256**, de ≈15 min, con `iss`, `aud`, `sub`, `exp`, `iat`, `jti` y `kid`. Publica la clave pública en `/.well-known/jwks.json`; la privada vive en Secret Manager.
- **No hay refresh token ni sesión en servidor.** El SPA guarda el JWT solo en memoria. Al recargar intenta un re-login silencioso con Google (`prompt=none`).
- El SPA envía `Authorization: Bearer`. El gateway lo reenvía sin interpretarlo; el servicio Go lo verifica con la clave pública y toma el `userId` de `sub`.
- La seguridad de los datos (aislamiento por usuario) queda en Go; Node autentica y expone la API pública.
- Defensa anti-XSS en lugar de `httpOnly`: CSP estricta con allowlist mínima de orígenes de scripts (`'self'` más orígenes propios, sin CDN públicos), `connect-src` limitado al gateway, datos de usuario siempre como texto, validación de entradas contra OpenAPI y auditoría de dependencias. Detalle por carril en cada `AGENTS.md`.

## Consecuencias

Positivas:
- SPA y gateway pueden estar en orígenes distintos; no se depende de `SameSite`.
- No hay CSRF que mitigar.
- No hay colección `sessions/*`: se cierra la contradicción de quién persiste las sesiones.
- Go verifica sin llamar al gateway en cada petición.

Negativas, aceptadas:
- Un XSS que salte la CSP puede usar el JWT mientras la pestaña esté abierta. Con el token solo en memoria no se roba para uso posterior, pero `httpOnly` no sería más fuerte frente a acciones ejecutadas en la propia página.
- El JWT emitido no se revoca: el logout descarta el token del cliente y el emitido vale hasta expirar (≤15 min).
- Si la sesión de Google expira, o tras un logout, el usuario ve la pantalla de login; recargar cuesta una redirección extra.
- La clave privada de firma queda en el gateway, expuesto a internet.

## Pendiente de detalle

- **Entrega del JWT al SPA sin ponerlo en la URL.** Propuesta: PKCE propio entre SPA y gateway. El callback redirige con un código firmado de ≤60 s, ligado al `code_challenge`; el SPA lo canjea en `POST /auth/token` con su `code_verifier`. Sin estado en servidor. Cerrar en E1 (contrato) y E3.
- **Logout con re-login silencioso:** tras un logout explícito, el SPA no debe reintentar `prompt=none` (la sesión de Google sigue activa). Un booleano sin secretos en `sessionStorage` lo recuerda; se define en la spec de login.
- Rotación de claves de firma (`kid`) y tiempo de caché del JWKS en Go.
- Rate limit de login por IP (F2): sin cambios, pero necesita `trust proxy`.

## Decisiones de E1 (2026-12-16, aprobadas por el usuario)

- **Claims y `iss`/`aud`:** `iss` es la URL pública del gateway del ambiente, sin barra final (`JWT_ISSUER`; `http://localhost:3000` en local). `aud` es una cadena por ambiente (`JWT_AUDIENCE`): `todo-list-api-local`, `todo-list-api-qa`, `todo-list-api-prod`. `sub` es el `sub` de Google y es el `userId` de `users/{sub}`.
- **Perfil en el JWT:** además de los claims estándar, solo `name` y `email`. `/me` los devuelve del token; no hay foto ni perfil en Firestore.
- **`state` y `code_verifier` del login:** el redirect a Google recarga la página, así que se guardan en `sessionStorage` antes de redirigir, se leen y se borran en el callback (éxito o error). Es la única excepción, junto con el booleano de logout, a "nada persistido en el navegador". Nunca se guarda el JWT ni el código firmado.
- **Código de canje:** firmado, vale ≤60 s y puede canjearse más de una vez dentro de ese plazo, siempre con su `code_verifier`. Es el costo de no guardar estado en el servidor.
- **Entrega:** el código viaja en el fragmento de la URL del callback del SPA, nunca en la query, y el JWT nunca va en una URL.
- **Autenticación servicio a servicio hacia Go:** resuelta en el [ADR 0002](0002-autenticacion-servicio-a-servicio.md) (IAM de Cloud Run con `X-Serverless-Authorization`, para no chocar con el `Authorization` del usuario).

## Alternativas descartadas

- **B — refresh token opaco en `localStorage`** con rotación y detección de reuso: sesión persistente, pero un XSS lo roba durante días y obliga a persistir sesiones en Firestore.
- **C — refresh token en cookie `httpOnly`** y access en memoria: más seguro que B, pero reintroduce cookies y la restricción de mismo sitio.
