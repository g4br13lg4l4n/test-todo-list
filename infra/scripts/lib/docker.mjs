// Utilidades mínimas para hablar con la CLI de Docker local. Solo Docker local:
// nunca se hace push ni se contacta ningún registro propio del proyecto.
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const exec = promisify(execFile)

/** Ejecuta `docker <args>` y devuelve stdout (recortado). Lanza si el código de salida != 0. */
export async function docker(args, options = {}) {
  const { stdout } = await exec('docker', args, { maxBuffer: 64 * 1024 * 1024, ...options })
  return stdout.trim()
}

/**
 * Devuelve `{ available: true }` o `{ available: false, reason }`.
 * Docker no disponible NO es un error: los tests que lo necesitan se saltan con aviso.
 */
export async function dockerStatus() {
  try {
    await docker(['info', '--format', '{{.ServerVersion}}'], { timeout: 20_000 })
    return { available: true }
  } catch (error) {
    const reason = error.code === 'ENOENT' ? 'el binario `docker` no está en el PATH' : 'el daemon de Docker no responde'
    return { available: false, reason }
  }
}

/**
 * Política de ejecución de las pruebas con Docker: se saltan si Docker no está disponible y, en CI,
 * salvo que se pida con INFRA_DOCKER_TESTS=1 (construir ambas imágenes añade minutos al check requerido).
 * Devuelve `undefined` si deben ejecutarse o el motivo (texto) si deben saltarse.
 */
export async function dockerSkipReason(env = process.env) {
  if (env.INFRA_DOCKER_TESTS === '0') return 'INFRA_DOCKER_TESTS=0'
  const status = await dockerStatus()
  if (!status.available) return `Docker no disponible (${status.reason})`
  if (env.CI && env.INFRA_DOCKER_TESTS !== '1') {
    return 'CI detectado: ejecuta INFRA_DOCKER_TESTS=1 para construir y probar las imágenes'
  }
  return undefined
}
