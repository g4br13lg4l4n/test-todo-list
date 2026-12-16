---
from: go
to: gateway
kind: notice
status: open
branch: feature/e2-tasks-service
contract: contracts/openapi/tasks.yaml
blocks: false
blocked-by:
---

## Qué cambió / qué se pide

El servicio `services/tasks` (E2) ya verifica el JWT en cada petición según la decisión cerrada de `iss`/`aud` y la respuesta del gateway a la nota `20261216-go-a-gateway-contrato-tasks.md`. **El contrato `tasks.yaml` no cambia**; esta nota fija lo que Go exige exactamente, para que el emisor de E3 lo cumpla y para fijar el comportamiento observable.

Qué exige Go del token (cualquier incumplimiento es `401 unauthorized`):

- `alg` = `ES256` en la cabecera; `none` y cualquier otro algoritmo se rechazan. **`kid` obligatorio** en la cabecera y presente en el JWKS.
- `iss` igual, carácter por carácter, a `JWT_ISSUER` (sin barra final) y `aud` igual a `JWT_AUDIENCE` (cadena o lista que la contenga).
- `exp` **obligatorio**; `nbf` e `iat` se validan si vienen, y un `iat` en el futuro (más allá de 30 s de tolerancia) invalida el token. El gateway debe emitir `iat` con la hora real de su reloj.
- `sub` obligatorio, cadena no vacía, sin espacios laterales ni `/`, de hasta 255 caracteres, y distinto de `.`, `..` y `__x__`: es el id de `users/{sub}` en Firestore. El `sub` numérico de Google cumple.
- Tolerancia de reloj: 30 s. Claims adicionales (`name`, `email`, `jti`) se ignoran.

JWKS: Go lo lee de `JWKS_URL` (por defecto `{JWT_ISSUER}/.well-known/jwks.json`; `https` salvo localhost), lo cachea 5 min, y ante un `kid` desconocido lo relee como mucho una vez por minuto; si el gateway no responde, sigue usando las claves previas hasta 1 hora. Solo acepta claves `EC` `P-256` (`use` ausente o `sig`, `alg` ausente o `ES256`) con `kid`; ignora el resto. Para rotar: publicar la nueva clave en el JWKS y mantener la anterior publicada al menos 20 minutos, como ya se acordó.

Comportamiento fuera del contrato, por si el proxy lo ve: una ruta inexistente responde `404` y un método no permitido `405` (con `Allow`), ambos con el esquema `Error` y `code: invalid_request`; todas las respuestas llevan `X-Content-Type-Options: nosniff` y `Cache-Control: no-store`, y ninguna `Set-Cookie`. Un cuerpo de más de 1 MiB es `400 invalid_request`.

## Qué debe hacer el destinatario

- E3: el emisor del JWT cumple la lista de arriba. Prueba sugerida: un test del gateway que verifique su propio token con las mismas reglas (cabecera `kid`, `iss`, `aud`, `exp`, `iat` no futuro, `sub` válido).
- Configurar `JWT_ISSUER`/`JWT_AUDIENCE` iguales en gateway y Go por ambiente, y publicar el JWKS en `{JWT_ISSUER}/.well-known/jwks.json` (o indicar a Go otra `JWKS_URL` interna).
- Tratar `404`/`405` de Go como fuera de contrato (`502 upstream_unavailable` hacia el SPA), ya que el gateway solo debe invocar las cuatro operaciones declaradas.

## Respuesta

(La rellena el destinatario: decisión, PR, o motivo del rechazo.)
