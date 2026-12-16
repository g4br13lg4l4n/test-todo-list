# ADR 0002 — Autenticación servicio a servicio gateway → Go en Cloud Run

- Estado: aceptado el 2026-12-16 por el usuario (opción A). Lo marcado *a confirmar* se verifica en el primer despliegue a QA (E6).
- Relacionado: ADR 0001 (JWT en memoria). Cierra la decisión abierta del análisis (§4, decisión 4: "Go solo es invocable por el gateway (IAM de Cloud Run)") y el pendiente que dejó E1/E3.

## Contexto

El gateway reenvía a Go la cabecera `Authorization: Bearer <JWT del usuario>` sin interpretarla, y Go la verifica con el JWKS del gateway (ES256, `iss`, `aud`, `exp`, `sub` = `userId`). Eso autentica al **usuario**, pero no impide que cualquiera que conozca la URL de Go la llame directamente y se salte lo que hace el gateway (límite de body, validación del contrato, CORS).

Proteger a Go con IAM de Cloud Run (`roles/run.invoker`) exige que quien invoca presente un ID token de su cuenta de servicio. Ese token se envía normalmente en `Authorization`, la misma cabecera que ya ocupa el JWT del usuario.

Verificado en el código (2026-12-16): el cliente del gateway solo reenvía `Authorization`, `Accept` y `Content-Type`; el middleware de Go solo lee `Authorization`.

## Decisión

- **Go es privado.** El servicio Go de Cloud Run no tiene `allUsers` ni `allAuthenticatedUsers` como invocadores. Solo la cuenta de servicio del gateway tiene `roles/run.invoker` sobre él. En la Fase 1 el ingress queda en el valor por defecto (`all`): el control es IAM, no la red.
- **Dos cabeceras, dos identidades.** El gateway envía a Go:
  - `Authorization: Bearer <JWT del usuario>`, sin interpretarlo (sin cambios respecto a E3).
  - `X-Serverless-Authorization: Bearer <ID token de la cuenta de servicio del gateway>`, con `audience` igual a la URL base del servicio Go. *A confirmar:* Cloud Run valida esta cabecera cuando `Authorization` lleva otro token.
- **Go no cambia.** Su middleware sigue verificando solo el JWT del usuario y no lee `X-Serverless-Authorization`. Si la plataforma la reenvía, se ignora.
- **El ID token nunca se registra** en logs, errores ni trazas, ni en el gateway ni en Go.
- **Configuración del gateway:** `GO_SERVICE_AUTH=none|cloudrun-iam`. Por defecto `none` en local. En `APP_ENV` `qa` y `prod` el gateway **se niega a arrancar** con `none`: no se puede desplegar sin esta protección por olvido.
- **Obtención del token:** el gateway lo pide a su cuenta de servicio (servidor de metadatos o `google-auth-library`), lo cachea hasta poco antes de expirar y lo renueva. *A confirmar:* duración y mecanismo exacto.
- **Contratos:** `gateway.yaml` y `tasks.yaml` no cambian. La invocación por IAM es infraestructura, no parte de la API; Go nunca ve ese token como credencial.

## Local y pruebas

- Local y suite de tests del gateway: `GO_SERVICE_AUTH=none`, sin cabecera. Go local no cambia.
- Tests del gateway: un proveedor de ID token falso inyectable; se comprueba que con `cloudrun-iam` la cabecera `X-Serverless-Authorization` acompaña cada llamada a Go, que `Authorization` del usuario no se altera y que el token no aparece en logs ni en respuestas.
- Test de arranque: `APP_ENV` `qa` o `prod` con `GO_SERVICE_AUTH=none` falla al iniciar.

## Consecuencias

Positivas:
- Defensa en profundidad: la plataforma (IAM) y la aplicación (JWT) son controles independientes.
- Una llamada directa a Go sin la identidad del gateway la rechaza la plataforma antes de llegar al contenedor.
- Sin claves ni secretos nuevos: la identidad es la de la cuenta de servicio.
- Go y los contratos no cambian.

Negativas, aceptadas:
- Dependencia nueva en el gateway (`google-auth-library` o equivalente) y acoplamiento a GCP en ese cliente.
- Una petición extra al servidor de metadatos cada vez que expire el token cacheado.
- Más configuración en E6: cuentas de servicio, `run.invoker` y `audience`.
- Con ingress `all`, la URL de Go sigue siendo alcanzable desde internet; la plataforma la rechaza, pero no está aislada en red.

## Verificación en el primer despliegue a QA (E6)

1. Llamar a Go solo con el JWT del usuario, sin ID token: la plataforma lo rechaza (401/403) y no llega al middleware.
2. Llamar a Go con un ID token de otra cuenta de servicio: rechazada.
3. Llamar por el gateway con sesión válida: 200 y la tarea acotada al `sub`.
4. El ID token no aparece en los logs de ninguno de los dos servicios.

Si la cabecera no se comporta como se supone (por ejemplo, la plataforma no la valida o no la deja pasar), no se improvisa: se abre un ADR nuevo con la salida elegida. La opción B queda como medida temporal solo con decisión explícita del usuario.

## Pendiente

- Nombres de las cuentas de servicio (gateway y Go) y del proyecto de QA: los fija E6 cuando exista el proyecto.
- Revisar el ingress `internal` con egress por VPC (opción C) antes de PROD (E9).

## Alternativas descartadas

- **B — Go público, solo JWT.** Sin cambios de código, pero Go queda expuesto sin una segunda capa, se pueden saltar las protecciones del gateway y contradice la decisión 4 del análisis.
- **C — A más ingress `internal` con VPC.** Más fuerte, pero añade red y configuración desproporcionadas para QA. Se puede añadir después sin rehacer esta decisión.
- **JWT de servicio propio firmado por el gateway.** Reinventa lo que la plataforma ya ofrece y añade claves que custodiar.
