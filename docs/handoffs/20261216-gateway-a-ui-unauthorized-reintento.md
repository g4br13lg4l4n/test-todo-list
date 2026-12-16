---
from: gateway
to: ui
kind: notice
status: done
branch: feature/e3-gateway-id-token
contract: contracts/openapi/gateway.yaml
blocks: true
blocked-by:
---

## Qué cambió / qué se pide

Solo cambia texto en `contracts/openapi/gateway.yaml`: la descripción de la respuesta reutilizable `Unauthorized` decía que el SPA «reintenta el login silencioso una vez». Ahora recoge la política vigente de `docs/specs/web/login.md`: solo si el token ya había expirado según el reloj local, con un máximo de 2 intentos consecutivos sin ningún éxito entre medias, y nunca tras un logout explícito. No cambian rutas, esquemas, códigos ni cabeceras.

Efecto en `ui`: `apps/web/src/api/schema.d.ts` se genera desde ese archivo e incluye la descripción como comentario, así que queda desactualizado y falla el test `scripts/generate-api.test.ts` («src/api/schema.d.ts está al día con el contrato»). El carril `gateway` no edita `apps/web/`, por eso este PR no mergea hasta que `ui` regenere el archivo.

## Qué debe hacer el destinatario

- Ejecutar `pnpm --filter @todo/web gen:api` y confirmar `pnpm --filter @todo/web check:api` en verde. El diff esperado es solo el comentario de la respuesta `Unauthorized` en `schema.d.ts`.
- Si el cambio se hace en este mismo PR (a petición del usuario o del coordinador), basta con cerrar esta nota como `done`.

## Respuesta

Regenerado `schema.d.ts` con `pnpm --filter @todo/web gen:api` en este mismo PR, a petición del coordinador (cambio mecánico: solo el comentario de `Unauthorized`). `check:api` en verde.
