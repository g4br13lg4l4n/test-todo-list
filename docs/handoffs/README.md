# Handoffs entre agentes

Canal asíncrono entre carriles. El contrato OpenAPI dice *qué* cambió; el handoff dice *quién debe hacer qué* por ello.

Cadena de dependencia: `ui` → `gateway` → `go` (cada flecha: el de la izquierda consume al de la derecha).

## Tipos y dirección

| Tipo | Quién lo escribe | Sentido | Ejemplo |
|---|---|---|---|
| `notice` | El proveedor, tras cambiar algo | Aguas abajo: `go` → `gateway` → `ui` | `go` añade el campo `description` a `/tasks` |
| `request` | El consumidor, cuando necesita algo que el contrato no ofrece | Aguas arriba: `ui` → `gateway` → `go` | `ui` necesita paginar la lista |

`ui` nunca escribe a `go`: su petición va a `gateway`, que la reenvía como una nota propia a `go` y enlaza la original en `blocked-by`.

## Archivo

`docs/handoffs/AAAAMMDD-<de>-a-<para>-<slug>.md`, con `para` ∈ `ui | gateway | go` y `de` ∈ `ui | gateway | go | infra` (`infra` es el trabajo sin carril de E6: solo emite avisos, nunca recibe). La fecha evita colisiones entre ramas paralelas.

```markdown
---
from: go
to: gateway
kind: notice            # notice | request
status: open            # open | acknowledged | done | rejected
branch: feature/e2-tasks-description   # rama del emisor mientras no esté en QA
contract: contracts/openapi/tasks.yaml # ruta(s) afectadas, opcional
blocks: false           # true si el emisor no puede cerrar su PR sin respuesta
blocked-by:             # nota upstream de la que depende esta, opcional
---

## Qué cambió / qué se pide
Hechos y motivo, en pocas líneas. Enlaza RF/RNF o la spec que lo origina.

## Qué debe hacer el destinatario
Criterios verificables (qué prueba o qué respuesta confirma que está hecho).

## Respuesta
(La rellena el destinatario: decisión, PR, o motivo del rechazo.)
```

## Ciclo

1. **Emitir.** La nota se crea `open` en el mismo PR que el cambio de contrato o código, para que viaje junto con él.
2. **Leer.** Al iniciar una tarea, el destinatario lista `docs/handoffs/` en `QA` (o en la rama indicada en `branch:`) y toma las notas `to: <su carril>` con `status: open`.
3. **Aceptar.** Pasa la nota a `acknowledged`, implementa, y la deja en `done` en su PR, citando la nota y rellenando `Respuesta`.
4. **Rechazar.** `rejected` con motivo en `Respuesta`; el emisor revisa su cambio o escala al usuario.
5. **Encadenar.** Si para cumplir una nota el destinatario depende de otro carril, abre su propia nota aguas arriba con `blocked-by` apuntando a la original.
6. **Cerrar.** Un PR con `blocks: true` no se mergea mientras su nota no esté `done` o `rejected`. Las notas cerradas se conservan como historial; solo se editan `status` y `Respuesta`.

## Cuándo NO escribir una nota

Cambios internos que no alteran contrato, claims del JWT, cabeceras, códigos de error ni modelo de datos. Si el consumidor no tiene que hacer nada distinto, basta el PR.
