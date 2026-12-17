# Specs de UI (Spec-Driven Development)

Una spec por funcionalidad: `docs/specs/web/<feature>.md`. Es la fuente de verdad del comportamiento; las pruebas y el código se derivan de ella. Las escribe el agente `ui` a partir de `docs/analisis-requerimientos.md`; solo el usuario la pasa a `approved`.

## Índice de specs

Solo el usuario cambia el estado a `approved`. Las specs de login y layout-header tienen todas sus decisiones cerradas por el usuario; las preguntas que siguen bloqueando la aprobación de las specs de tareas están consolidadas, numeradas y con la recomendación del agente en [`PENDIENTE-USUARIO.md`](PENDIENTE-USUARIO.md).

| Spec | Épica | Estado | Requisitos | operationId | AC |
|---|---|---|---|---|---|
| [`login.md`](login.md) | E4 | `implemented` (aprobada por el usuario el 2026-12-16; implementada en E4) | RF-01, RF-08, RNF-05, RNF-03 | startGoogleLogin, googleLoginCallback, exchangeToken, getMe | 29 |
| [`layout-header.md`](layout-header.md) | E4 | `implemented` (aprobada por el usuario el 2026-12-16; implementada en E4) | RF-02, RF-08, RNF-05, RNF-03 | getMe | 20 |
| [`tasks-list.md`](tasks-list.md) | E5 | `draft` (AC-24 a AC-39 nuevos: paginación por cursor y scroll infinito; pendiente de aprobación del usuario) | RF-03, RNF-03, RNF-05 | listTasks | 38 (22 + 16 de paginación; el AC-23 «ID visible» está en otra rama) |
| [`task-create.md`](task-create.md) | E5 | `draft` (AC-26 y AC-27 nuevos por la paginación; pendiente de aprobación del usuario) | RF-04, RF-03, RNF-03, RNF-05 | createTask | 27 |
| [`task-edit-delete.md`](task-edit-delete.md) | E5 | `draft` (AC-31 y AC-32 nuevos por la paginación; pendiente de aprobación del usuario) | RF-05, RF-06, RNF-03, RNF-05 | updateTask, deleteTask | 32 |
| [`task-toggle.md`](task-toggle.md) | E5 | `draft` (AC-23 nuevo por la paginación; pendiente de aprobación del usuario) | RF-07, RNF-03, RNF-05 | updateTask | 23 |

Las cuatro specs de tareas pasaron a `draft` por la paginación por cursor (E5, PR en borrador, handoff `20261216-gateway-a-ui-paginacion-listado.md`): solo el usuario las vuelve a `approved`.

`tasks-list.md` es la referencia común de las specs de tareas (mapa de mensajes por `code`, región de avisos, estructura del elemento).

## Flujo

1. `draft`: el agente redacta la spec y la trazabilidad a RF/RNF.
2. `approved`: el usuario la aprueba. Sin esto no se escribe código.
3. Pruebas en rojo: una o más por criterio de aceptación (`AC-xx`).
4. Implementación mínima hasta verde; refactor.
5. `implemented`: todos los `AC-xx` tienen prueba verde y la tabla de trazabilidad está completa.

Cambiar el comportamiento implica cambiar la spec en el mismo PR. Si la spec requiere algo que `contracts/openapi/gateway.yaml` no ofrece, abrir un handoff `request` a `gateway` (ver `docs/handoffs/README.md`).

## Plantilla

```markdown
---
feature: tasks-list
status: draft              # draft | approved | implemented
requirements: [RF-03]
api: [listTasks]           # operationId de contracts/openapi/gateway.yaml
---

# Listado de tareas

## Intención
Una o dos líneas: qué logra el usuario.

## Estados de UI
Inicial, cargando, vacío, error, éxito. Qué ve el usuario en cada uno.

## Criterios de aceptación
Cláusulas atómicas y comprobables, con ID estable.
- AC-01: WHEN el usuario autenticado abre el listado y no tiene tareas, THE SYSTEM SHALL mostrar el estado vacío.
- AC-02: WHEN la petición falla, THE SYSTEM SHALL mostrar el error y una acción de reintento.

## Fuera de alcance
Lo que esta spec no cubre.

## Preguntas abiertas
Lo que bloquea la aprobación.

## Trazabilidad
| AC | Prueba |
|---|---|
| AC-01 | `src/features/tasks/TaskList.test.tsx` › estado vacío |
```
