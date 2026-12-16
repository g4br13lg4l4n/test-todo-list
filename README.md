# TO-DO List

Aplicación web de lista de tareas (SPA) organizada como **monorepo**. Los usuarios inician sesión con Google (SSO) y gestionan sus tareas personales: crear, editar, eliminar y marcar como completadas.

> Estado: **análisis de requerimientos completado, sin código todavía.** El detalle completo está en [docs/analisis-requerimientos.md](docs/analisis-requerimientos.md) y la fuente original en [requeriments.md](docs/requeriments.md).

## Funcionalidad

- Login con botón **Google SSO**.
- Header con el nombre del usuario autenticado y cierre de sesión.
- Listado de tareas del usuario.
- Crear, editar y eliminar tareas.
- Marcar una tarea como completada haciendo click sobre el elemento.

## Stack

| Capa | Tecnología |
|---|---|
| Frontend | React (última versión), Vite 8, TanStack (Query + Router), Tailwind CSS, Font Awesome |
| API Gateway | Node.js + Express |
| Servicios | Go |
| Base de datos | GCP Firestore |
| Documentación de API | OpenAPI |

## Arquitectura

```
Navegador (SPA React/Vite)
   │  HTTPS + JWT (Authorization: Bearer)
   ▼
API Gateway — Node/Express   (OIDC Google, emisión JWT + JWKS, validación OpenAPI)
   │  REST (OpenAPI)
   ▼
Servicio Tasks — Go          (domain → application → ports → adapters)
   ▼
GCP Firestore
```

- **Backend:** DDD + Clean Architecture; Firestore como *driven adapter*.
- **Frontend:** Clean code + TDD. Los componentes simples reutilizables viven en `libs` y se importan desde un único punto.
- **API:** contract-first con OpenAPI (documentación y pruebas de contrato).

### Estructura de monorepo propuesta

```
apps/web/         React + Vite
apps/gateway/     Express (API Gateway)
services/tasks/   Servicio Go
contracts/        Especificaciones OpenAPI
docs/             Análisis y decisiones
```

## Seguridad

- SSO con Google; JWT de acceso corto (≈15 min) guardado solo en memoria, sin cookies ni refresh token ([ADR 0001](docs/adr/0001-jwt-en-memoria.md)).
- Defensa anti-XSS: CSP estricta (`script-src 'self'`, `connect-src` solo al gateway), datos de usuario como texto y validación contra OpenAPI; validación obligatoria en QA.
- **Fase 2:** límite de intentos de login por IP y pipeline de escaneo de vulnerabilidades en dependencias.

## Ambientes

| Ambiente | Fase |
|---|---|
| QA | 1 |
| PROD | 2 |

## Flujo de trabajo en Git

- No se permiten cambios directos: todo cambio a `QA` entra por Pull Request.
- La rama `QA` está protegida y no se puede eliminar.
- Los pipelines verifican el código y su compilación (lint, test, build) y son requeridos para el merge.

## Fases

- **Fase 1:** monorepo, login SSO, CRUD de tareas, API documentada, pipelines y ambiente QA.
- **Fase 2:** rate limit de login por IP, pipeline de vulnerabilidades en dependencias y ambiente PROD.

## Documentación

- [Análisis de requerimientos](docs/analisis-requerimientos.md)
- [Requerimientos originales](docs/requeriments.md)
- [Lineamientos para agentes de IA](AGENTS.md) (carriles `go`, `gateway`, `ui`; coordinación en [docs/handoffs](docs/handoffs/README.md); specs de UI en [docs/specs/web](docs/specs/web/README.md))
