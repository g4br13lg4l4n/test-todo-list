// Construye las imágenes de gateway y tasks, las arranca con variables ficticias y comprueba lo que
// importa en Cloud Run: no corren como root, respetan PORT y responden lo esperado.
// Uso: node infra/scripts/verify-images.mjs   (requiere Docker local; no hace push ni usa GCP)
import { generateKeyPairSync, randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { docker } from './lib/docker.mjs'

const repoRoot = fileURLToPath(new URL('../../', import.meta.url))
const TEST_PORT = '8123' // distinto del valor por defecto de ambos servicios: prueba que PORT se respeta
const READY_TIMEOUT_MS = 40_000

/** Clave de firma ficticia, generada al vuelo: no es un secreto ni se guarda. */
function dummySigningKey() {
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
  return privateKey.export({ type: 'pkcs8', format: 'pem' }).trim().replaceAll('\n', '\\n')
}

export const images = {
  gateway: {
    dockerfile: 'infra/docker/gateway.Dockerfile',
    env: () => ({
      APP_ENV: 'qa',
      PORT: TEST_PORT,
      JWT_ISSUER: 'https://gateway.qa.example.invalid',
      JWT_AUDIENCE: 'todo-list-api-qa',
      SPA_ORIGIN: 'https://spa.qa.example.invalid',
      SPA_CALLBACK_URL: 'https://spa.qa.example.invalid/auth/callback',
      GOOGLE_CLIENT_ID: 'dummy-client-id',
      GOOGLE_CLIENT_SECRET: 'dummy-not-a-secret',
      JWT_SIGNING_KEY: dummySigningKey(),
      TASKS_SERVICE_URL: 'http://127.0.0.1:1',
      GO_SERVICE_AUTH: 'cloudrun-iam',
      TRUST_PROXY: '1',
    }),
    readyPath: '/.well-known/jwks.json',
  },
  tasks: {
    dockerfile: 'infra/docker/tasks.Dockerfile',
    env: () => ({
      PORT: TEST_PORT,
      JWT_ISSUER: 'https://gateway.qa.example.invalid',
      JWT_AUDIENCE: 'todo-list-api-qa',
      FIRESTORE_PROJECT_ID: 'demo-todo-list',
      // El SDK no conecta hasta la primera operación: basta un destino ficticio para arrancar sin credenciales.
      FIRESTORE_EMULATOR_HOST: '127.0.0.1:1',
    }),
    readyPath: '/tasks',
  },
}

export async function buildImage(name, tag) {
  await docker(['build', '-f', images[name].dockerfile, '-t', tag, '.'], { cwd: repoRoot, timeout: 900_000 })
}

export async function imageSizeBytes(tag) {
  return Number(await docker(['image', 'inspect', '--format', '{{.Size}}', tag]))
}

/** Arranca la imagen publicando PORT en un puerto libre de loopback. Devuelve `{ id, baseUrl }`. */
export async function startContainer(name, tag, extraEnv = {}) {
  const env = { ...images[name].env(), ...extraEnv }
  const args = ['run', '-d', '--rm', '-p', `127.0.0.1::${TEST_PORT}`]
  for (const [key, value] of Object.entries(env)) args.push('-e', `${key}=${value}`)
  args.push('--name', `todo-list-verify-${name}-${randomBytes(4).toString('hex')}`, tag)
  const id = await docker(args)
  const mapping = await docker(['port', id, `${TEST_PORT}/tcp`])
  const hostPort = mapping.split('\n')[0].split(':').pop()
  return { id, baseUrl: `http://127.0.0.1:${hostPort}` }
}

export async function stopContainer(id) {
  await docker(['rm', '-f', id]).catch(() => {})
}

export async function containerLogs(id) {
  return docker(['logs', id]).catch(() => '(sin logs)')
}

/** Espera a que el servidor acepte conexiones (cualquier respuesta HTTP sirve). */
export async function waitReady(container, path) {
  const deadline = Date.now() + READY_TIMEOUT_MS
  let lastError
  while (Date.now() < deadline) {
    try {
      return await fetch(`${container.baseUrl}${path}`, { signal: AbortSignal.timeout(2_000) })
    } catch (error) {
      lastError = error
      await new Promise((resolve) => setTimeout(resolve, 500))
    }
  }
  const logs = await containerLogs(container.id)
  throw new Error(`El contenedor no respondió en PORT=${TEST_PORT}: ${lastError}\n--- logs ---\n${logs}`)
}

/** Usuario efectivo configurado en la imagen: debe ser numérico y distinto de root. */
export async function configuredUser(tag) {
  return docker(['image', 'inspect', '--format', '{{.Config.User}}', tag])
}

export function isNonRoot(user) {
  const uid = user.split(':')[0]
  return /^\d+$/.test(uid) && Number(uid) !== 0
}

/** UID real del proceso principal (lo ve el kernel; funciona también en imágenes sin shell). */
export async function runningUid(id) {
  const out = await docker(['top', id, '-eo', 'pid,uid'])
  // `docker top` exige la columna pid; la segunda columna es el UID.
  return out.split('\n').slice(1).map((line) => line.trim().split(/\s+/)[1]).filter(Boolean)
}

async function main() {
  let failed = false
  for (const name of Object.keys(images)) {
    const tag = `todo-list-infra-verify/${name}:local`
    process.stdout.write(`\n== ${name}: construyendo ${tag}\n`)
    await buildImage(name, tag)
    const user = await configuredUser(tag)
    const container = await startContainer(name, tag)
    try {
      const res = await waitReady(container, images[name].readyPath)
      const uids = await runningUid(container.id)
      const size = (await imageSizeBytes(tag)) / 1024 / 1024
      const ok = isNonRoot(user) && uids.every((uid) => uid !== '0')
      process.stdout.write(`   usuario=${user} uids=${uids.join(',')} estado=${res.status} tamaño=${size.toFixed(1)} MiB\n`)
      if (!ok) failed = true
    } finally {
      await stopContainer(container.id)
    }
  }
  process.exit(failed ? 1 : 0)
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((error) => {
    process.stderr.write(`${error.stack ?? error}\n`)
    process.exit(1)
  })
}
