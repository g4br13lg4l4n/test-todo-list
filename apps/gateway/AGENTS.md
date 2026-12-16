<!-- bmad:context -->
<!-- Verified 2026-12-16 against ce4c06a6cf8121fa8a2e1ce33369ee2e35aaf9ac. Managed by bmad-project-context; edits inside this block are replaced on refresh. Keep anything you want preserved outside the markers. -->

## Carril `gateway` — API Gateway / BFF

Express que autentica al usuario con Google (OIDC), emite el JWT de acceso y reenvía las peticiones al servicio Go. Reglas compartidas y protocolo de handoffs: `AGENTS.md` de la raíz. Épicas propias: E1 (contrato, junto con `go`) y E3.

## Policy

- Edita solo `apps/gateway/` y `contracts/openapi/gateway.yaml`. Nada en `apps/web/` ni `services/`.
- Eres proveedor de `ui` y consumidor de `go`. Un cambio en `gateway.yaml`, claims del JWT, JWKS o códigos de error lleva un handoff `notice` a `ui` en el mismo PR. Si necesitas algo que `tasks.yaml` no ofrece, abre un handoff `request` a `go`; no lo resuelvas en el gateway con lógica de tareas.
- Atiende las notas `to: gateway` con `status: open` antes de empezar, incluidas las peticiones de `ui` que haya que reenviar a `go`.
- Secretos (client secret de Google, clave privada de firma del JWT) solo por variables de entorno o Secret Manager; el repo contiene únicamente `.env.example`.
- El rate limit por IP (RF-09) es Fase 2: no se implementa en F1.

## Conventions that differ from defaults

- Flujo OIDC code con Google. Emite un JWT de acceso ES256, ≈15 min, con `iss`, `aud`, `sub`, `exp`, `iat`, `jti` y `kid`; sin refresh token ni estado de sesión. Publica la clave pública en `/.well-known/jwks.json` para que Go verifique; la privada solo en Secret Manager.
- Entrega del JWT al SPA: el callback nunca lo pone en la URL. Redirige con un código firmado de ≤60 s ligado al `code_challenge` PKCE del SPA, que este canjea con `POST /auth/token` y su `code_verifier`. Sin estado en servidor.
- Sin cookies: CORS con el origen exacto del SPA y la cabecera `Authorization`; ni `credentials` ni comodines. No hay CSRF que mitigar.
- Valida request y respuesta contra OpenAPI en runtime, con límites de tipo, longitud y `additionalProperties: false`: rechaza, no "limpia". Swagger UI se sirve solo en QA, con su propia CSP, y se desactiva en PROD.
- `helmet` y `X-Content-Type-Options: nosniff` en todas las respuestas; límite de tamaño de body.
- Hacia Go: reenvía `Authorization` tal cual, sin interpretar el token, y descarta cualquier cabecera de identidad que envíe el cliente.
- Sin lógica de dominio de tareas: rutas → `modules/auth` → clientes HTTP. Todo lo demás es del carril `go`.
- Configurar `trust proxy` para la IP real detrás de Cloud Run; sin eso el límite por IP de F2 no será fiable.
- Tests: Vitest (o Jest) + Supertest, con Google OIDC y el servicio Go mockeados; nunca llamar a Google real. Tests obligatorios (RNF-05): ninguna respuesta lleva `Set-Cookie`; cabeceras `helmet` y `nosniff` presentes; entradas inválidas rechazadas por el contrato.
- No accede a Firestore: sin refresh tokens no hay sesiones que guardar.

<!-- /bmad:context -->

## Servicio a servicio (ADR 0002)

- `GO_SERVICE_AUTH=none|cloudrun-iam` (`none` por defecto; `qa` y `prod` no arrancan con `none`). Con `cloudrun-iam`, `clients/tasks-client.ts` añade `X-Serverless-Authorization: Bearer <ID token>` (audiencia = URL base de Go, o `GO_SERVICE_AUDIENCE`) y deja `Authorization` con el JWT del usuario intacto. La caché del token está en `clients/service-auth.ts`; el único código que habla con GCP es `clients/google-id-token.ts`.
- El ID token nunca va a logs, errores ni respuestas, y si no se puede obtener no se llama a Go sin identidad de servicio: 502 `upstream_unavailable`. Las pruebas usan un proveedor falso (`test/helpers/fake-id-token.ts`); `testEnv` pone `cloudrun-iam` solo cuando la prueba pide `APP_ENV` `qa` o `prod`.

