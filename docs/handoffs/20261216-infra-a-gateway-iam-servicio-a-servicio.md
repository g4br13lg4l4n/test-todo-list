---
from: infra            # E6, sin carril: remitente permitido en docs/handoffs/README.md
to: gateway
kind: notice
status: done
branch: feature/e6-infra-local
contract: apps/gateway/src/clients/tasks-client.ts
blocks: false
blocked-by:
---

## Qué cambió / qué se pide

Solo informativo, **sin acción por ahora**. E6 (parte local) dejó listas las imágenes (`infra/docker/`) y un
esqueleto de despliegue (`.github/workflows/deploy-qa.yml`). Verificado con Docker real: el gateway y el
servicio Go respetan `PORT` (Cloud Run lo inyecta), así que no hace falta ningún cambio de código.

Queda abierta la autenticación servicio a servicio hacia Go (ADR 0001, "Decisiones de E1"): proteger el
Cloud Run de `tasks` con IAM exige que el gateway envíe un ID token de Google, pero hoy el gateway reenvía
el `Authorization: Bearer` del usuario, que Go necesita intacto. La salida candidata es mandar el ID token en
`X-Serverless-Authorization`. **No se decide ni implementa aquí**: un ADR con Winston lo cerrará y entonces
se abrirá una nota concreta. El workflow de despliegue no fija ninguna política de invocación para `tasks`.

## Qué debe hacer el destinatario

Nada hasta que exista el ADR. No añadir ID tokens ni cabeceras nuevas al cliente de `tasks` por anticipado.

## Respuesta

Sustituida por la nota `docs/handoffs/20261216-go-a-gateway-id-token-cloud-run.md`: el ADR 0002 (aceptado por el usuario el 2026-12-16, opción A) cerró la decisión y esa nota contiene las acciones concretas para el gateway. Esta nota era solo informativa y queda cerrada.
