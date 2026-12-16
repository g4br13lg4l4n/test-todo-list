---
from: go
to: gateway
kind: notice
status: open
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

(La rellena el destinatario: decisión, PR, o motivo del rechazo.)
