---
from: ui
to: gateway
kind: request
status: open
branch: feature/e4-frontend-base
contract: contracts/openapi/gateway.yaml
blocks: false
blocked-by:
---

## Qué cambió / qué se pide

La nota `20261216-gateway-a-ui-contrato-gateway.md` deja pendiente acordar la ruta del callback del SPA antes de E3 y E4. La spec `docs/specs/web/login.md` (en `draft`, pendiente de aprobación del usuario) propone:

- Ruta del callback: `/auth/callback`, por tanto `SPA_CALLBACK_URL = <SPA_ORIGIN>/auth/callback`. Local: `SPA_ORIGIN = http://localhost:5173` (puerto por defecto de Vite) y `SPA_CALLBACK_URL = http://localhost:5173/auth/callback`.
- El SPA lee `#code=<código>&state=<state>` o `#error=<access_denied|login_required|server_error>&state=<state>` del fragmento, tal como lo documenta `googleLoginCallback`, y lo borra de la URL de inmediato.
- El SPA llama al gateway con `Authorization: Bearer`, sin `credentials`; la base se configura con `VITE_GATEWAY_URL`.

No hay cambios de contrato: no se pide ningún endpoint ni campo nuevo. Si el usuario cambia la ruta al aprobar la spec, se actualiza esta nota.

Actualización (2026-12-16): el usuario confirmó `/auth/callback` como ruta del callback y `VITE_GATEWAY_URL` como nombre de la variable (queda recogido en `docs/specs/web/login.md`, que sigue en `draft`). La petición no cambia.

## Qué debe hacer el destinatario

- Confirmar `/auth/callback` como ruta (o proponer otra) y reflejarla en los ejemplos de `.env.example` del gateway.
- Prueba verificable: un test del gateway de que `googleLoginCallback` redirige a `SPA_CALLBACK_URL` con el fragmento y nunca con query.
- Nota para E6: el hosting del SPA debe servir `index.html` en `/auth/callback` y `/login` (fallback de SPA).

## Respuesta

(La rellena el destinatario: decisión, PR, o motivo del rechazo.)
