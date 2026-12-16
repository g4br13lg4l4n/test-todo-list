<!-- bmad:context -->
<!-- Verified 2026-12-16 against ce4c06a6cf8121fa8a2e1ce33369ee2e35aaf9ac. Managed by bmad-project-context; edits inside this block are replaced on refresh. Keep anything you want preserved outside the markers. -->

## Carril `go` — servicio Tasks

Servicio Go que posee el dominio de tareas y es el único con acceso a Firestore. Reglas compartidas y protocolo de handoffs: `AGENTS.md` de la raíz. Épica propia: E2.

## Policy

- Edita solo `services/tasks/` y `contracts/openapi/tasks.yaml`. Nada en `apps/`.
- Eres el proveedor del contrato interno. Todo cambio en `tasks.yaml` (ruta, campo, código de error, comportamiento) se hace antes que el código y va con un handoff `notice` a `gateway` en el mismo PR.
- Atiende las notas `to: go` con `status: open` en `docs/handoffs/` antes de empezar. Si una petición del gateway contradice el dominio, respóndela `rejected` con el motivo; no la implementes a medias.
- Verifica el JWT en cada petición con la clave pública del gateway (JWKS, caché con rotación por `kid`): algoritmo fijado a ES256, rechazar `none`, validar `iss`, `aud` y `exp`; el esquema `bearerAuth` se declara en `tasks.yaml`. El `userId` sale de `sub`: cada consulta y escritura se acota a él y nunca se acepta del body, query o path.

## Conventions that differ from defaults

- Capas en `internal/`: `domain` → `application` (casos de uso) → `ports`; `adapters/http` (entrada) y `adapters/firestore` (salida). Las dependencias apuntan hacia adentro: `domain` no importa nada de afuera, y el SDK de Firestore solo aparece en `adapters/firestore`.
- Datos: `users/{uid}/tasks/{taskId}` con `title` (obligatorio), `description?`, `completed`, `completedAt?`, `createdAt`, `updatedAt`. Eliminar es borrado físico.
- Tests: casos de uso contra un repositorio *fake* del puerto (testify); el adaptador Firestore contra el Firestore Emulator, nunca contra un proyecto GCP real. TODO (E2): el comando del emulador se fija cuando exista.
- Los handlers validan contra el contrato OpenAPI; una respuesta que no cumpla `tasks.yaml` es un bug del servicio, no del consumidor.
- Al añadir la primera dependencia (genera `go.sum`), activar `cache` en el job Go de `.github/workflows/ci.yml` (el comentario del workflow lo marca para E2).

<!-- /bmad:context -->
