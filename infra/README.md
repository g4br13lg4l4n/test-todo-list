# Infraestructura (E6, ambiente QA)

Runbook de la parte **local** de E6: imágenes de contenedor, hosting del SPA, esqueleto de despliegue y
verificación de seguridad. Nada de esto se ha ejecutado contra GCP, Firebase ni GitHub: no existe aún el
proyecto de GCP. Todo lo que lo necesita queda como variable o placeholder documentado.

Decisiones de partida (`docs/analisis-requerimientos.md`, supuestos 6 y 8, RNF-05/RNF-06): Cloud Run para
gateway y Go, Firebase Hosting para el SPA, un proyecto de GCP por ambiente, despliegue automático al hacer
merge a `QA`. Sin cookies (ADR `docs/adr/0001-jwt-en-memoria.md`).

## Qué hay

```
infra/
  docker/
    tasks.Dockerfile            Go 1.27 -> binario estático sobre scratch, usuario 65532
    gateway.Dockerfile          Node 24 + pnpm 12.8.1 fijado, solo deps de producción, usuario 10001
    *.Dockerfile.dockerignore   contexto mínimo por imagen (BuildKit lo usa por nombre)
  firebase/
    firebase.json               cabeceras de seguridad, CSP Report-Only, reescritura SPA, caché;
                                clave firestore: reglas e índices de scripts-db/ (ver scripts-db/README.md)
    .firebaserc                 PLACEHOLDER del proyecto (sin ID real)
  scripts/
    verify-images.mjs           construye y arranca las imágenes y comprueba usuario, PORT, JWKS y 401
    render-firebase-config.mjs  firebase.json de un ambiente (origen del gateway; --enforce)
    verify-qa-security.mjs      RNF-05 contra un ambiente desplegado
    lib/                        utilidades compartidas (docker, política de cabeceras)
  tests/                        node:test; se ejecutan con `pnpm test:infra` (y por tanto `pnpm test`)
.github/workflows/deploy-qa.yml esqueleto de despliegue a QA (inerte sin variables)
```

Contexto de build de ambas imágenes: **la raíz del repo**.

## Probar en local

```sh
pnpm test:infra                       # política de hosting, workflow, verify-qa-security; imágenes si hay Docker
INFRA_DOCKER_TESTS=1 pnpm test:infra  # fuerza las pruebas de imágenes también en CI
node infra/scripts/verify-images.mjs  # construye, arranca, comprueba y muestra tamaños
```

Las pruebas de imágenes (`infra/tests/images.test.mjs`) construyen cada imagen, la arrancan con variables
ficticias (clave de firma generada al vuelo, `FIRESTORE_EMULATOR_HOST` falso) y comprueban: usuario numérico
distinto de root, proceso sin UID 0, respuesta en `PORT=8123`, JWKS del gateway sin parámetro `d` y `401` con
`WWW-Authenticate: Bearer` en Go. **Se saltan con aviso** si Docker no está disponible o si se detecta `CI`
(construir ambas imágenes añade minutos al check requerido "Node (lint, test, build)"); `INFRA_DOCKER_TESTS=1`
las fuerza y `=0` las desactiva. Los jobs de `deploy-qa.yml` construyen las mismas imágenes en cada despliegue.

Ejecutar una imagen a mano (valores ficticios; en QA salen de Cloud Run y Secret Manager):

```sh
docker build -f infra/docker/tasks.Dockerfile -t tasks:local .
docker run --rm -p 8080:8080 -e PORT=8080 \
  -e JWT_ISSUER=http://localhost:3000 -e JWT_AUDIENCE=todo-list-api-local \
  -e FIRESTORE_PROJECT_ID=demo-todo-list -e FIRESTORE_EMULATOR_HOST=host.docker.internal:8686 tasks:local

docker build -f infra/docker/gateway.Dockerfile -t gateway:local .
# El gateway exige todas las variables de apps/gateway/.env.example (clave de firma incluida).
docker run --rm -p 3000:3000 --env-file apps/gateway/.env gateway:local
```

Renderizar la config de hosting de un ambiente (no toca Firebase):

```sh
node infra/scripts/render-firebase-config.mjs --gateway-url https://<gateway> --project <id-firebase> --out .deploy/hosting
# --enforce => Content-Security-Policy en lugar de Content-Security-Policy-Report-Only
```

Verificar un ambiente (solo GET/OPTIONS, sin credenciales):

```sh
GATEWAY_URL=https://<gateway> SPA_URL=https://<spa> node infra/scripts/verify-qa-security.mjs
```

Comprueba, por orden: ninguna respuesta con `Set-Cookie` (SPA y gateway); `nosniff` y CSP presentes en el
SPA, sin `'unsafe-inline'`/`'unsafe-eval'`, con `connect-src` igual al origen del gateway; `index.html` con
`no-cache`; cabeceras de `helmet` en el gateway y sin `X-Powered-By`; JWKS sin el parámetro `d`; `401` con
`WWW-Authenticate: Bearer` sin token; CORS solo para el origen del SPA, sin `*` y sin
`Access-Control-Allow-Credentials`. Devuelve 1 si algo falla.

**TODO (no implementado):** comprobar que un payload XSS (`<img src=x onerror=alert(1)>`) en título y
descripción de una tarea se muestra como texto. Requiere la UI de tareas (E5) desplegada y un navegador
automatizado con un JWT de QA.

## Cabeceras del SPA y paso a enforce

`infra/firebase/firebase.json` fija `Content-Security-Policy-Report-Only` con `script-src 'self'`,
`connect-src` solo el gateway, `object-src 'none'`, `base-uri 'none'`, `frame-ancestors 'none'`,
`form-action 'self'`, sin inline ni CDN, más `X-Content-Type-Options: nosniff`, `Referrer-Policy`,
`Permissions-Policy`, HSTS y `X-Frame-Options: DENY` (porque `frame-ancestors` se ignora en Report-Only).
El archivo versionado lleva el marcador `__GATEWAY_ORIGIN__`; el despliegue lo sustituye con
`render-firebase-config.mjs`. `infra/tests/firebase-hosting.test.mjs` falla si falta una cabecera o si
`script-src` admite algo distinto de `'self'`.

Pasar a enforce, cuando QA lleve tiempo sin violaciones (consola del navegador y los informes de la
CSP: `report-uri`/`report-to` no están configurados porque no hay colector; la consola basta en QA):

1. Fijar la variable del repositorio `CSP_ENFORCE=true` y volver a desplegar (el workflow pasa `--enforce`).
2. Ejecutar `verify-qa-security.mjs`: acepta ambas cabeceras.
3. Para que sea permanente y no dependa de la variable, renombrar la clave en `firebase.json` a
   `Content-Security-Policy` (el test acepta una u otra, nunca ambas).

Caché: `**` lleva `Cache-Control: no-cache` (index.html y rutas del SPA, que Firebase reescribe a index.html
pero cuyas cabeceras se evalúan contra la URL original) y `/assets/**` (con hash de Vite) lleva
`public, max-age=31536000, immutable`, declarada **después**. Supuesto sin verificar contra Firebase real:
que la regla posterior prevalezca para la misma clave (la documentación solo dice que se aplican en orden).
Tras el primer despliegue, `curl -I <spa>/assets/<archivo>` debe mostrar `immutable`; si no, sustituir la regla
general por una que excluya `/assets/**`.

Dependen del SPA (ver nota `docs/handoffs/20261216-infra-a-ui-csp-estilos-y-gateway-url.md`):
`style-src 'self'` exige que Font Awesome no inyecte `<style>` en línea, y `VITE_GATEWAY_URL` debe ser
exactamente el origen del gateway.

## Variables por ambiente (QA)

### Variables del repositorio de GitHub (Settings > Secrets and variables > Actions > Variables)

Sin las requeridas, `deploy-qa.yml` termina en verde omitiendo todos los jobs y avisa de cuáles faltan.
No hay ningún secreto en GitHub: la autenticación es Workload Identity Federation.

| Variable | Requerida | Ejemplo / uso |
|---|---|---|
| `GCP_PROJECT_ID` | si | id del proyecto de QA |
| `GCP_REGION` | si | región de Cloud Run y Artifact Registry |
| `GCP_WORKLOAD_IDENTITY_PROVIDER` | si | `projects/<NUM>/locations/global/workloadIdentityPools/<POOL>/providers/<PROVIDER>` |
| `GCP_SERVICE_ACCOUNT` | si | cuenta de despliegue, `gha-deployer@<proyecto>.iam.gserviceaccount.com` |
| `ARTIFACT_REGISTRY_REPO` | si | nombre del repositorio Docker |
| `FIREBASE_PROJECT_ID` | si | proyecto de Firebase Hosting (normalmente el mismo de GCP) |
| `GATEWAY_PUBLIC_URL` | si | URL pública del gateway, sin barra final: es `JWT_ISSUER`, `VITE_GATEWAY_URL` y el `connect-src` |
| `TASKS_SERVICE_URL` | si | URL del Cloud Run de tasks |
| `SPA_PUBLIC_URL` | si | origen del SPA, sin barra final (`SPA_ORIGIN` de CORS; callback = `<origen>/auth/callback`) |
| `GOOGLE_CLIENT_ID` | si | id del cliente OAuth (no es secreto) |
| `GATEWAY_RUNTIME_SERVICE_ACCOUNT` | **sí** (ADR 0002) | cuenta de ejecución del gateway; es el único invocador de tasks |
| `TASKS_RUNTIME_SERVICE_ACCOUNT` | no | cuenta de ejecución de tasks |
| `CSP_ENFORCE` | no | `true` para enforce |
| `FIREBASE_TOOLS_VERSION` | no | versión mayor de `firebase-tools` (por defecto `14`) |

Las URLs de Cloud Run son predecibles (`https://<servicio>-<NUMERO_DE_PROYECTO>.<region>.run.app`), así que
se pueden fijar antes del primer despliegue; si no, desplegar una vez a mano y copiarlas.

### Variables de entorno de los servicios (las inyecta el workflow en Cloud Run)

| Servicio | Variable | Valor en QA |
|---|---|---|
| ambos | `PORT` | lo fija Cloud Run (no se define) |
| gateway | `APP_ENV` | `qa` |
| ambos | `JWT_ISSUER` | `GATEWAY_PUBLIC_URL` (debe coincidir exactamente en los dos servicios) |
| ambos | `JWT_AUDIENCE` | `todo-list-api-qa` |
| gateway | `SPA_ORIGIN`, `SPA_CALLBACK_URL` | `SPA_PUBLIC_URL`, `SPA_PUBLIC_URL/auth/callback` |
| gateway | `GOOGLE_CLIENT_ID`, `TASKS_SERVICE_URL`, `TRUST_PROXY=1` | de las variables del repo |
| gateway | `JWT_SIGNING_KEY`, `GOOGLE_CLIENT_SECRET` | **Secret Manager** (`--set-secrets`) |
| tasks | `FIRESTORE_PROJECT_ID` | `GCP_PROJECT_ID` |
| tasks | `JWKS_URL` | opcional; por defecto `{JWT_ISSUER}/.well-known/jwks.json` |

`JWT_SIGNING_KEY` es la clave privada ES256 (PKCS#8 PEM). El gateway acepta saltos de línea reales o `\n`
literales. Nunca `FIRESTORE_EMULATOR_HOST` en QA.

## Qué crea el usuario en GCP

Cada paso requiere permisos del propietario del proyecto. El estado real del proyecto de QA está en la sección siguiente («QA: lo que ya está configurado»); esta lista es la receta general.

1. Proyecto de GCP de QA, con facturación, y Firebase añadido a ese proyecto.
2. APIs habilitadas: Cloud Run, Artifact Registry, Secret Manager, Firestore, Firebase Hosting, IAM, IAM
   Service Account Credentials, Security Token Service, Cloud Resource Manager.
3. Repositorio Docker en Artifact Registry.
4. Firestore en **modo nativo** (el servicio Go es el único que lo usa).
5. Secretos `JWT_SIGNING_KEY` y `GOOGLE_CLIENT_SECRET` en Secret Manager.
6. Cuentas de servicio: de despliegue (WIF), de ejecución del gateway (acceso a los dos secretos) y de
   ejecución de tasks (Firestore).
7. Workload Identity Federation (pool + proveedor OIDC de GitHub) restringida a este repositorio y a la rama `QA`.
8. Dos servicios de Cloud Run (los crea el primer despliegue) y un sitio de Firebase Hosting.
9. Cliente OAuth de Google (consola; no tiene comando `gcloud`): aplicación web, con el redirect autorizado
   `{JWT_ISSUER}/auth/google/callback` (es decir, `<GATEWAY_PUBLIC_URL>/auth/google/callback`) y la pantalla de
   consentimiento configurada.
10. Variables del repositorio de la tabla anterior.

### Comandos de referencia (NO ejecutados)

Sustituir `PROJECT_ID`, `PROJECT_NUMBER`, `REGION` y `OWNER/REPO`. Son una guía, no un script: revisar cada uno.

```sh
gcloud services enable run.googleapis.com artifactregistry.googleapis.com secretmanager.googleapis.com \
  firestore.googleapis.com firebasehosting.googleapis.com iam.googleapis.com iamcredentials.googleapis.com \
  sts.googleapis.com cloudresourcemanager.googleapis.com --project PROJECT_ID

gcloud artifacts repositories create todo-list --repository-format=docker --location=REGION --project PROJECT_ID
gcloud firestore databases create --location=REGION --type=firestore-native --project PROJECT_ID

# Secretos (el valor llega por stdin; nunca en el historial ni en el repo)
gcloud secrets create JWT_SIGNING_KEY --replication-policy=automatic --project PROJECT_ID
gcloud secrets create GOOGLE_CLIENT_SECRET --replication-policy=automatic --project PROJECT_ID
#   gcloud secrets versions add JWT_SIGNING_KEY --data-file=- --project PROJECT_ID   (pegar la clave)

# Cuentas de servicio
gcloud iam service-accounts create gha-deployer --project PROJECT_ID
gcloud iam service-accounts create gateway-runtime --project PROJECT_ID
gcloud iam service-accounts create tasks-runtime --project PROJECT_ID

# Roles mínimos orientativos
gcloud projects add-iam-policy-binding PROJECT_ID --member serviceAccount:gha-deployer@PROJECT_ID.iam.gserviceaccount.com --role roles/run.admin
gcloud projects add-iam-policy-binding PROJECT_ID --member serviceAccount:gha-deployer@PROJECT_ID.iam.gserviceaccount.com --role roles/artifactregistry.writer
gcloud projects add-iam-policy-binding PROJECT_ID --member serviceAccount:gha-deployer@PROJECT_ID.iam.gserviceaccount.com --role roles/firebasehosting.admin
gcloud iam service-accounts add-iam-policy-binding gateway-runtime@PROJECT_ID.iam.gserviceaccount.com --member serviceAccount:gha-deployer@PROJECT_ID.iam.gserviceaccount.com --role roles/iam.serviceAccountUser
gcloud iam service-accounts add-iam-policy-binding tasks-runtime@PROJECT_ID.iam.gserviceaccount.com --member serviceAccount:gha-deployer@PROJECT_ID.iam.gserviceaccount.com --role roles/iam.serviceAccountUser
gcloud secrets add-iam-policy-binding JWT_SIGNING_KEY --member serviceAccount:gateway-runtime@PROJECT_ID.iam.gserviceaccount.com --role roles/secretmanager.secretAccessor
gcloud secrets add-iam-policy-binding GOOGLE_CLIENT_SECRET --member serviceAccount:gateway-runtime@PROJECT_ID.iam.gserviceaccount.com --role roles/secretmanager.secretAccessor
gcloud projects add-iam-policy-binding PROJECT_ID --member serviceAccount:tasks-runtime@PROJECT_ID.iam.gserviceaccount.com --role roles/datastore.user

# Workload Identity Federation limitada a este repo y a la rama QA
gcloud iam workload-identity-pools create github --location=global --project PROJECT_ID
gcloud iam workload-identity-pools providers create-oidc github-actions --location=global \
  --workload-identity-pool=github --issuer-uri=https://token.actions.githubusercontent.com \
  --attribute-mapping='google.subject=assertion.sub,attribute.repository=assertion.repository,attribute.ref=assertion.ref' \
  --attribute-condition="assertion.repository=='OWNER/REPO' && assertion.ref=='refs/heads/QA'" --project PROJECT_ID
gcloud iam service-accounts add-iam-policy-binding gha-deployer@PROJECT_ID.iam.gserviceaccount.com \
  --role roles/iam.workloadIdentityUser \
  --member "principalSet://iam.googleapis.com/projects/PROJECT_NUMBER/locations/global/workloadIdentityPools/github/attribute.repository/OWNER/REPO"
```

Notas: `roles/run.admin` y `firebasehosting.admin` son amplios; afinarlos cuando el despliegue funcione.
Firebase Hosting con ADC de WIF puede exigir roles adicionales del sitio; se ajustará en el primer despliegue.
La invocación del Cloud Run de tasks (quién puede llamarlo) **no** está en esta lista: ver la sección siguiente.

## QA: lo que ya está configurado

Proyecto de GCP de QA: `test-todo-list-517917` (número `703455240307`), región `us-central1` (Firestore está en `nam5`).
Estado verificado el 2026-12-16 con `gcloud` (solo lectura, salvo lo marcado como «aplicado»).

| Recurso | Nombre | Notas |
|---|---|---|
| Firestore | `(default)`, modo nativo, `nam5` | solo lo usa Go |
| Artifact Registry | `todo-list` (Docker, `us-central1`) | `deploy-qa` con `artifactregistry.writer` en el repositorio (aplicado) |
| Cuenta de despliegue | `deploy-qa@` | `run.admin`, `firebasehosting.admin`, `cloudbuild.builds.editor`, `serviceusage.serviceUsageConsumer`; `iam.serviceAccountUser` sobre las dos cuentas de ejecución |
| Cuenta de ejecución del gateway | `gateway-qa@` | lee `JWT_SIGNING_KEY` y `GOOGLE_CLIENT_SECRET` (Secret Manager) |
| Cuenta de ejecución de tasks | `tasks-qa@` | `datastore.user` |
| Secretos | `JWT_SIGNING_KEY`, `GOOGLE_CLIENT_SECRET` | una versión cada uno; los valores no están en el repositorio |
| Workload Identity Federation | pool `github`, proveedor `github-actions` | condición: repositorio `g4br13lg4l4n/test-todo-list` y rama `refs/heads/QA`; `deploy-qa@` con `workloadIdentityUser` para ese repositorio |
| Firebase Hosting | sitio por defecto `test-todo-list-517917` | `https://test-todo-list-517917.web.app` |
| Cloud Run | `todo-list-tasks-qa`, `todo-list-gateway-qa` | los crea el primer despliegue |

Variables del repositorio de GitHub (aplicadas el 2026-12-16; ninguna es secreta):

| Variable | Valor |
|---|---|
| `GCP_PROJECT_ID`, `FIREBASE_PROJECT_ID` | `test-todo-list-517917` |
| `GCP_REGION` | `us-central1` |
| `GCP_WORKLOAD_IDENTITY_PROVIDER` | `projects/703455240307/locations/global/workloadIdentityPools/github/providers/github-actions` |
| `GCP_SERVICE_ACCOUNT` | `deploy-qa@test-todo-list-517917.iam.gserviceaccount.com` |
| `GATEWAY_RUNTIME_SERVICE_ACCOUNT` | `gateway-qa@test-todo-list-517917.iam.gserviceaccount.com` |
| `TASKS_RUNTIME_SERVICE_ACCOUNT` | `tasks-qa@test-todo-list-517917.iam.gserviceaccount.com` |
| `ARTIFACT_REGISTRY_REPO` | `todo-list` |
| `GATEWAY_PUBLIC_URL` | `https://todo-list-gateway-qa-703455240307.us-central1.run.app` |
| `TASKS_SERVICE_URL` | `https://todo-list-tasks-qa-703455240307.us-central1.run.app` |
| `SPA_PUBLIC_URL` | `https://test-todo-list-517917.web.app` |
| `GOOGLE_CLIENT_ID` | `703455240307-gnngg44khf8rg7om18a4e4ksg68gmhha.apps.googleusercontent.com` (no es secreto) |

Las URLs de Cloud Run se calcularon con el formato determinista `https://<servicio>-<número de proyecto>.<región>.run.app`.
Tras el primer despliegue hay que comprobar que coinciden con las que muestra `gcloud run services describe`; si difieren,
corregir `GATEWAY_PUBLIC_URL` y `TASKS_SERVICE_URL` (el `iss` del JWT y el `connect-src` dependen de la primera).

### Primer despliegue (2026-12-16) y lo que sigue pendiente

`GOOGLE_CLIENT_ID` se publicó como variable del repositorio y el workflow se lanzó a mano (`workflow_dispatch` sobre `QA`):
los siete jobs terminaron en verde, incluida la verificación de seguridad del ambiente (RNF-05).

Comprobado después con `gcloud` y `curl`:
- tasks (`todo-list-tasks-qa`) es privado: `roles/run.invoker` solo para `gateway-qa@`; una llamada sin credenciales responde 403.
- El gateway sirve el JWKS (ES256, P-256) en `GATEWAY_PUBLIC_URL` y responde 401 a `/tasks` sin token.
- El SPA responde 200 en Firebase Hosting con `Content-Security-Policy-Report-Only`, `X-Frame-Options: DENY` y HSTS.
- Las URLs deterministas de las variables responden; `gcloud` muestra además la forma `https://<servicio>-z22idfzg7q-uc.a.run.app`.

Sigue **sin verificar**, porque exige un navegador y una cuenta de Google:
1. El flujo de login completo (redirect autorizado del cliente OAuth, canje, callback del SPA).
2. La primera llamada real del gateway a tasks con el ID token en `X-Serverless-Authorization` (las cuatro comprobaciones del
   ADR 0002), incluido que Cloud Run acepte como audiencia la URL determinista de `TASKS_SERVICE_URL`.
3. Revisar las violaciones de CSP en Report-Only antes de pasar `CSP_ENFORCE=true`.

## IAM servicio a servicio (ADR 0002, opción A)

Decidido en [`docs/adr/0002-autenticacion-servicio-a-servicio.md`](../docs/adr/0002-autenticacion-servicio-a-servicio.md):
el Cloud Run de tasks es **privado** y solo la cuenta de servicio del gateway tiene `roles/run.invoker`.

Qué hace `deploy-qa.yml`:
- Despliega tasks con `--no-allow-unauthenticated` y le da `roles/run.invoker` únicamente a
  `GATEWAY_RUNTIME_SERVICE_ACCOUNT` (variable del repositorio, ahora obligatoria).
- Despliega el gateway con `--allow-unauthenticated` (lo llama el SPA) y `GO_SERVICE_AUTH=cloudrun-iam`.
- No toca ninguna cabecera: el ID token y `X-Serverless-Authorization` los gestiona el gateway.

Requisitos y avisos:
- La cuenta que despliega (`GCP_SERVICE_ACCOUNT`) necesita permiso para cambiar la IAM del servicio
  (`roles/run.admin` la incluye). Afinar cuando el despliegue funcione.
- **Orden:** el gateway debe implementar `GO_SERVICE_AUTH` (nota `docs/handoffs/20261216-go-a-gateway-id-token-cloud-run.md`)
  antes del primer despliegue real. Con tasks privado y un gateway que aún no envía el ID token, QA responde 502.
- **A confirmar en el primer despliegue** (de memoria, sin verificar contra la documentación): que Cloud Run
  valide `X-Serverless-Authorization` con `Authorization` ocupada. Las cuatro comprobaciones están en el ADR 0002.

## Supuestos de esta entrega

- Imágenes: `golang:1.27-alpine`, `node:24-alpine` y `scratch` por etiqueta, no por digest (se puede fijar por
  digest cuando se quiera reproducibilidad estricta). Sin `HEALTHCHECK`: Cloud Run usa sus propias sondas.
- Acciones de GitHub por versión mayor (`@v4`, `@v2`), como `ci.yml`; no se fijaron por SHA porque no se
  consultó GitHub. Dependabot para Actions lo resolvería.
- `deploy-qa.yml` espera a CI con la API de checks (`checks: read`) en lugar de `workflow_run`, para respetar el
  disparo por push a `QA` pedido. Los nombres de los checks esperados son los de `ci.yml`.
- El workflow y los comandos `gcloud`/`firebase` no se han podido ejecutar: se validaron con `actionlint` y con
  pruebas de parseo (`infra/tests/deploy-workflow.test.mjs`). Se espera algún ajuste en el primer despliegue real.
- Los despliegues no definen CPU, memoria ni instancias mínimas/máximas: valores por defecto de Cloud Run.
