# Análisis de requerimientos — TO-DO List (monorepo)

Fuente: `requeriments.md`. Estado del repo al momento del análisis: greenfield (sin código).

---

## 1. Alcance

### Fase 1 (ambiente QA)
- SPA con login SSO Google, header con el nombre del usuario, listado de tareas y CRUD de tareas (completar con click sobre el elemento).
- Monorepo con frontend, gateway y servicios Go.
- Sesión con SSO + refresh token + cookies httpOnly.
- API documentada y probada con OpenAPI.
- Reglas de Git y pipelines de verificación (lint, test, build).

### Fase 2
- Límite de intentos de login por IP.
- Pipeline de escaneo de vulnerabilidades en dependencias.
- Configuración del ambiente PROD.

### Fuera de alcance (no mencionado, se asume excluido)
Subtareas, etiquetas, fechas de vencimiento, compartir listas, notificaciones, modo offline/PWA, i18n, roles/admin.

---

## 2. Requerimientos funcionales

| ID | Requerimiento | Criterio de aceptación |
|---|---|---|
| RF-01 | Login con Google (SSO) | Un usuario sin sesión ve solo la pantalla de login con el botón "Iniciar sesión con Google". Tras autenticarse llega al listado. |
| RF-02 | Header con usuario | Muestra el nombre del usuario logueado y la opción de cerrar sesión. |
| RF-03 | Listar tareas | Muestra solo las tareas del usuario autenticado; estado vacío, de carga y de error. |
| RF-04 | Crear tarea | Formulario con validación (título obligatorio); la tarea aparece en la lista sin recargar. |
| RF-05 | Editar tarea | Modifica título (y descripción si aplica); persiste y se refleja en la lista. |
| RF-06 | Eliminar tarea | Con confirmación; desaparece de la lista y de Firestore. |
| RF-07 | Completar/descompletar | Click sobre el elemento alterna el estado; indicador visual (tachado/ícono). Los botones editar/eliminar no disparan el toggle (`stopPropagation`). |
| RF-08 | Cierre de sesión | Invalida refresh token en servidor y limpia cookies. |
| RF-09 (F2) | Límite de intentos de login por IP | Superado el umbral → HTTP 429 con `Retry-After`; se libera tras la ventana. |

## 3. Requerimientos no funcionales

| ID | Categoría | Requerimiento |
|---|---|---|
| RNF-01 | Stack | React (última estable), Vite 8, TanStack (Query + Router; Form/Table opcional), Tailwind, Font Awesome. Node + Express (gateway), Go (servicios), Firestore. |
| RNF-02 | Arquitectura backend | DDD + Clean Architecture; Firestore como *driven adapter* (puerto de salida en el dominio, implementación en infraestructura). |
| RNF-03 | Arquitectura frontend | Clean code + **TDD**. Componentes simples reutilizables en `libs`, importables desde un único punto (barrel `index.ts` + alias). |
| RNF-04 | API | OpenAPI como fuente de verdad: documentación, validación y tests de contrato. Todos los endpoints comentados/documentados. |
| RNF-05 | Seguridad | SSO + refresh token + cookies; **validar en QA** que las cookies de sesión son `httpOnly` (más `Secure` y `SameSite`). |
| RNF-06 | Ambientes | QA en Fase 1; PROD en Fase 2. |
| RNF-07 | Git | Sin push directo a QA; todo cambio vía PR. QA no se puede eliminar. Pipeline obligatorio (verificación + compilación) como check requerido. |
| RNF-08 (F2) | Seguridad de dependencias | Pipeline que falle ante vulnerabilidades reportadas en npm y Go. |

---

## 4. Arquitectura propuesta

```
 Navegador (SPA React/Vite)
      │  HTTPS + cookies httpOnly (mismo sitio)
      ▼
 API Gateway — Node/Express
   · OIDC Google (code flow)  · sesión/refresh  · CSRF
   · rate limit (F2)          · validación OpenAPI · proxy
      │  HTTP/REST (OpenAPI) + identidad del usuario verificada
      ▼
 Servicio Tasks — Go (Clean/DDD)
   domain → application (use cases) → ports
   adapters: http (in) · firestore (out)
      ▼
 GCP Firestore
```

**Decisiones recomendadas**
1. **Patrón BFF para auth**: el gateway ejecuta el flujo OAuth2/OIDC con Google, emite un access token corto (≈15 min) y un refresh token con **rotación y detección de reuso** (≈7 días), ambos en cookies `httpOnly; Secure; SameSite=Lax`. El SPA nunca ve tokens (nada en localStorage).
2. **Mismo sitio para SPA y gateway** (mismo dominio o subdominios, o rewrites del hosting hacia el gateway) para que `SameSite` funcione sin CORS con credenciales cruzadas.
3. **CSRF**: `SameSite` + token/header personalizado en métodos mutantes.
4. **Gateway ↔ Go**: REST/JSON descrito con OpenAPI (más simple de probar que gRPC para este caso). Autenticación servicio-a-servicio con identidad de servicio de GCP; el gateway propaga el `userId` ya verificado.
5. **Solo el servicio Go accede a Firestore** (Admin SDK); reglas de Firestore en deny-all para clientes.
6. **Hosting GCP sugerido** (no especificado en requerimientos): Cloud Run para gateway y servicio Go; Firebase Hosting o Cloud Storage+CDN para el SPA; un **proyecto GCP por ambiente** (qa / prod).
7. **Contract-first**: spec OpenAPI → Swagger UI en el gateway, validación de request/response en runtime, cliente TypeScript generado (`openapi-typescript`) y tests de contrato en CI.

### Estructura de monorepo sugerida
```
/
├─ apps/
│  ├─ web/            React + Vite 8 (src/features, src/libs, src/app)
│  └─ gateway/        Express (routes, middleware, modules/auth, clients)
├─ services/
│  └─ tasks/          Go: internal/{domain,application,ports,adapters/{http,firestore}}
├─ contracts/         openapi/*.yaml (fuente de verdad)
├─ docs/              análisis, ADRs
├─ .github/workflows/ ci-web, ci-gateway, ci-tasks, (F2) security-audit
└─ package.json (pnpm workspaces) + go.work
```
`libs`: `apps/web/src/libs/` con barrel `index.ts` y alias `@libs` (Button, Input, Checkbox, Modal, Spinner, IconButton…). Solo componentes simples y sin lógica de negocio.

### Modelo de datos (Firestore)
- `users/{uid}`: `email`, `displayName`, `photoURL`, `createdAt`.
- `users/{uid}/tasks/{taskId}`: `title`, `description?`, `completed`, `completedAt?`, `createdAt`, `updatedAt`. (Subcolección por usuario → aislamiento natural y consultas sin índice compuesto.)
- `sessions/{sessionId}`: hash del refresh token, `userId`, `expiresAt`, `revokedAt?`, familia de rotación.

### Contrato API (borrador)
| Método | Ruta | Descripción |
|---|---|---|
| GET | `/auth/google` · `/auth/google/callback` | Inicio / retorno del SSO |
| POST | `/auth/refresh` · `/auth/logout` | Rotación / cierre de sesión |
| GET | `/me` | Usuario actual (para el header) |
| GET/POST | `/tasks` | Listar / crear |
| PATCH/DELETE | `/tasks/{id}` | Editar o alternar `completed` / eliminar |

---

## 5. Estrategia de pruebas (TDD)
- **Frontend**: Vitest + Testing Library + MSW; ciclo rojo-verde-refactor por componente/hook; `libs` con cobertura alta. Actualizaciones optimistas con TanStack Query (con rollback en error).
- **Gateway**: Vitest/Jest + Supertest; mocks del servicio Go y de Google OIDC.
- **Go**: `testing` + testify; use cases con repositorio *fake* (puerto), adaptador Firestore contra el **Firestore Emulator**.
- **Contrato**: validación de respuestas contra OpenAPI en CI.
- **Seguridad (QA)**: prueba automatizada que verifica `Set-Cookie` con `HttpOnly; Secure; SameSite` en login y refresh.

## 6. Git y CI/CD
- Ramas: `QA` protegida (PR obligatorio, check de CI requerido, sin force-push, **sin borrado**); ramas de trabajo `feature/*` → PR a `QA`. En Fase 2, rama `main` (o `prod`) protegida igual, con promoción QA → PROD por PR.
- Pipeline por PR: instalar → lint → test → build (web, gateway, tasks) con caché y ejecución por paths afectados.
- **Fase 2**: `npm audit`/`osv-scanner` + `govulncheck` + Dependabot; falla ante severidad ≥ high; ejecución en PR y programada semanal.
- Plataforma CI asumida: **GitHub Actions**.
- Nota: la rama local actual es `master` y no hay commits; la rama principal indicada es `main`. Hay que crear commit inicial y la rama `QA`, y configurar las reglas de protección (requiere permisos de admin en el remoto).

---

## 7. Supuestos, ambigüedades y decisiones pendientes

| # | Tema | Supuesto por defecto | Impacto si cambia |
|---|---|---|---|
| 1 | Campos de la tarea | `title` obligatorio + `description` opcional | Modelo, formulario y OpenAPI |
| 2 | "TanStack" | Query + Router (+ Form opcional) | Dependencias del web |
| 3 | Dónde vive `libs` | `apps/web/src/libs` con alias `@libs` | Si se quiere compartir con otras apps → `packages/ui` |
| 4 | Nº de servicios Go | Uno (`tasks`); el gateway lleva la auth | Si auth va a Go → segundo servicio `auth/users` |
| 5 | Firebase Auth vs OIDC propio | OIDC propio en gateway (control de cookies/refresh) | Firebase Auth simplifica SSO pero complica cookies/refresh propios |
| 6 | Hosting | Cloud Run + Firebase Hosting | Configuración de despliegue y cookies |
| 7 | CI/CD | GitHub Actions | Sintaxis de pipelines |
| 8 | Despliegue automático a QA | Deploy al hacer merge a `QA` | No especificado: confirmar |
| 9 | "Validar httpOnly para QA" | Test automatizado + checklist manual en QA | — |
| 10 | Umbral de intentos (F2) | 5 intentos / 15 min / IP | Configurable por variable de entorno |
| 11 | Eliminación | Borrado físico con confirmación | Si se quiere papelera → *soft delete* |
| 12 | Sesión en local (dev) | `Secure` desactivado solo en `localhost` | — |

## 8. Riesgos
- **Sobre-ingeniería**: microservicios + DDD + gateway para un CRUD simple; mitigar con un único servicio Go y límites claros desde el inicio.
- **Cookies/CORS** si SPA y gateway quedan en sitios distintos → resolver en el diseño de dominios.
- **IP real tras proxies** (Cloud Run/LB): configurar `trust proxy` y estrategia de rate-limit compartida (Firestore/Redis) si hay varias instancias, o el límite por IP no será fiable.
- **Vite 8**: validar compatibilidad de plugins (Tailwind, Vitest) y versión mínima de Node.
- **Protección de ramas** depende de permisos y plan del remoto (GitHub).

---

## 9. Plan de entrega (backlog por épicas)

| Épica | Contenido | Fase |
|---|---|---|
| E0 Fundaciones | Monorepo, commit inicial, rama QA, protección, plantilla PR, CI base (lint/test/build) | 1 |
| E1 Contrato | OpenAPI de auth, `/me`, `/tasks`; Swagger UI; generación de cliente | 1 |
| E2 Servicio Tasks (Go) | Dominio, casos de uso, adaptador Firestore, tests con emulador | 1 |
| E3 Gateway + Auth | OIDC Google, sesiones, refresh con rotación, cookies, CSRF, proxy a Go | 1 |
| E4 Frontend base | Vite 8, Tailwind, Font Awesome, TanStack, `libs`, login, layout/header | 1 |
| E5 Frontend tareas | Listado, crear, editar, eliminar, toggle (TDD, optimista) | 1 |
| E6 Ambiente QA | Proyecto GCP QA, despliegues, secretos, verificación httpOnly | 1 |
| E7 Rate limit login | Límite por IP, 429, pruebas | 2 |
| E8 Escaneo de dependencias | Pipeline audit + govulncheck + Dependabot | 2 |
| E9 Ambiente PROD | Proyecto GCP PROD, ramas/promoción, secretos, despliegue | 2 |

**Definition of Done**: PR aprobado, CI verde (lint + test + build), tests nuevos escritos primero (TDD), endpoint documentado en OpenAPI, sin vulnerabilidades altas (F2), desplegado en QA.
