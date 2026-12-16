# Servicio Tasks (Go)

Servicio interno del dominio de tareas (RF-03 a RF-07). Lo consume solo el
gateway; el contrato es [`contracts/openapi/tasks.yaml`](../../contracts/openapi/tasks.yaml).
Reglas de carril y arquitectura: [`AGENTS.md`](AGENTS.md).

```
cmd/tasks/                  composición: config -> adaptadores -> casos de uso -> http.Server
internal/domain/            entidad Task y reglas (sin dependencias)
internal/ports/             TaskRepository, Clock
internal/application/       casos de uso List, Create, Update, Delete (userId explícito)
internal/adapters/http/     entrada: rutas, validación de petición, mapeo de errores, middleware JWT
internal/adapters/auth/     verificador JWT ES256 + JWKS del gateway (caché, rotación por kid)
internal/adapters/firestore/ salida: único lugar con el SDK de Firestore
internal/config/            variables de entorno
internal/integration/       prueba de punta a punta (requiere el emulador)
```

## Configuración

Variables de entorno (ver [`.env.example`](.env.example)): `PORT`, `JWT_ISSUER`,
`JWT_AUDIENCE`, `JWKS_URL` (opcional) y `FIRESTORE_PROJECT_ID`. El servicio no
arranca si falta alguna obligatoria.

## Verificar

Desde `services/tasks`:

```sh
gofmt -l .        # sin salida
go vet ./...
go test ./...
go build ./...
```

`go test ./...` sin emulador ejecuta dominio, casos de uso, JWT, HTTP, contrato
y configuración, y **omite con aviso** las pruebas de `adapters/firestore` e
`integration` (`FIRESTORE_EMULATOR_HOST` no definido). Nunca se prueba contra un
proyecto GCP real.

## Pruebas contra el Firestore Emulator

El emulador necesita Java 21+. Elige una opción y deja el emulador corriendo en
el puerto 8686.

Con Docker (no instala nada en la máquina):

```sh
docker run -d --name todo-firestore-emulator -p 127.0.0.1:8686:8686 \
  google/cloud-sdk:emulators \
  gcloud emulators firestore start --host-port=0.0.0.0:8686
```

Con gcloud local (`gcloud components install cloud-firestore-emulator beta`):

```sh
gcloud emulators firestore start --host-port=127.0.0.1:8686
```

Con firebase-tools:

```sh
firebase emulators:start --only firestore   # puerto 8080 por defecto; ajusta FIRESTORE_EMULATOR_HOST
```

Y en otra terminal:

```sh
# bash
FIRESTORE_EMULATOR_HOST=127.0.0.1:8686 go test ./...
# PowerShell
$env:FIRESTORE_EMULATOR_HOST = "127.0.0.1:8686"; go test ./...
```

Las pruebas usan el proyecto `demo-todo-list` y un uid distinto por prueba, así
que no hace falta limpiar el emulador entre ejecuciones. Para detenerlo:
`docker rm -f todo-firestore-emulator`.

## Ejecutar en local

```sh
FIRESTORE_EMULATOR_HOST=127.0.0.1:8686 \
JWT_ISSUER=http://localhost:3000 JWT_AUDIENCE=todo-list-api-local \
FIRESTORE_PROJECT_ID=demo-todo-list go run ./cmd/tasks
```

Cualquier petición exige `Authorization: Bearer <JWT>` firmado por el gateway;
sin él responde `401`.

## Prueba de contrato

`internal/adapters/http/contract_test.go` carga `tasks.yaml` y comprueba que
cada respuesta declarada (estado, cabeceras, esquema del cuerpo) la produce el
handler real, y que los ejemplos de petición del contrato se aceptan. Usa un
validador mínimo del subconjunto de JSON Schema que emplea el contrato en vez de
una dependencia OpenAPI completa: si `tasks.yaml` adopta una palabra clave no
soportada (`oneOf`, `minItems`, `minimum`...), el test falla pidiendo ampliarlo,
no la ignora. No valida peticiones fuera de los ejemplos; eso lo cubren los
tests de handlers.
