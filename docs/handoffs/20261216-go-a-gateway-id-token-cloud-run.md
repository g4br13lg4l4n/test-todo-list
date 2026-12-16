---
from: go
to: gateway
kind: notice
status: done
branch: feature/e6-adr-iam-servicios
contract: contracts/openapi/tasks.yaml
blocks: false
blocked-by:
---

## Qué cambió / qué se pide

El ADR `docs/adr/0002-autenticacion-servicio-a-servicio.md` (aceptado por el usuario el 2026-12-16, opción A) hace que el servicio Go de Cloud Run sea **privado**: solo la cuenta de servicio del gateway puede invocarlo. Esto obliga al gateway a presentar su identidad de servicio además del JWT del usuario.

Origen: decisión de arquitectura (Winston) aprobada por el usuario; se registra desde el lado de Go porque protege su servicio. Go no cambia: su middleware JWT sigue igual y no lee la cabecera nueva. `tasks.yaml` y `gateway.yaml` no cambian.

## Qué debe hacer el destinatario

Criterios verificables:

- En cada llamada a Go, el cliente del gateway añade `X-Serverless-Authorization: Bearer <ID token>` con `audience` igual a la URL base de Go, y mantiene `Authorization` con el JWT del usuario sin tocarlo. Prueba: con un proveedor de token falso, la petición hacia Go lleva ambas cabeceras y `Authorization` es idéntica a la que recibió el gateway.
- Variable `GO_SERVICE_AUTH=none|cloudrun-iam`, con `none` por defecto en local y en la suite de tests (sin cabecera). Con `cloudrun-iam` se obtiene el ID token de la cuenta de servicio, se cachea hasta poco antes de expirar y se renueva.
- Con `APP_ENV` `qa` o `prod` y `GO_SERVICE_AUTH=none`, el gateway falla al arrancar. Prueba de arranque.
- El ID token nunca aparece en logs, mensajes de error ni respuestas. Prueba: ni la salida de logs ni el cuerpo de un error de Go contienen el token.
- Si el proveedor del token falla, el gateway responde con el error ya definido para el servicio caído (`upstream_unavailable`, 502), sin caer a una llamada sin identidad de servicio.
- `.env.example` documenta `GO_SERVICE_AUTH` y, si hace falta, la URL de audiencia. Sin secretos.
- Dependencia nueva (`google-auth-library` o equivalente) con versión fijada; `pnpm install --frozen-lockfile` verde.

Sigue pendiente de verificar en el primer despliegue a QA (E6): que Cloud Run valide `X-Serverless-Authorization` con `Authorization` ocupada; el ADR 0002 lista las cuatro comprobaciones.

## Respuesta

Hecho en la rama `feature/e3-gateway-id-token` (carril gateway, épica E3), sin cambios de contrato ni de Go.

- `apps/gateway/src/clients/service-auth.ts`: `ServiceTokenProvider` y un proveedor con caché (`createCachedIdTokenProvider`) que renueva 60 s antes de `exp`, unifica las peticiones concurrentes y no cachea fallos. El `exp` se lee del payload solo para dimensionar la caché. Un token sin forma de JWT (o con saltos de línea) se rechaza. Todo fallo sale como `ServiceAuthError` genérico, sin el mensaje ni la causa del origen.
- `apps/gateway/src/clients/google-id-token.ts`: único punto que habla con GCP (`google-auth-library` 11.4.1, versión exacta en `package.json`; `GoogleAuth.getIdTokenClient(audience)` y `idTokenProvider.fetchIdToken`, que en Cloud Run usa el servidor de metadatos). Las pruebas nunca lo ejecutan.
- `apps/gateway/src/clients/tasks-client.ts`: con proveedor, cada llamada añade `X-Serverless-Authorization: Bearer <ID token>`; `Authorization` se reenvía como llegó. Si el token no se obtiene, lanza `UpstreamUnavailableError` (el manejador ya lo traduce a 502 `upstream_unavailable`) antes de hacer ninguna llamada: nunca cae a una petición sin identidad de servicio. Se registra un mensaje fijo sin causa ni token.
- `GO_SERVICE_AUTH=none|cloudrun-iam` (`none` por defecto) y `GO_SERVICE_AUDIENCE` opcional (por defecto `TASKS_SERVICE_URL` sin barra final) en `config.ts`. Con `APP_ENV` `qa` o `prod` y `none` (explícito u omitido) `loadConfig` lanza `ConfigError` y el proceso termina con código 1. Documentado en `.env.example`, sin secretos. `deploy-qa.yml` ya fija `GO_SERVICE_AUTH=cloudrun-iam` y no necesita `GO_SERVICE_AUDIENCE` mientras Go se invoque por su URL `.run.app`.
- Pruebas: `test/clients/service-auth.test.ts` (caché, margen, concurrencia, fallo, token inválido), `test/clients/tasks-client.test.ts` (ambas cabeceras idénticas a las recibidas, sin cabecera con `none`, fallo del proveedor sin llamada a Go), `test/app/tasks.routes.test.ts` (extremo a extremo con proveedor falso: 502 `upstream_unavailable`, el token ausente de respuesta, cabeceras y registros, cabecera del cliente ignorada), `test/config.test.ts` y `test/startup/server-startup.test.ts` (arranca el servidor real con `qa`/`prod` y `none`: código 1 y mensaje que nombra `GO_SERVICE_AUTH`).

Sin verificar (necesita GCP real, primer despliegue a QA en E6): que `google-auth-library` obtenga el ID token con la audiencia correcta desde Cloud Run y que la plataforma valide `X-Serverless-Authorization` con `Authorization` ocupada (las cuatro comprobaciones del ADR 0002). Para E6: la cuenta de servicio del gateway necesita `roles/run.invoker` sobre Go; no hace falta ninguna variable más.
