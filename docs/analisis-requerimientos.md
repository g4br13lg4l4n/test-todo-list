# Análisis de requerimientos — TO-DO List (monorepo)

Fuente: `requeriments.md`. Estado del repo al momento del análisis: greenfield (sin código).

---

## 1. Alcance

### Fase 1 (ambiente QA)
- SPA con login SSO Google, header con el nombre del usuario, listado de tareas y CRUD de tareas (completar con click sobre el elemento).
- Monorepo con frontend, gateway y servicios Go.
- Sesión con SSO + JWT de acceso en memoria, sin cookies ni refresh token (ADR 0001).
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
| RF-08 | Cierre de sesión | Descarta el JWT en memoria y evita el re-login silencioso hasta una acción explícita. Sin estado en servidor: el JWT ya emitido sigue válido hasta expirar (≤15 min). |
| RF-09 (F2) | Límite de intentos de login por IP | Superado el umbral → HTTP 429 con `Retry-After`; se libera tras la ventana. |

## 3. Requerimientos no funcionales

| ID | Categoría | Requerimiento |
|---|---|---|
| RNF-01 | Stack | React (última estable), Vite 8, TanStack (Query + Router; Form/Table opcional), Tailwind, Font Awesome. Node + Express (gateway), Go (servicios), Firestore. |
| RNF-02 | Arquitectura backend | DDD + Clean Architecture; Firestore como *driven adapter* (puerto de salida en el dominio, implementación en infraestructura). |
| RNF-03 | Arquitectura frontend | Clean code + **TDD**. Componentes simples reutilizables en `libs`, importables desde un único punto (barrel `index.ts` + alias). |
| RNF-04 | API | OpenAPI como fuente de verdad: documentación, validación y tests de contrato. Todos los endpoints comentados/documentados. |
| RNF-05 | Seguridad | SSO con Google + JWT de acceso en memoria, sin cookies ni refresh token (ADR 0001, que sustituye el requisito original de cookies `httpOnly`). Anti-XSS: CSP estricta, salida como texto, validación OpenAPI. **Validar en QA**: cabeceras CSP y `nosniff`, ausencia de `Set-Cookie` y de tokens en el almacenamiento del navegador. |
| RNF-06 | Ambientes | QA en Fase 1; PROD en Fase 2. |
| RNF-07 | Git | Sin push directo a QA; todo cambio vía PR. QA no se puede eliminar. Pipeline obligatorio (verificación + compilación) como check requerido. |
| RNF-08 (F2) | Seguridad de dependencias | Pipeline que falle ante vulnerabilidades reportadas en npm y Go. |

---

## 4. Arquitectura propuesta

```
 Navegador (SPA React/Vite)
      │  HTTPS + Authorization: Bearer (JWT)
      ▼
 API Gateway — Node/Express
   · OIDC Google (code flow)  · emisión JWT + JWKS
   · rate limit (F2)          · validación OpenAPI · proxy
      │  HTTP/REST (OpenAPI) + JWT reenviado
      ▼
 Servicio Tasks — Go (Clean/DDD)
   domain → application (use cases) → ports
   adapters: http (in) · firestore (out)
      ▼
 GCP Firestore
```

**Decisiones recomendadas**
1. **Autenticación en el gateway, JWT sin cookies** (ADR 0001): el gateway ejecuta el flujo OIDC con Google y emite un JWT de acceso corto (≈15 min, ES256) con `kid`; publica la clave pública en JWKS. No hay refresh token ni sesión en servidor: el SPA guarda el JWT solo en memoria y, al recargar, intenta un re-login silencioso con Google (`prompt=none`).
2. **SPA y gateway pueden estar en orígenes distintos**: sin cookies no depende de `SameSite`; el gateway permite CORS solo para el origen exacto del SPA y la cabecera `Authorization`.
3. **Defensa anti-XSS en lugar de `httpOnly`**: CSP estricta (`script-src 'self'` más orígenes propios; `connect-src` solo el gateway), datos de usuario siempre como texto, validación de entradas contra OpenAPI y dependencias auditadas. No hay CSRF porque ninguna credencial se envía automáticamente.
4. **Gateway ↔ Go**: REST/JSON descrito con OpenAPI. El gateway reenvía el JWT sin interpretarlo; Go lo verifica con la clave pública (JWKS) y toma el `userId` de `sub`. Go solo es invocable por el gateway (IAM de Cloud Run).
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

### Contrato API (borrador)
| Método | Ruta | Descripción |
|---|---|---|
| GET | `/auth/google` · `/auth/google/callback` | Inicio / retorno del SSO |
| POST | `/auth/token` | Canje del código PKCE por el JWT de acceso |
| GET | `/.well-known/jwks.json` | Clave pública para que Go verifique el JWT |
| GET | `/me` | Usuario actual (para el header) |
| GET/POST | `/tasks` | Listar / crear |
| PATCH/DELETE | `/tasks/{id}` | Editar o alternar `completed` / eliminar |

---

## 5. Estrategia de pruebas (TDD)
- **Frontend**: Vitest + Testing Library + MSW; ciclo rojo-verde-refactor por componente/hook; `libs` con cobertura alta. Actualizaciones optimistas con TanStack Query (con rollback en error).
- **Gateway**: Vitest/Jest + Supertest; mocks del servicio Go y de Google OIDC.
- **Go**: `testing` + testify; use cases con repositorio *fake* (puerto), adaptador Firestore contra el **Firestore Emulator**.
- **Contrato**: validación de respuestas contra OpenAPI en CI.
- **Seguridad (QA)**: pruebas automatizadas de que ninguna respuesta lleva `Set-Cookie`, de que las cabeceras CSP y `nosniff` están presentes, de que el JWT no se persiste en el navegador y de que un payload XSS en una tarea se renderiza como texto.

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
| 1 | Campos de la tarea | **Decidido (2026-12-16).** `id` (lo asigna el sistema), `title` obligatorio, `description` opcional, fecha de creación `dd-mmm-yy` y hora de creación `hh:mm`. El formato es de presentación: la API conserva `createdAt` en ISO 8601 UTC y la UI lo formatea | Modelo, formulario y OpenAPI |
| 2 | "TanStack" | **Aceptado (2026-12-16).** Query + Router (+ Form opcional) | Dependencias del web |
| 3 | Dónde vive `libs` | `apps/web/src/libs` con alias `@libs` | Si se quiere compartir con otras apps → `packages/ui` |
| 4 | Nº de servicios Go | Uno (`tasks`); el gateway lleva la auth | Si auth va a Go → segundo servicio `auth/users` |
| 5 | Firebase Auth vs OIDC propio | OIDC propio en gateway (control de la emisión del JWT) | Firebase Auth simplifica SSO pero complica la emisión y verificación propias del JWT |
| 6 | Hosting | **Aceptado (2026-12-16).** Cloud Run + Firebase Hosting | Configuración de despliegue y cabeceras CSP |
| 7 | CI/CD | **Aceptado (2026-12-16).** GitHub Actions | Sintaxis de pipelines |
| 8 | Despliegue automático a QA | **Decidido (2026-12-16).** Deploy automático al hacer merge a `QA` | Pipeline de despliegue (E6) |
| 9 | "Validar httpOnly para QA" | Sustituido por ADR 0001: sin cookies; validar CSP, ausencia de `Set-Cookie` y de tokens en almacenamiento | — |
| 10 | Umbral de intentos (F2) | 5 intentos / 15 min / IP | Configurable por variable de entorno |
| 11 | Eliminación | **Decidido (2026-12-16).** Borrado físico con confirmación; no es un sistema "real", el *soft delete* queda para sistemas de otro tipo | — |
| 12 | Sesión en local (dev) | Sin cookies: CORS con el origen del SPA local | — |

## 8. Riesgos
- **Sobre-ingeniería**: microservicios + DDD + gateway para un CRUD simple; mitigar con un único servicio Go y límites claros desde el inicio.
- **XSS**: sin `httpOnly`, un XSS que salte la CSP puede usar el JWT mientras la pestaña esté abierta; mitigar con CSP estricta, salida como texto, validación y auditoría de dependencias.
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
| E3 Gateway + Auth | OIDC Google, emisión de JWT (ES256) y JWKS, PKCE, CORS, proxy a Go | 1 |
| E4 Frontend base | Vite 8, Tailwind, Font Awesome, TanStack, `libs`, login, layout/header | 1 |
| E5 Frontend tareas | Listado, crear, editar, eliminar, toggle (TDD, optimista) | 1 |
| E6 Ambiente QA | Proyecto GCP QA, despliegues, secretos, cabeceras CSP en el hosting, verificación anti-XSS | 1 |
| E7 Rate limit login | Límite por IP, 429, pruebas | 2 |
| E8 Escaneo de dependencias | Pipeline audit + govulncheck + Dependabot | 2 |
| E9 Ambiente PROD | Proyecto GCP PROD, ramas/promoción, secretos, despliegue | 2 |

**Definition of Done**: PR aprobado, CI verde (lint + test + build), tests nuevos escritos primero (TDD), endpoint documentado en OpenAPI, sin vulnerabilidades altas (F2), desplegado en QA.
