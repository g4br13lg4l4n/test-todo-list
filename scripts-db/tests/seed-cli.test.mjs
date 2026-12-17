// CLI del seed: argumentos, guardas de seguridad (nunca escribir en un proyecto real sin permiso explícito),
// idempotencia y --reset acotado a users/{uid}/tasks. Sin red: `fetch` y `getToken` se inyectan.
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { parseArgs, run } from '../seed.mjs'
import { TargetError, resolveTarget } from '../lib/target.mjs'
import { SEED_COUNT } from '../lib/tasks.mjs'

const exec = promisify(execFile)
const SEED = fileURLToPath(new URL('../seed.mjs', import.meta.url))
const SECRET = 'ya29.SECRET-TOKEN-NO-DEBE-APARECER'

/** fetch falso: registra las llamadas; `existing` son los documentos que "ya hay" en la colección. */
function fakeFetch({ existing = [] } = {}) {
  const calls = []
  const fn = async (url, init = {}) => {
    calls.push({ url: String(url), method: init.method ?? 'GET', headers: init.headers ?? {}, body: init.body ? JSON.parse(init.body) : undefined })
    const json = String(url).includes(':commit') ? { writeResults: [] } : existing.length ? { documents: existing.map((name) => ({ name })) } : {}
    return new Response(JSON.stringify(json), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  fn.calls = calls
  return fn
}

const harness = (opts = {}) => {
  const logs = []
  const getToken = async () => SECRET
  const fetch = opts.fetch ?? fakeFetch()
  return { logs, fetch, getToken, log: (m) => logs.push(String(m)), env: opts.env ?? {} }
}

describe('parseArgs', () => {
  it('--uid es obligatorio', () => assert.throws(() => parseArgs([]), /--uid/))
  it('--uid exige valor', () => assert.throws(() => parseArgs(['--uid']), /--uid/))
  it('rechaza argumentos desconocidos', () => assert.throws(() => parseArgs(['--uid', 'u', '--force']), /desconocido/i))
  it('lee todas las opciones', () => {
    assert.deepEqual(
      parseArgs(['--uid', 'u', '--project', 'p', '--emulator-host', 'h:1', '--reset', '--dry-run', '--allow-real-project']),
      { uid: 'u', project: 'p', emulatorHost: 'h:1', reset: true, dryRun: true, allowRealProject: true },
    )
  })
})

describe('resolveTarget', () => {
  it('usa el emulador de FIRESTORE_EMULATOR_HOST con el proyecto demo por defecto', () => {
    const t = resolveTarget({}, { FIRESTORE_EMULATOR_HOST: '127.0.0.1:8686' })
    assert.equal(t.kind, 'emulator')
    assert.equal(t.project, 'demo-todo-list')
    assert.equal(t.baseUrl, 'http://127.0.0.1:8686/v1/projects/demo-todo-list/databases/(default)/documents')
  })

  it('--emulator-host y --project tienen prioridad sobre el entorno', () => {
    const t = resolveTarget({ emulatorHost: 'localhost:9000', project: 'demo-x' }, { FIRESTORE_EMULATOR_HOST: '127.0.0.1:8686' })
    assert.equal(t.baseUrl, 'http://localhost:9000/v1/projects/demo-x/databases/(default)/documents')
  })

  it('toma FIRESTORE_PROJECT_ID (el mismo que lee el servicio Go) si no se pasa --project', () => {
    assert.equal(resolveTarget({}, { FIRESTORE_EMULATOR_HOST: '127.0.0.1:8686', FIRESTORE_PROJECT_ID: 'demo-otro' }).project, 'demo-otro')
  })

  it('acepta host.docker.internal y ::1 como emuladores locales', () => {
    resolveTarget({ emulatorHost: 'host.docker.internal:8686' }, {})
    resolveTarget({ emulatorHost: '[::1]:8686' }, {})
  })

  for (const host of ['firestore.googleapis.com:443', 'example.com:8686', '10.0.0.5:8686', '127.0.0.1', '127.0.0.1:abc', 'http://127.0.0.1:8686', '127.0.0.1:8686/x']) {
    it(`rechaza un "emulador" que no es local: ${host}`, () => {
      assert.throws(() => resolveTarget({ emulatorHost: host }, {}), TargetError)
    })
  }

  it('sin emulador: se NIEGA a escribir en un proyecto real sin --allow-real-project', () => {
    assert.throws(() => resolveTarget({ project: 'test-todo-list-517917' }, {}), /--allow-real-project/)
    assert.throws(() => resolveTarget({}, {}), /--allow-real-project/)
  })

  it('con --allow-real-project exige un --project explícito (no lo adivina del entorno)', () => {
    assert.throws(() => resolveTarget({ allowRealProject: true }, { GOOGLE_CLOUD_PROJECT: 'algo', FIRESTORE_PROJECT_ID: 'algo' }), /--project/)
  })

  it('con --allow-real-project y un proyecto no PROD apunta a la API real', () => {
    const t = resolveTarget({ allowRealProject: true, project: 'test-todo-list-517917' }, {})
    assert.equal(t.kind, 'real')
    assert.equal(t.baseUrl, 'https://firestore.googleapis.com/v1/projects/test-todo-list-517917/databases/(default)/documents')
  })

  for (const project of ['todo-list-prod', 'prod-todo', 'todo-PRODUCTION-1', 'todo-list-prod-517917']) {
    it(`nunca escribe en un proyecto PROD (${project}), ni con la bandera`, () => {
      assert.throws(() => resolveTarget({ allowRealProject: true, project }, {}), /PROD/)
    })
  }

  it('tampoco en el proyecto declarado en PROD_PROJECT_ID', () => {
    assert.throws(() => resolveTarget({ allowRealProject: true, project: 'todo-final' }, { PROD_PROJECT_ID: 'todo-final' }), /PROD/)
  })

  it('--allow-real-project junto con un emulador configurado es contradictorio: se rechaza', () => {
    assert.throws(() => resolveTarget({ allowRealProject: true, project: 'p' }, { FIRESTORE_EMULATOR_HOST: '127.0.0.1:8686' }), /emulador/i)
  })

  it('rechaza ids de proyecto con caracteres que cambiarían la URL', () => {
    for (const project of ['a/b', 'a b', '..', 'p?x=1', '']) {
      assert.throws(() => resolveTarget({ allowRealProject: true, project }, {}), TargetError, project)
    }
  })
})

describe('run', () => {
  it('sin emulador ni bandera: rechaza y no hace ninguna petición ni pide credenciales', async () => {
    const h = harness()
    let tokenRequested = false
    await assert.rejects(
      run(['--uid', 'u1', '--project', 'test-todo-list-517917'], { ...h, getToken: async () => ((tokenRequested = true), SECRET) }),
      /--allow-real-project/,
    )
    assert.equal(h.fetch.calls.length, 0)
    assert.equal(tokenRequested, false)
  })

  it('contra el emulador escribe SEED_COUNT documentos bajo users/{uid}/tasks con el token falso "owner"', async () => {
    const h = harness({ env: { FIRESTORE_EMULATOR_HOST: '127.0.0.1:8686' } })
    const result = await run(['--uid', 'u1'], h)
    assert.equal(result.written, SEED_COUNT)
    const commits = h.fetch.calls.filter((c) => c.url.includes(':commit'))
    const writes = commits.flatMap((c) => c.body.writes)
    assert.equal(writes.length, SEED_COUNT)
    for (const w of writes) {
      assert.match(w.update.name, /^projects\/demo-todo-list\/databases\/\(default\)\/documents\/users\/u1\/tasks\/seed-\d+$/)
      assert.ok(w.update.fields.title.stringValue)
      assert.ok(w.update.fields.createdAt.timestampValue)
      assert.equal(typeof w.update.fields.completed.booleanValue, 'boolean')
      assert.equal(w.currentDocument, undefined, 'sin precondición: es un upsert idempotente')
    }
    for (const c of h.fetch.calls) assert.equal(c.headers.Authorization, 'Bearer owner')
    assert.ok(h.fetch.calls.every((c) => c.url.startsWith('http://127.0.0.1:8686/')))
  })

  it('es idempotente: dos ejecuciones envían exactamente las mismas escrituras (mismos ids, sin duplicar)', async () => {
    const env = { FIRESTORE_EMULATOR_HOST: '127.0.0.1:8686' }
    const a = harness({ env })
    const b = harness({ env })
    await run(['--uid', 'u1'], a)
    await run(['--uid', 'u1'], b)
    assert.deepEqual(a.fetch.calls.map((c) => c.body), b.fetch.calls.map((c) => c.body))
  })

  it('no incluye completedAt ni description cuando no existen (campos omitidos)', async () => {
    const h = harness({ env: { FIRESTORE_EMULATOR_HOST: '127.0.0.1:8686' } })
    await run(['--uid', 'u1'], h)
    const writes = h.fetch.calls.flatMap((c) => c.body?.writes ?? [])
    assert.ok(writes.some((w) => !('description' in w.update.fields)))
    for (const w of writes) assert.equal('completedAt' in w.update.fields, w.update.fields.completed.booleanValue)
  })

  it('--reset borra solo users/{uid}/tasks (lista esa colección y elimina esos documentos) y luego siembra', async () => {
    const base = 'projects/demo-todo-list/databases/(default)/documents/users/u1/tasks'
    const existing = [`${base}/vieja-1`, `${base}/seed-01`]
    const h = harness({ env: { FIRESTORE_EMULATOR_HOST: '127.0.0.1:8686' }, fetch: fakeFetch({ existing }) })
    const result = await run(['--uid', 'u1', '--reset'], h)
    assert.equal(result.deleted, 2)
    const list = h.fetch.calls.filter((c) => c.method === 'GET')
    assert.ok(list.length >= 1)
    for (const c of list) assert.match(c.url, /\/documents\/users\/u1\/tasks\?/)
    const deletes = h.fetch.calls.flatMap((c) => c.body?.writes ?? []).filter((w) => w.delete)
    assert.deepEqual(deletes.map((w) => w.delete).sort(), existing.sort())
    const order = h.fetch.calls.map((c) => (c.method === 'GET' ? 'list' : c.body.writes.some((w) => w.delete) ? 'delete' : 'seed'))
    assert.deepEqual([...new Set(order)], ['list', 'delete', 'seed'])
  })

  it('--reset se niega a borrar un nombre fuera de users/{uid}/tasks aunque la API lo devolviera', async () => {
    const ajeno = 'projects/demo-todo-list/databases/(default)/documents/users/OTRO/tasks/x'
    const h = harness({ env: { FIRESTORE_EMULATOR_HOST: '127.0.0.1:8686' }, fetch: fakeFetch({ existing: [ajeno] }) })
    await assert.rejects(run(['--uid', 'u1', '--reset'], h), /fuera de/)
    assert.equal(h.fetch.calls.some((c) => c.body?.writes?.some((w) => w.delete)), false)
  })

  it('--dry-run no hace ninguna petición pero resuelve el destino y cuenta lo que haría', async () => {
    const h = harness({ env: { FIRESTORE_EMULATOR_HOST: '127.0.0.1:8686' } })
    const result = await run(['--uid', 'u1', '--dry-run', '--reset'], h)
    assert.equal(h.fetch.calls.length, 0)
    assert.equal(result.written, 0)
    assert.equal(result.planned, SEED_COUNT)
  })

  it('--dry-run también respeta las guardas (no acepta un proyecto real sin bandera)', async () => {
    await assert.rejects(run(['--uid', 'u1', '--dry-run', '--project', 'p'], harness()), /--allow-real-project/)
  })

  it('en un proyecto real (con bandera) usa el token que da getToken y nunca lo imprime', async () => {
    const h = harness()
    await run(['--uid', 'u1', '--project', 'test-todo-list-517917', '--allow-real-project'], h)
    assert.ok(h.fetch.calls.length > 0)
    for (const c of h.fetch.calls) {
      assert.equal(c.headers.Authorization, `Bearer ${SECRET}`)
      assert.ok(c.url.startsWith('https://firestore.googleapis.com/v1/projects/test-todo-list-517917/'))
    }
    assert.ok(h.logs.some((l) => l.includes('test-todo-list-517917')))
    assert.ok(!h.logs.join('\n').includes(SECRET))
  })

  it('si falla la API, el error no incluye el token ni el cuerpo de la petición', async () => {
    const h = harness({
      fetch: async () => new Response(JSON.stringify({ error: { status: 'PERMISSION_DENIED', message: 'nope' } }), { status: 403 }),
    })
    await assert.rejects(run(['--uid', 'u1', '--project', 'test-todo-list-517917', '--allow-real-project'], h), (error) => {
      assert.match(error.message, /403/)
      assert.ok(!error.message.includes(SECRET))
      return true
    })
  })

  it('rechaza un uid inválido antes de cualquier petición', async () => {
    const h = harness({ env: { FIRESTORE_EMULATOR_HOST: '127.0.0.1:8686' } })
    await assert.rejects(run(['--uid', 'a/b'], h), /uid/i)
    assert.equal(h.fetch.calls.length, 0)
  })
})

describe('seed.mjs como proceso', () => {
  const cleanEnv = { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot }

  it('sin emulador ni bandera termina con código 1 y explica cómo continuar', async () => {
    await assert.rejects(exec(process.execPath, [SEED, '--uid', 'u1', '--project', 'test-todo-list-517917'], { env: cleanEnv }), (error) => {
      assert.equal(error.code, 1)
      assert.match(error.stderr, /--allow-real-project/)
      return true
    })
  })

  it('--dry-run contra un emulador local funciona sin red y termina con código 0', async () => {
    const { stdout } = await exec(process.execPath, [SEED, '--uid', 'u1', '--dry-run'], {
      env: { ...cleanEnv, FIRESTORE_EMULATOR_HOST: '127.0.0.1:1' },
    })
    assert.match(stdout, new RegExp(`${SEED_COUNT}`))
  })

  it('sin --uid termina con código 1', async () => {
    await assert.rejects(exec(process.execPath, [SEED], { env: cleanEnv }), (error) => error.code === 1 && /--uid/.test(error.stderr))
  })
})
