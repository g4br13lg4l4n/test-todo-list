# Specs de UI (Spec-Driven Development)

Una spec por funcionalidad: `docs/specs/web/<feature>.md`. Es la fuente de verdad del comportamiento; las pruebas y el código se derivan de ella. Las escribe el agente `ui` a partir de `docs/analisis-requerimientos.md`; solo el usuario la pasa a `approved`.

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
