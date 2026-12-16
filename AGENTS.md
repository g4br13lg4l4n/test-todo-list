<!-- bmad:context -->
<!-- Verified 2026-12-16 against ce4c06a6cf8121fa8a2e1ce33369ee2e35aaf9ac. Managed by bmad-project-context; edits inside this block are replaced on refresh. Keep anything you want preserved outside the markers. -->

## todo-list

SPA de tareas personales (login Google SSO; crear, editar, eliminar, completar con click) en un monorepo pnpm + `go.work`: React/Vite 8, gateway Node/Express, servicio Go, Firestore. Requerimientos, arquitectura y decisiones abiertas: `docs/analisis-requerimientos.md` (IDs RF-xx / RNF-xx); original en `docs/requeriments.md`. Se construye la Fase 1 (QA); lo marcado F2 (E7–E9) no se implementa todavía.

## Policy

- Nunca push directo a `QA` ni `main`: trabajo en `feature/*` y PR a `QA`. `QA` no se elimina.
- Solo se mergea con CI verde (`.github/workflows/ci.yml`: lint + test + build); no se salta ni se desactiva un check.
- TDD en todos los carriles: la prueba que falla se escribe antes que el código.
- `contracts/openapi/` es la fuente de verdad de la API. El contrato cambia antes que el código que lo consume, y todo endpoint nuevo o modificado se documenta en el mismo PR.
- Nunca versionar secretos, `.env` ni credenciales GCP; usar `.env.example`.
- Un agente edita solo su carril (ver Where things are). Si su cambio obliga a otro carril a actuar, no toca ese código: escribe un handoff (formato y estados en `docs/handoffs/README.md`).
- Al empezar una tarea, listar `docs/handoffs/` y atender las notas `status: open` dirigidas a tu carril. Antes de cerrar un PR que cambie contrato, claims del JWT, cabeceras, códigos de error o modelo de datos, incluir la nota para el carril afectado en ese mismo PR.
- Un agente deja el ticket en `built`; solo el usuario decide que está `done`.

## Where things are

Carriles, un agente por carril. Dependen en cadena: `ui` consume a `gateway`, `gateway` consume a `go`.

- `go`: `services/tasks/` y el contrato interno `contracts/openapi/tasks.yaml` (lo consume el gateway). Guía: `services/tasks/AGENTS.md`
- `gateway`: `apps/gateway/` y el contrato público `contracts/openapi/gateway.yaml` (lo consume web). Guía: `apps/gateway/AGENTS.md`
- `ui`: `apps/web/` y las specs SDD en `docs/specs/web/`. Guía: `apps/web/AGENTS.md`
- Sin carril (`.github/`, raíz de configuración, `docs/` salvo `handoffs/` y `specs/`): cambiar solo si la tarea lo exige, en commit aparte.

Antes de editar bajo `apps/web/`, `apps/gateway/` o `services/tasks/`, leer el `AGENTS.md` de ese directorio, aunque la sesión haya arrancado en la raíz.

Cómo se ejecuta cada carril con BMad: construir con Amelia (`bmad-agent-dev` → `bmad-build`), revisar con `bmad-code-review` antes del PR, specs y contrato de UX con Sally (`bmad-agent-ux-designer`), decisiones de arquitectura abiertas con Winston (`bmad-agent-architect`).

## Running and verifying

- Node ≥22.12 (CI usa 24), pnpm 12.8.1 (`packageManager`), Go 1.27 (`go.mod`).
- `pnpm lint|test|build` en la raíz solo recorren `apps/*`; no tocan Go. Go se verifica desde `services/tasks`: `gofmt -l .` sin salida, `go vet ./...`, `go test ./...`, `go build ./...`.
- `pnpm -r --if-present` omite en silencio los paquetes sin el script: todo paquete nuevo define `lint`, `test` y `build`, o CI pasa sin verificarlo. Hoy `apps/web` y `apps/gateway` no definen ninguno.
- El job Go de CI tiene `services/tasks` fijo: un servicio Go nuevo se añade a `go.work` y al workflow.
- BMad: `_bmad/` (config del equipo) se versiona, pero `.claude/` está en `.gitignore`, así que las skills no viajan con el repo. Tras clonar, instalarlas con `npx skills add bmad-code-org/BMAD-METHOD/skills/core-tools --skill '*' -y` y `npx skills add bmad-code-org/BMAD-METHOD/skills/method --skill '*' -y` (`skills-lock.json` registra las versiones usadas) y, si falta `_bmad/scripts`, ejecutar `bmad setup`. Sin eso, `bmad-agent-dev`, `bmad-build` y `bmad-code-review` no arrancan.

## Conventions that differ from defaults

- Commits Conventional Commits con la épica como scope (`chore(e0): …`); el PR enlaza la épica y completa `.github/pull_request_template.md`.
- Sin cookies (ADR `docs/adr/0001-jwt-en-memoria.md`): el gateway autentica con Google y emite un JWT de acceso (ES256, ≈15 min) que el SPA guarda solo en memoria y envía como `Authorization: Bearer`. No hay refresh token ni sesión en servidor; al recargar, re-login silencioso con Google. El JWT nunca viaja en una URL.
- `ui` habla solo con `gateway`, nunca con Go. Solo Go accede a Firestore. El gateway reenvía el JWT sin interpretarlo; Go lo verifica con la clave pública del gateway (JWKS) y toma el `userId` de `sub`, nunca del body, query o path.
- Contra XSS (sustituye a `httpOnly`): CSP estricta (`script-src 'self'` más solo orígenes propios, sin CDN públicos) con `connect-src` limitado al gateway; datos de usuario siempre como texto; entradas validadas contra OpenAPI. Detalle en el `AGENTS.md` de cada carril.

<!-- /bmad:context -->
