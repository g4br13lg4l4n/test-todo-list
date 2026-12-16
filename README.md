# TO-DO List

Aplicación web de lista de tareas (SPA) organizada como **monorepo**. Los usuarios inician sesión con Google (SSO) y gestionan sus tareas personales: crear, editar, eliminar y marcar como completadas.

> Estado: **Fase 1 en curso.** Contratos OpenAPI, servicio Tasks, gateway y SPA (login, header y gestión de tareas) están implementados; falta el primer despliegue a QA. El detalle completo está en [docs/analisis-requerimientos.md](docs/analisis-requerimientos.md) y la fuente original en [requeriments.md](docs/requeriments.md).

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
infra/            Imágenes, hosting (Firebase) y verificación del ambiente QA
docs/             Análisis y decisiones
```

## Ejecutar en local

Levanta cuatro piezas: el emulador de Firestore, el servicio Go, el gateway y el SPA. Todo corre en tu máquina; el único dato externo es un cliente OAuth de Google para el login.

### Requisitos

| Herramienta | Versión | Para qué |
|---|---|---|
| Node.js | ≥ 22.12 (CI usa 24) | Gateway y SPA |
| pnpm | 12.8.1 (`corepack enable` lo activa) | Monorepo de Node |
| Go | 1.27 | Servicio Tasks |
| Docker | cualquiera reciente | Emulador de Firestore (alternativa: `gcloud` con Java 21+) |
| Cuenta de Google | — | Crear el cliente OAuth y probar el login |

### 1. Instalar dependencias

```sh
corepack enable
pnpm install
```

### 2. Cliente OAuth de Google (una vez)

El login lo ejecuta el gateway (flujo *authorization code* con PKCE), así que necesitas un cliente de tipo **Aplicación web** con el redirect de tu máquina. Se crea en la consola de GCP, en cualquier proyecto propio (no requiere facturación):

1. En [Google Auth Platform](https://console.cloud.google.com/auth/overview) crea la **pantalla de consentimiento**: público *Externo*, permisos `openid`, `userinfo.email` y `userinfo.profile`, y tu correo en **Usuarios de prueba** (sin esto Google responde `access_denied`). Déjala en estado *Pruebas*.
2. En **Clientes → Crear cliente** elige *Aplicación web*. Deja vacíos los orígenes de JavaScript y en **URI de redireccionamiento autorizados** añade exactamente, sin barra final:

   ```
   http://localhost:3000/auth/google/callback
   ```
3. Guarda el **ID de cliente** y el **secreto** (puedes descargar el JSON). No los pegues en el chat, en commits ni en el repo.

### 3. Crear los archivos `.env`

Cada carril tiene un `.env.example` con nombres y valores por defecto de local. Cópialos; los `.env` están ignorados por git y **nunca se versionan**.

```sh
# bash / Git Bash
cp apps/gateway/.env.example apps/gateway/.env
cp apps/web/.env.example apps/web/.env
cp services/tasks/.env.example services/tasks/.env
```

```powershell
# PowerShell
Copy-Item apps/gateway/.env.example apps/gateway/.env
Copy-Item apps/web/.env.example apps/web/.env
Copy-Item services/tasks/.env.example services/tasks/.env
```

**`apps/gateway/.env`**: los valores por defecto sirven para local; solo completa tres variables.

| Variable | Valor en local |
|---|---|
| `APP_ENV` | `local` |
| `PORT` | `3000` |
| `JWT_ISSUER` | `http://localhost:3000` (sin barra final; es también la base del redirect de Google) |
| `JWT_AUDIENCE` | `todo-list-api-local` (debe coincidir con `APP_ENV`) |
| `SPA_ORIGIN` | `http://localhost:5173` |
| `SPA_CALLBACK_URL` | `http://localhost:5173/auth/callback` |
| `TASKS_SERVICE_URL` | `http://localhost:8080` |
| `GO_SERVICE_AUTH` | `none` (en `qa` y `prod` el gateway se niega a arrancar con `none`) |
| `GOOGLE_CLIENT_ID` | **el ID de cliente del paso 2** |
| `GOOGLE_CLIENT_SECRET` | **el secreto del paso 2** |
| `JWT_SIGNING_KEY` | **una clave ES256 propia** (ver más abajo) |

Genera la clave de firma (PKCS#8 PEM en una sola línea, con `\n` literales) y pégala como valor de `JWT_SIGNING_KEY`. Es una clave solo para tu máquina:

```sh
# bash / Git Bash
node - <<'EOF'
const {generateKeyPairSync}=require('crypto');
console.log(generateKeyPairSync('ec',{namedCurve:'prime256v1'}).privateKey.export({type:'pkcs8',format:'pem'}).trim().split('\n').join('\\n'))
EOF
```

```powershell
# PowerShell
@'
const {generateKeyPairSync}=require('crypto');
console.log(generateKeyPairSync('ec',{namedCurve:'prime256v1'}).privateKey.export({type:'pkcs8',format:'pem'}).trim().split('\n').join('\\n'))
'@ | node -
```

**`services/tasks/.env`**: valores por defecto, más una línea. Descomenta y deja así el emulador:

```dotenv
FIRESTORE_PROJECT_ID=demo-todo-list
FIRESTORE_EMULATOR_HOST=127.0.0.1:8686
```

`JWT_ISSUER` y `JWT_AUDIENCE` deben ser **idénticos** a los del gateway, o Go responderá `401`.

**`apps/web/.env`**: solo `VITE_GATEWAY_URL=http://localhost:3000` (origen del gateway, sin ruta ni barra final).

### 4. Arrancar

Cada comando en su propia terminal, en este orden:

```sh
# 1. Emulador de Firestore (puerto 8686)
docker run -d --name todo-firestore-emulator -p 127.0.0.1:8686:8686 \
  google/cloud-sdk:emulators \
  gcloud emulators firestore start --host-port=0.0.0.0:8686
```

```sh
# 2. Servicio Tasks (Go lee variables de entorno, no el archivo .env: hay que cargarlas)
cd services/tasks
set -a; source .env; set +a          # bash
go run ./cmd/tasks
```

```powershell
# 2. Servicio Tasks en PowerShell
cd services/tasks
Get-Content .env | Where-Object { $_ -match '^\s*[^#\s]' } | ForEach-Object { $k,$v = $_ -split '=',2; Set-Item "env:$($k.Trim())" $v.Trim() }
go run ./cmd/tasks
```

```sh
# 3. Gateway (carga apps/gateway/.env solo)
pnpm --filter @todo/gateway dev

# 4. SPA (carga apps/web/.env solo)
pnpm --filter @todo/web dev
```

| Qué | URL |
|---|---|
| SPA | http://localhost:5173 |
| Gateway y documentación Swagger UI | http://localhost:3000 · http://localhost:3000/docs |
| Servicio Tasks | http://localhost:8080 (solo lo llama el gateway; sin JWT responde `401`) |

Abre el SPA, pulsa **Iniciar sesión con Google** y entra con la cuenta que añadiste como usuario de prueba. Para detener el emulador: `docker rm -f todo-firestore-emulator`.

### 5. Verificar

```sh
pnpm lint && pnpm test && pnpm build     # Node: contratos, gateway, web e infra
```

```sh
cd services/tasks                         # Go
gofmt -l .                                # sin salida
go vet ./... && go test ./... && go build ./...
```

Las pruebas Go del adaptador Firestore solo corren con el emulador activo (`FIRESTORE_EMULATOR_HOST=127.0.0.1:8686 go test ./...`); sin él se omiten con aviso. Más detalle en [services/tasks/README.md](services/tasks/README.md).

### Problemas frecuentes

| Síntoma | Causa y solución |
|---|---|
| El gateway no arranca con `Configuración inválida` | Faltan o son inválidas las variables que lista el mensaje (nunca muestra valores). Revisa `apps/gateway/.env` contra su `.env.example`. |
| Google muestra `redirect_uri_mismatch` | El redirect del cliente no es exactamente `http://localhost:3000/auth/google/callback` (esquema, puerto, sin barra final). |
| Google muestra `access_denied` | Tu correo no está en **Usuarios de prueba** de la pantalla de consentimiento. |
| El login vuelve a la pantalla de inicio sin error | Revisa que `SPA_ORIGIN` y `SPA_CALLBACK_URL` usen el puerto real del SPA (`5173`). |
| Las tareas responden `401` o `502` | Go no está arrancado, o su `JWT_ISSUER`/`JWT_AUDIENCE` difieren de los del gateway. |
| Go no encuentra Firestore | El emulador no está corriendo o falta `FIRESTORE_EMULATOR_HOST=127.0.0.1:8686` en `services/tasks/.env`. |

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
- [Infraestructura y despliegue a QA](infra/README.md)
- [Lineamientos para agentes de IA](AGENTS.md) (carriles `go`, `gateway`, `ui`; coordinación en [docs/handoffs](docs/handoffs/README.md); specs de UI en [docs/specs/web](docs/specs/web/README.md))
