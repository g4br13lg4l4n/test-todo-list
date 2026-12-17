// Destino del seed y guardas de seguridad. Por defecto SOLO el emulador de Firestore. Un proyecto real exige
// --allow-real-project más un --project explícito que no sea PROD. Este módulo no lee ni imprime credenciales.

export class TargetError extends Error {
  constructor(message) {
    super(message)
    this.name = 'TargetError'
  }
}

const DEFAULT_EMULATOR_PROJECT = 'demo-todo-list'
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '0.0.0.0', 'host.docker.internal'])
// Ids de proyecto de GCP: 6-30 caracteres [a-z0-9-]; los `demo-*` del emulador pueden ser más cortos. Más laxo a propósito
// (solo importa que no pueda alterar la URL) pero sin "/", "?", "#", espacios ni "..".
const PROJECT_ID = /^[a-z0-9][a-z0-9:.-]*[a-z0-9]$/i

/** `true` si el id parece (o está declarado como) el proyecto de PRODUCCIÓN. Deliberadamente conservador. */
export function isProdProject(project, env = {}) {
  const declared = [env.PROD_PROJECT_ID, env.FIREBASE_PROD_PROJECT_ID].filter(Boolean)
  return declared.includes(project) || /prod/i.test(project)
}

function parseEmulatorHost(raw) {
  const match = /^(\[::1\]|[A-Za-z0-9.-]+):(\d{1,5})$/.exec(raw ?? '')
  if (!match || Number(match[2]) < 1 || Number(match[2]) > 65535 || !LOCAL_HOSTS.has(match[1].toLowerCase())) {
    throw new TargetError(
      `FIRESTORE_EMULATOR_HOST / --emulator-host no es un emulador local ("${raw}"). Formato host:puerto con host ` +
        'localhost, 127.0.0.1, [::1], 0.0.0.0 o host.docker.internal.',
    )
  }
  return raw
}

function checkProject(project) {
  if (typeof project !== 'string' || project === '' || project.includes('..') || !PROJECT_ID.test(project)) {
    throw new TargetError(`id de proyecto inválido: "${project ?? ''}"`)
  }
  return project
}

/**
 * Decide contra qué escribir. `args` son las opciones del CLI; `env` el entorno (se inyecta para poder probarlo).
 * Devuelve `{ kind: 'emulator' | 'real', project, baseUrl }` o lanza TargetError.
 */
export function resolveTarget(args, env = {}) {
  const emulatorHost = args.emulatorHost ?? env.FIRESTORE_EMULATOR_HOST
  if (emulatorHost) {
    if (args.allowRealProject) {
      throw new TargetError('--allow-real-project es incompatible con un emulador configurado (FIRESTORE_EMULATOR_HOST / --emulator-host).')
    }
    const host = parseEmulatorHost(emulatorHost)
    const project = checkProject(args.project ?? env.FIRESTORE_PROJECT_ID ?? DEFAULT_EMULATOR_PROJECT)
    return { kind: 'emulator', project, baseUrl: `http://${host}/v1/projects/${project}/databases/(default)/documents` }
  }

  if (!args.allowRealProject) {
    throw new TargetError(
      'No hay emulador (FIRESTORE_EMULATOR_HOST o --emulator-host) y el seed se niega a escribir en un proyecto real. ' +
        'Para hacerlo a propósito (p. ej. QA) pasa --allow-real-project y --project <id>.',
    )
  }
  if (!args.project) throw new TargetError('--allow-real-project exige --project <id> explícito (no se deduce del entorno).')
  const project = checkProject(args.project)
  if (isProdProject(project, env)) {
    throw new TargetError(`"${project}" parece el proyecto de PROD: el seed nunca escribe datos de ejemplo en PROD.`)
  }
  return { kind: 'real', project, baseUrl: `https://firestore.googleapis.com/v1/projects/${project}/databases/(default)/documents` }
}
