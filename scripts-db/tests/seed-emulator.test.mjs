// Prueba de extremo a extremo contra el emulador real de Firestore (google/cloud-sdk:emulators, el mismo que usa el
// README raíz) arrancado con el firestore.rules de este directorio (--rules). El emulador de gcloud NO aplica índices: --index-file y
// --require-indexes solo existen en modo Datastore, así que firestore.indexes.json se valida con el parseo del otro test.
// Se salta con aviso si Docker no está disponible o si se detecta CI sin INFRA_DOCKER_TESTS=1 (igual que infra/tests).
// Usa un puerto de host libre: no interfiere con un emulador propio en 8686. Nunca contacta con GCP.
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { after, before, describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { docker, dockerSkipReason } from '../../infra/scripts/lib/docker.mjs'
import { SEED_COUNT } from '../lib/tasks.mjs'

const exec = promisify(execFile)
const SEED = fileURLToPath(new URL('../seed.mjs', import.meta.url))
const DB_DIR = fileURLToPath(new URL('..', import.meta.url)).replace(/[\\/]+$/, '')
const IMAGE = 'google/cloud-sdk:emulators'
const PROJECT = 'demo-todo-list'

const skip = await dockerSkipReason()
if (skip) process.stderr.write(`\n[scripts-db] AVISO: pruebas contra el emulador omitidas: ${skip}\n`)

describe('seed contra el emulador de Firestore', { skip, timeout: 300_000 }, () => {
  const name = `todo-list-scripts-db-${randomBytes(4).toString('hex')}`
  let host

  const api = (path, init = {}) =>
    fetch(`http://${host}/v1/projects/${PROJECT}/databases/(default)/documents${path}`, {
      ...init,
      headers: { 'content-type': 'application/json', ...(init.headers ?? {}) },
    })
  const owner = { Authorization: 'Bearer owner' }
  const list = async (path) => {
    const names = []
    let pageToken = ''
    do {
      const res = await api(`${path}?pageSize=100${pageToken ? `&pageToken=${pageToken}` : ''}`, { headers: owner })
      assert.equal(res.status, 200)
      const body = await res.json()
      names.push(...(body.documents ?? []).map((d) => d.name.split('/').pop()))
      pageToken = body.nextPageToken ?? ''
    } while (pageToken)
    return names
  }
  const seed = (...args) => exec(process.execPath, [SEED, ...args], { env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, FIRESTORE_EMULATOR_HOST: host } })

  before(async () => {
    await docker([
      'run', '-d', '--rm', '--name', name, '-p', '127.0.0.1::8686',
      '-v', `${DB_DIR}:/db:ro`, IMAGE,
      'gcloud', 'emulators', 'firestore', 'start', '--host-port=0.0.0.0:8686',
      '--rules=/db/firestore.rules',
    ])
    const mapped = await docker(['port', name, '8686/tcp'])
    host = `127.0.0.1:${mapped.split('\n')[0].split(':').pop()}`
    const deadline = Date.now() + 120_000
    for (;;) {
      try {
        if ((await fetch(`http://${host}/`)).ok) break
      } catch {
        /* aún arrancando */
      }
      if (Date.now() > deadline) throw new Error(`el emulador no arrancó:\n${await docker(['logs', name]).catch(() => '')}`)
      await new Promise((r) => setTimeout(r, 1000))
    }
  })

  after(async () => {
    await docker(['rm', '-f', name]).catch(() => {})
  })

  it('siembra SEED_COUNT tareas; una segunda ejecución no duplica (ids determinísticos)', async () => {
    await seed('--uid', 'user-a', '--project', PROJECT)
    assert.equal((await list('/users/user-a/tasks')).length, SEED_COUNT)
    await seed('--uid', 'user-a', '--project', PROJECT)
    assert.equal((await list('/users/user-a/tasks')).length, SEED_COUNT)
  })

  it('--reset borra solo users/{uid}/tasks: no toca las tareas de otro usuario ni documentos hermanos', async () => {
    await seed('--uid', 'user-b', '--project', PROJECT)
    const createExtra = await api('/users/user-a/tasks?documentId=extra-manual', {
      method: 'POST',
      headers: owner,
      body: JSON.stringify({ fields: { title: { stringValue: 'manual' }, completed: { booleanValue: false }, createdAt: { timestampValue: '2027-01-01T00:00:00Z' }, updatedAt: { timestampValue: '2027-01-01T00:00:00Z' } } }),
    })
    assert.equal(createExtra.status, 200)
    const profile = await api('/users?documentId=user-a', { method: 'POST', headers: owner, body: JSON.stringify({ fields: { email: { stringValue: 'a@example.com' } } }) })
    assert.equal(profile.status, 200)

    await seed('--uid', 'user-a', '--project', PROJECT)
    assert.ok((await list('/users/user-a/tasks')).includes('extra-manual'), 'sin --reset no se borra nada')

    await seed('--uid', 'user-a', '--project', PROJECT, '--reset')
    const after = await list('/users/user-a/tasks')
    assert.equal(after.length, SEED_COUNT)
    assert.ok(!after.includes('extra-manual'))
    assert.equal((await list('/users/user-b/tasks')).length, SEED_COUNT)
    assert.ok((await list('/users')).includes('user-a'), 'el documento users/{uid} no se toca')
  })

  const structuredQuery = (extra = {}) => ({
    structuredQuery: {
      from: [{ collectionId: 'tasks' }],
      orderBy: [{ field: { fieldPath: 'createdAt' }, direction: 'DESCENDING' }],
      ...extra,
    },
  })
  const runQuery = (body) =>
    api('/users/user-b:runQuery', { method: 'POST', headers: owner, body: JSON.stringify(body) }).then(async (res) => {
      assert.equal(res.status, 200, await res.clone().text())
      return (await res.json()).filter((r) => r.document)
    })

  it('la consulta de Go (orderBy createdAt desc) devuelve todas las tareas ordenadas del emulador', async () => {
    const rows = await runQuery(structuredQuery())
    assert.equal(rows.length, SEED_COUNT)
    const times = rows.map((r) => r.document.fields.createdAt.timestampValue)
    assert.deepEqual([...times].sort().reverse(), times)
  })

  it('la paginación (limit + startAfter sobre el mismo orden) funciona sobre el seed (orden + cursor, un solo campo de orden)', async () => {
    const first = await runQuery(structuredQuery({ limit: 10 }))
    assert.equal(first.length, 10)
    const cursor = first.at(-1).document.fields.createdAt
    const second = await runQuery(structuredQuery({ limit: 10, startAt: { values: [cursor], before: false } }))
    assert.equal(second.length, 10)
    assert.notEqual(second[0].document.name, first.at(-1).document.name)
  })

  it('las reglas del repositorio deniegan a un cliente sin credenciales de servidor (lectura y escritura)', async () => {
    const read = await api('/users/user-b/tasks?pageSize=1')
    assert.equal(read.status, 403)
    const write = await api('/users/user-b/tasks?documentId=intruso', { method: 'POST', body: JSON.stringify({ fields: { title: { stringValue: 'x' } } }) })
    assert.equal(write.status, 403)
    assert.ok(!(await list('/users/user-b/tasks')).includes('intruso'))
  })
})
