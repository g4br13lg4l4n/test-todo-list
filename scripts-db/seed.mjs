#!/usr/bin/env node
// Siembra tareas de ejemplo en users/{uid}/tasks (Firestore). Idempotente: ids y fechas determinísticos, así que
// ejecutarlo dos veces deja los mismos documentos. Por defecto SOLO escribe en el emulador.
//
//   node scripts-db/seed.mjs --uid <uid> [--project <id>] [--emulator-host host:puerto] [--reset] [--dry-run]
//   node scripts-db/seed.mjs --uid <uid> --project <id-qa> --allow-real-project     (proyecto real, nunca PROD)
//
// Ver scripts-db/README.md. Sin dependencias: usa la API REST de Firestore con `fetch` (Node >= 22).
import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { createClient } from './lib/firestore-rest.mjs'
import { resolveTarget } from './lib/target.mjs'
import { buildSeedTasks, validateUid } from './lib/tasks.mjs'

const USAGE = `Uso: node scripts-db/seed.mjs --uid <uid> [--project <id>] [--emulator-host <host:puerto>]
                           [--reset] [--dry-run] [--allow-real-project]
  --uid                  obligatorio; usuario dueño de las tareas (el "sub" del JWT)
  --emulator-host        por defecto FIRESTORE_EMULATOR_HOST; proyecto por defecto FIRESTORE_PROJECT_ID o demo-todo-list
  --reset                borra antes users/{uid}/tasks (solo esa colección) y vuelve a sembrar
  --dry-run              resuelve el destino y cuenta lo que haría, sin ninguna petición
  --allow-real-project   permite escribir en un proyecto real (exige --project; nunca PROD)`

export function parseArgs(argv) {
  const args = {}
  const value = (i, flag) => {
    const v = argv[i + 1]
    if (v === undefined || v.startsWith('--')) throw new Error(`${flag} exige un valor\n${USAGE}`)
    return v
  }
  for (let i = 0; i < argv.length; i += 1) {
    switch (argv[i]) {
      case '--uid': args.uid = value(i, '--uid'); i += 1; break
      case '--project': args.project = value(i, '--project'); i += 1; break
      case '--emulator-host': args.emulatorHost = value(i, '--emulator-host'); i += 1; break
      case '--reset': args.reset = true; break
      case '--dry-run': args.dryRun = true; break
      case '--allow-real-project': args.allowRealProject = true; break
      case '--help': case '-h': args.help = true; break
      default: throw new Error(`Argumento desconocido: ${argv[i]}\n${USAGE}`)
    }
  }
  if (!args.help && args.uid === undefined) throw new Error(`--uid es obligatorio\n${USAGE}`)
  return args
}

const execFileAsync = promisify(execFile)

/**
 * Token OAuth para un proyecto real: lo emite `gcloud` con la sesión del propio usuario. Este script no abre
 * archivos de credenciales ni imprime el token; solo lo pone en la cabecera Authorization. El stderr de gcloud
 * no se reenvía (podría contener datos de la cuenta).
 */
async function gcloudToken() {
  try {
    const { stdout } = await execFileAsync('gcloud', ['auth', 'print-access-token'], { shell: process.platform === 'win32', timeout: 30_000 })
    const token = stdout.trim()
    if (!token) throw new Error('vacío')
    return token
  } catch {
    throw new Error('No se pudo obtener un token con `gcloud auth print-access-token`. Ejecuta `gcloud auth login` y reintenta.')
  }
}

/**
 * @param {string[]} argv
 * @param {{ env?: object, fetch?: typeof fetch, getToken?: () => Promise<string>, log?: (m: string) => void }} [deps]
 */
export async function run(argv, { env = process.env, fetch: doFetch = globalThis.fetch, getToken, log = console.log } = {}) {
  const args = parseArgs(argv)
  if (args.help) {
    log(USAGE)
    return { written: 0, deleted: 0, planned: 0 }
  }
  const uid = validateUid(args.uid)
  const target = resolveTarget(args, env)
  const tasks = buildSeedTasks(uid)
  const collection = `users/${uid}/tasks`

  log(`Destino: ${target.kind === 'emulator' ? 'emulador' : 'PROYECTO REAL'} · proyecto ${target.project} · ${collection}`)
  if (args.dryRun) {
    log(`--dry-run: se ${args.reset ? 'borraría la colección y se ' : ''}escribirían ${tasks.length} tareas. No se hizo ninguna petición.`)
    return { written: 0, deleted: 0, planned: tasks.length }
  }

  const tokenOf = target.kind === 'emulator' ? async () => 'owner' : (getToken ?? gcloudToken)
  const client = createClient({ baseUrl: target.baseUrl, getToken: tokenOf, fetch: doFetch })

  let deleted = 0
  if (args.reset) {
    const names = await client.listDocumentNames(collection)
    const prefix = `${client.documentRoot}/${collection}/`
    const stray = names.find((name) => !name.startsWith(prefix) || name.slice(prefix.length).includes('/'))
    if (stray) throw new Error(`--reset: la API devolvió un documento fuera de ${collection}; no se borra nada`)
    deleted = names.length ? await client.remove(names) : 0
    log(`--reset: ${deleted} documentos borrados de ${collection}`)
  }
  const written = await client.upsert(tasks)
  log(`${written} tareas escritas en ${collection} (${tasks.filter((t) => t.fields.completed).length} completadas).`)
  return { written, deleted, planned: tasks.length }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  run(process.argv.slice(2)).catch((error) => {
    process.stderr.write(`${error.message}\n`)
    process.exit(1)
  })
}
