# scripts-db: estructura y datos de Firestore

Entregable de «scripts para recrear la base de datos (estructura y datos)». Firestore no tiene DDL ni migraciones:
la **estructura** son las reglas de seguridad y los índices; los **datos** son documentos. Aquí está todo lo necesario
para recrear ambos desde cero.

| Archivo | Qué es |
|---|---|
| `firestore.rules` | Reglas de seguridad: **deny-all** (`allow read, write: if false;`). |
| `firestore.indexes.json` | Índices compuestos: **ninguno** (ver más abajo). |
| `seed.mjs` | Datos de ejemplo en `users/{uid}/tasks/{taskId}` (30 tareas). Node >= 22, sin dependencias. |
| `lib/`, `tests/` | Utilidades del seed y pruebas (`pnpm test:db`). |

`infra/firebase/firebase.json` referencia las reglas y los índices (clave `firestore`), así que `firebase deploy` los encuentra.

## Modelo

Colección raíz `users`, y por usuario la subcolección `tasks` (aislamiento natural: cada consulta queda acotada a
`users/{uid}/tasks`). El `uid` es el `sub` del JWT; **no** se guarda dentro del documento, está en la ruta.

```
users/{uid}/tasks/{taskId}
  title        string     obligatorio, 1-200 caracteres (sin espacios en los extremos)
  description  string     opcional (si no hay, el campo se omite), <= 2000 caracteres
  completed    boolean
  completedAt  timestamp  solo si completed = true
  createdAt    timestamp
  updatedAt    timestamp
```

Fuente: `docs/analisis-requerimientos.md` (modelo de datos), `services/tasks/internal/adapters/firestore/repository.go`
y los límites de `services/tasks/internal/domain/task.go`. El documento `users/{uid}` (perfil) no lo usa el servicio de
tareas y el seed no lo crea; una subcolección no necesita que exista su documento padre.

## Reglas: por qué deny-all

Solo el servicio Go accede a Firestore, con credenciales de servidor (IAM / emulador), que **no pasan por las reglas**.
El SPA y el gateway nunca hablan con Firestore. Por tanto cualquier cliente que use el SDK directamente (con o sin
sesión) recibe `PERMISSION_DENIED`. `tests/rules-and-indexes.test.mjs` hace un parseo textual estricto: toda sentencia
`allow` debe ser exactamente `allow read, write: if false;` y hay mutaciones que deben rechazarse (`if true`,
`request.auth != null`, una segunda regla abierta, etc.).

## Índices: por qué ninguno

Firestore crea automáticamente un índice de **un solo campo** (ascendente y descendente) para cada campo. La única
consulta del servicio es `OrderBy("createdAt", Desc)` sobre la subcolección de un usuario: usa ese índice automático.
La paginación que añade otra rama (`limit` + cursor `startAfter` sobre el mismo orden) **tampoco requiere índice**:
sigue siendo un solo campo de orden; el desempate por `__name__` va implícito en el índice de un campo. Solo haría
falta un índice compuesto si algún día se combina un filtro de igualdad con otro orden (p. ej.
`where completed == false` + `orderBy createdAt`): en ese caso, añadirlo a `firestore.indexes.json` en el mismo PR.

## Recrear en el emulador (local)

El emulador es el de `google/cloud-sdk:emulators`, el mismo del README raíz (puerto 8686).

```sh
# 1. Emulador, con las reglas del repositorio (deny-all). Desde la raíz del repo.
docker run -d --name todo-firestore-emulator -p 127.0.0.1:8686:8686 \
  -v "$PWD/scripts-db:/db:ro" google/cloud-sdk:emulators \
  gcloud emulators firestore start --host-port=0.0.0.0:8686 --rules=/db/firestore.rules
```

```sh
# 2. Datos de ejemplo (el proyecto por defecto es demo-todo-list, el mismo de services/tasks/.env)
export FIRESTORE_EMULATOR_HOST=127.0.0.1:8686            # PowerShell: $env:FIRESTORE_EMULATOR_HOST = '127.0.0.1:8686'
node scripts-db/seed.mjs --uid <uid>                      # idempotente: ejecutarlo dos veces no duplica
node scripts-db/seed.mjs --uid <uid> --reset              # borra users/<uid>/tasks y vuelve a sembrar
node scripts-db/seed.mjs --uid <uid> --dry-run            # solo muestra el destino y lo que haría
```

`<uid>` es el `sub` del usuario con el que vas a entrar al SPA (en local: el id numérico de la cuenta de Google; se ve en
el emulador, en `users/` tras crear una tarea, o decodificando el `sub` del JWT). Las tareas solo las ve ese usuario.

Notas del emulador: no aplica índices (`--index-file`/`--require-indexes` solo existen en modo Datastore), así que
`firestore.indexes.json` se valida con el parseo y con la documentación de Firestore, no ejecutándolo. Para detenerlo:
`docker rm -f todo-firestore-emulator`. Sin `--rules` el emulador no aplica las reglas del repositorio.

Opciones de `seed.mjs`:

| Opción | |
|---|---|
| `--uid <uid>` | **Obligatorio.** Id de documento válido (sin `/`, sin `.`/`..`, no `__x__`). |
| `--project <id>` | Por defecto `FIRESTORE_PROJECT_ID` o `demo-todo-list`. |
| `--emulator-host <host:puerto>` | Por defecto `FIRESTORE_EMULATOR_HOST`. Solo hosts locales (`localhost`, `127.0.0.1`, `[::1]`, `0.0.0.0`, `host.docker.internal`). |
| `--reset` | Borra **solo** `users/{uid}/tasks` antes de sembrar. No toca otros usuarios ni `users/{uid}`. |
| `--dry-run` | No hace ninguna petición. |
| `--allow-real-project` | Permite escribir en un proyecto real. Exige `--project`. |

## Seguridad del seed

- Sin emulador configurado, `seed.mjs` **se niega** a escribir (sale con código 1). Contra un proyecto real hacen falta,
  a la vez, `--allow-real-project` y un `--project <id>` explícito (no se deduce del entorno).
- Nunca escribe en PROD: rechaza cualquier id de proyecto que contenga `prod` y el declarado en `PROD_PROJECT_ID`
  (o `FIREBASE_PROD_PROJECT_ID`), con o sin la bandera. Es una guarda de último recurso, no sustituye al cuidado.
- `--allow-real-project` junto con un emulador configurado se rechaza por contradictorio.
- Contra el emulador usa el token de prueba `owner`. Contra un proyecto real pide un token de acceso a
  `gcloud auth print-access-token` (la sesión del propio usuario) y solo lo manda en la cabecera `Authorization`; el
  script no abre archivos de credenciales, no imprime el token y no lo incluye en los errores.
- `--reset` comprueba que cada documento a borrar cuelga de `users/{uid}/tasks/` antes de borrar nada.

## Recrear en QA (NO EJECUTADO por el agente)

> **Nada de esta sección se ha ejecutado**: no se ha tocado GCP ni Firebase. Son los comandos que debe lanzar una persona
> con permisos sobre el proyecto de QA (`test-todo-list-517917`, ver `infra/README.md`).

```sh
gcloud auth login                       # sesión de una persona con permisos; el seed usa su token

# Estructura: reglas deny-all e índices (desde el directorio de firebase.json, que referencia scripts-db/)
cd infra/firebase
npx --yes firebase-tools@14 deploy --only firestore:rules,firestore:indexes --project test-todo-list-517917
cd ../..

# Datos de ejemplo para un usuario concreto (sin FIRESTORE_EMULATOR_HOST definido)
node scripts-db/seed.mjs --uid <sub-del-usuario> --project test-todo-list-517917 --allow-real-project
node scripts-db/seed.mjs --uid <sub-del-usuario> --project test-todo-list-517917 --allow-real-project --reset   # rehacer
```

Para conocer el `<sub-del-usuario>` en QA: entrar una vez al SPA, crear una tarea y mirar en la consola de Firestore el
documento bajo `users/`. La cuenta que ejecute el seed necesita escritura en Firestore (p. ej. `roles/datastore.user`);
la cuenta del servicio Go (`tasks-qa@`) no hace falta.

Supuestos sin verificar (no se ha podido ejecutar contra Firebase real): que `firebase deploy` resuelva las rutas de
`firestore.rules` e `indexes` relativas a `infra/firebase/firebase.json` ejecutándolo desde ese directorio, y que el
proyecto QA no tenga ya reglas distintas (se sobrescriben; revisar antes en la consola).

### Siguiente paso (no hecho): automatizar en `deploy-qa`

`deploy-qa.yml` solo despliega `hosting`. Para desplegar también las reglas e índices en cada merge a `QA` habría que
añadir un paso `firebase deploy --only firestore:rules,firestore:indexes` y dar a `deploy-qa@` un rol con permiso para
ello (p. ej. `roles/firebaserules.admin` y `roles/datastore.indexAdmin`). Se deja fuera a propósito: ampliar los roles
de la cuenta de despliegue es una decisión aparte, y el workflow no se ha modificado en esta rama. El bundle de hosting que
renderiza `deploy-qa` ya incluye la clave `firestore` (con rutas que siguen resolviendo desde `.deploy/hosting`), pero
`--only hosting` la ignora.

## Pruebas

```sh
pnpm test:db                          # forma parte de `pnpm test`
INFRA_DOCKER_TESTS=1 pnpm test:db     # fuerza las pruebas con emulador también en CI
```

`tests/seed-emulator.test.mjs` levanta `google/cloud-sdk:emulators` en un puerto libre del host (no usa el 8686) con las
reglas del repo, y comprueba: siembra de 30 tareas, idempotencia, `--reset` acotado a un usuario, consulta con orden y
cursor, y que un cliente sin credenciales de servidor recibe 403. Se **omiten con aviso** si Docker no está disponible
o si se detecta `CI` sin `INFRA_DOCKER_TESTS=1` (mismo criterio que `infra/tests`; la imagen pesa ~1,7 GB).
