import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import request from 'supertest'
import type { FakeReply, RecordedRequest } from '../helpers/fake-go.js'
import { buildTestApp, type TestApp } from '../helpers/app.js'

const task = {
  id: '7Hq2mXa9PzRtLw3KbN1c',
  title: 'Comprar leche',
  description: 'Entera, 2 litros',
  completed: false,
  createdAt: '2026-12-16T09:00:00Z',
  updatedAt: '2026-12-16T09:00:00Z',
}

const conformant = (r: RecordedRequest): FakeReply => {
  if (r.method === 'DELETE') return { status: 204 }
  if (r.method === 'POST') return { status: 201, body: task }
  if (r.method === 'PATCH') return { status: 200, body: { ...task, completed: true, completedAt: '2026-12-16T15:04:05Z' } }
  return { status: 200, body: { items: [task] } }
}

let t: TestApp
let auth: string
beforeAll(async () => {
  t = await buildTestApp()
  auth = `Bearer ${(await t.signIn()).accessToken}`
})
afterAll(() => t.close())
beforeEach(() => {
  t.go.requests.length = 0
  t.go.reply(conformant)
})

describe('reenvío de la identidad hacia Go', () => {
  it('reenvía Authorization tal cual y descarta cualquier cabecera de identidad del cliente', async () => {
    const res = await request(t.app)
      .get('/tasks')
      .set('Authorization', auth)
      .set('X-User-Id', 'otro-usuario')
      .set('X-Forwarded-User', 'otro-usuario')
      .set('X-Goog-Authenticated-User-Email', 'accounts.google.com:otro@example.com')
      .set('Cookie', 'session=abc')
      .set('X-Forwarded-For', '203.0.113.9')

    expect(res.status).toBe(200)
    const received = t.go.requests[0]!.headers
    expect(received.authorization).toBe(auth)
    for (const name of ['x-user-id', 'x-forwarded-user', 'x-goog-authenticated-user-email', 'cookie', 'x-forwarded-for']) {
      expect(received[name]).toBeUndefined()
    }
  })

  it('no interpreta el token: lo reenvía aunque sea basura y deja que Go decida', async () => {
    t.go.reply(() => ({ status: 401, body: { code: 'unauthorized', message: 'token inválido' } }))
    const res = await request(t.app).get('/tasks').set('Authorization', 'Bearer no-es-un-jwt')

    expect(res.status).toBe(401)
    expect(t.go.requests[0]!.headers.authorization).toBe('Bearer no-es-un-jwt')
  })

  it('sin Authorization responde 401 sin molestar a Go', async () => {
    const res = await request(t.app).get('/tasks')

    expect(res.status).toBe(401)
    expect(res.headers['www-authenticate']).toBe('Bearer')
    expect(res.body).toMatchObject({ code: 'unauthorized' })
    expect(t.go.requests).toHaveLength(0)
  })

  it('nunca añade userId a la URL, la query ni el cuerpo hacia Go', async () => {
    await request(t.app).get('/tasks').set('Authorization', auth)
    await request(t.app).post('/tasks').set('Authorization', auth).send({ title: 'x' })
    await request(t.app).patch('/tasks/abc').set('Authorization', auth).send({ title: 'y' })
    await request(t.app).delete('/tasks/abc').set('Authorization', auth)

    expect(t.go.requests).toHaveLength(4)
    for (const r of t.go.requests) {
      expect(r.url.toLowerCase()).not.toContain('userid')
      expect(r.url).not.toContain('?')
      expect(r.rawBody.toLowerCase()).not.toContain('userid')
    }
  })

  it('rechaza userId en query, cuerpo o campos de solo lectura sin llamar a Go', async () => {
    const results = [
      await request(t.app).get('/tasks').query({ userId: 'otro' }).set('Authorization', auth),
      await request(t.app).post('/tasks').set('Authorization', auth).send({ title: 'x', userId: 'otro' }),
      await request(t.app).patch('/tasks/abc').set('Authorization', auth).send({ userId: 'otro' }),
      await request(t.app).patch('/tasks/abc').set('Authorization', auth).send({ id: 'otro' }),
      await request(t.app).patch('/tasks/abc').set('Authorization', auth).send({ completedAt: '2026-12-16T15:04:05Z' }),
    ]
    for (const res of results) {
      expect(res.status).toBe(400)
      expect(res.body).toMatchObject({ code: 'invalid_request' })
    }
    expect(t.go.requests).toHaveLength(0)
  })
})

describe('operaciones de tareas', () => {
  it('GET /tasks devuelve la lista de Go sin cachear', async () => {
    const res = await request(t.app).get('/tasks').set('Authorization', auth)
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ items: [task] })
    expect(res.headers['cache-control']).toBe('no-store')
  })

  it('POST /tasks crea y responde 201 con la tarea', async () => {
    const res = await request(t.app).post('/tasks').set('Authorization', auth).send({ title: 'Comprar leche', description: 'Entera, 2 litros' })
    expect(res.status).toBe(201)
    expect(res.body).toEqual(task)
    expect(t.go.requests[0]).toMatchObject({ method: 'POST', url: '/tasks', json: { title: 'Comprar leche', description: 'Entera, 2 litros' } })
  })

  it('PATCH /tasks/{id} alterna completed', async () => {
    const res = await request(t.app).patch(`/tasks/${task.id}`).set('Authorization', auth).send({ completed: true })
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ completed: true, completedAt: '2026-12-16T15:04:05Z' })
    expect(t.go.requests[0]).toMatchObject({ method: 'PATCH', url: `/tasks/${task.id}`, json: { completed: true } })
  })

  it('DELETE /tasks/{id} responde 204 sin cuerpo', async () => {
    const res = await request(t.app).delete(`/tasks/${task.id}`).set('Authorization', auth)
    expect(res.status).toBe(204)
    expect(res.text).toBe('')
  })

  it('PATCH {} no lo valida el gateway: lo decide Go (422)', async () => {
    t.go.reply(() => ({ status: 422, body: { code: 'validation_failed', message: 'datos inválidos', details: [{ field: '(cuerpo)', message: 'sin campos' }] } }))
    const res = await request(t.app).patch('/tasks/abc').set('Authorization', auth).send({})

    expect(t.go.requests).toHaveLength(1)
    expect(res.status).toBe(422)
    expect(res.body).toEqual({ code: 'validation_failed', message: 'datos inválidos', details: [{ field: '(cuerpo)', message: 'sin campos' }] })
  })
})

describe('validación de entradas contra gateway.yaml (rechaza, no limpia)', () => {
  it('forma incorrecta es 400 invalid_request', async () => {
    for (const body of [{ title: 5 }, {}, { title: 'x', extra: 1 }, ['x']]) {
      const res = await request(t.app).post('/tasks').set('Authorization', auth).send(body)
      expect(res.status).toBe(400)
      expect(res.body).toMatchObject({ code: 'invalid_request' })
    }
  })

  it('límite incumplido es 422 validation_failed con details', async () => {
    const empty = await request(t.app).post('/tasks').set('Authorization', auth).send({ title: '' })
    const long = await request(t.app).post('/tasks').set('Authorization', auth).send({ title: 'x'.repeat(201) })
    const longDescription = await request(t.app).patch('/tasks/abc').set('Authorization', auth).send({ description: 'x'.repeat(2001) })

    expect(empty.status).toBe(422)
    expect(empty.body).toEqual({ code: 'validation_failed', message: 'datos inválidos', details: [{ field: 'title', message: 'es obligatorio' }] })
    expect(long.status).toBe(422)
    expect(longDescription.status).toBe(422)
    expect(t.go.requests).toHaveLength(0)
  })

  it('un id con formato inválido es 400 y no llega a Go', async () => {
    for (const id of ['x'.repeat(65), 'con%20espacio', '..%2Fadmin']) {
      const res = await request(t.app).delete(`/tasks/${id}`).set('Authorization', auth)
      expect(res.status).toBe(400)
    }
    expect(t.go.requests).toHaveLength(0)
  })

  it('JSON inválido es 400 y un cuerpo de más de 16 KiB es 413, sin llamar a Go', async () => {
    const broken = await request(t.app).post('/tasks').set('Authorization', auth).set('Content-Type', 'application/json').send('{"title":')
    const big = await request(t.app).post('/tasks').set('Authorization', auth).send({ title: 'x', description: 'y'.repeat(17 * 1024) })

    expect(broken.status).toBe(400)
    expect(big.status).toBe(413)
    expect(big.body).toMatchObject({ code: 'payload_too_large' })
    expect(t.go.requests).toHaveLength(0)
  })

  it('el validador se aplica antes que la autenticación: 400 aunque falte el token', async () => {
    const res = await request(t.app).post('/tasks').send({ title: 5 })
    expect(res.status).toBe(400)
  })
})

describe('paginación de GET /tasks (limit y cursor)', () => {
  const CURSOR = 'eyJjIjoxNzk3MzU5NDAwMDAwMDAwLCJpIjoiWms0MHNEOHZRZTFZdE42dU9hMmYifQ'
  const goQuery = (index = 0) => new URL(t.go.requests[index]!.url, 'http://go.test').searchParams

  it('sin parámetros llama a Go sin query: el valor por defecto (20) lo aplica Go', async () => {
    const res = await request(t.app).get('/tasks').set('Authorization', auth)

    expect(res.status).toBe(200)
    expect(t.go.requests).toHaveLength(1)
    expect(t.go.requests[0]!.url).toBe('/tasks')
  })

  it('reenvía limit y cursor tal cual a Go y nada más (ni userId ni parámetros desconocidos)', async () => {
    const res = await request(t.app).get('/tasks').query({ limit: '5', cursor: CURSOR }).set('Authorization', auth)

    expect(res.status).toBe(200)
    expect(t.go.requests).toHaveLength(1)
    expect(t.go.requests[0]!.url).toBe(`/tasks?limit=5&cursor=${CURSOR}`)
    expect([...goQuery().keys()]).toEqual(['limit', 'cursor'])
    expect(t.go.requests[0]!.url.toLowerCase()).not.toContain('userid')
  })

  it('no interpreta el cursor: uno con forma válida pero arbitrario llega intacto, incluso si no es base64 canónico', async () => {
    for (const cursor of ['a', 'AAAA', 'no-es-json-ni-base64-canonico_', 'x'.repeat(512)]) {
      t.go.requests.length = 0
      const res = await request(t.app).get('/tasks').query({ cursor }).set('Authorization', auth)
      expect(res.status).toBe(200)
      expect(goQuery().get('cursor')).toBe(cursor)
    }
  })

  it('acepta los extremos limit=1 y limit=100', async () => {
    await request(t.app).get('/tasks?limit=1').set('Authorization', auth).expect(200)
    await request(t.app).get('/tasks?limit=100').set('Authorization', auth).expect(200)
    expect(t.go.requests.map((r) => r.url)).toEqual(['/tasks?limit=1', '/tasks?limit=100'])
  })

  it('devuelve nextCursor tal como lo da Go y lo omite cuando Go no lo envía', async () => {
    t.go.reply(() => ({ status: 200, body: { items: [task], nextCursor: CURSOR } }))
    const withNext = await request(t.app).get('/tasks').query({ limit: '1' }).set('Authorization', auth)
    t.go.reply(() => ({ status: 200, body: { items: [task] } }))
    const last = await request(t.app).get('/tasks').query({ cursor: CURSOR }).set('Authorization', auth)
    t.go.reply(() => ({ status: 200, body: { items: [] } }))
    const empty = await request(t.app).get('/tasks').set('Authorization', auth)

    expect(withNext.status).toBe(200)
    expect(withNext.body).toEqual({ items: [task], nextCursor: CURSOR })
    expect(last.body).toEqual({ items: [task] })
    expect('nextCursor' in last.body).toBe(false)
    expect(empty.body).toEqual({ items: [] })
    expect('nextCursor' in empty.body).toBe(false)
    for (const res of [withNext, last, empty]) expect(res.headers['cache-control']).toBe('no-store')
  })

  it('una petición pública es una página: Go recibe exactamente una llamada', async () => {
    t.go.reply(() => ({ status: 200, body: { items: [task], nextCursor: CURSOR } }))
    await request(t.app).get('/tasks').set('Authorization', auth).expect(200)
    expect(t.go.requests).toHaveLength(1)
  })

  it('reenvía Authorization intacto también con parámetros de paginación', async () => {
    await request(t.app).get('/tasks').query({ limit: '2', cursor: CURSOR }).set('Authorization', auth).set('X-User-Id', 'otro').expect(200)
    expect(t.go.requests[0]!.headers.authorization).toBe(auth)
    expect(t.go.requests[0]!.headers['x-user-id']).toBeUndefined()
  })

  it.each([
    ['limit=0', 'limit=0', 'limit'],
    ['limit=101', 'limit=101', 'limit'],
    ['limit=-5', 'limit=-5', 'limit'],
    ['limit no entero (abc)', 'limit=abc', 'limit'],
    ['limit decimal', 'limit=1.5', 'limit'],
    ['limit vacío', 'limit=', 'limit'],
    ['limit repetido', 'limit=1&limit=2', 'limit'],
    ['cursor vacío', 'cursor=', 'cursor'],
    ['cursor de 513 caracteres', `cursor=${'a'.repeat(513)}`, 'cursor'],
    ['cursor con caracteres fuera de [A-Za-z0-9_-]', 'cursor=ab%20cd', 'cursor'],
    ['cursor con relleno =', 'cursor=abcd%3D%3D', 'cursor'],
    ['cursor con +', 'cursor=ab%2Bcd', 'cursor'],
    ['cursor repetido', 'cursor=abc&cursor=def', 'cursor'],
  ])('%s es 422 validation_failed con details[0].field y sin llamar a Go', async (_name, query, field) => {
    const res = await request(t.app).get(`/tasks?${query}`).set('Authorization', auth)

    expect(res.status).toBe(422)
    expect(res.body).toMatchObject({ code: 'validation_failed', message: 'datos inválidos', details: [{ field }] })
    expect(res.body.details[0].message).toEqual(expect.any(String))
    expect(res.headers['x-content-type-options']).toBe('nosniff')
    expect(t.go.requests).toHaveLength(0)
  })

  it('la validación de limit y cursor precede a la autenticación, como las demás entradas', async () => {
    const res = await request(t.app).get('/tasks?limit=0')
    expect(res.status).toBe(422)
    expect(t.go.requests).toHaveLength(0)
  })

  it('un parámetro desconocido (p. ej. userId, offset) es 400 invalid_request, no se reenvía ni se ignora', async () => {
    for (const query of ['userId=otro', 'offset=10', 'limit=5&sort=asc', 'limit=0&userId=otro', 'limit[]=5', 'cursor=abc&page=2']) {
      const res = await request(t.app).get(`/tasks?${query}`).set('Authorization', auth)
      expect(res.status, query).toBe(400)
      expect(res.body, query).toMatchObject({ code: 'invalid_request' })
    }
    expect(t.go.requests).toHaveLength(0)
  })

  it('un 422 de Go (cursor manipulado) es 422 validation_failed con los details de Go, no 502', async () => {
    const details = [{ field: 'cursor', message: 'cursor inválido' }]
    t.go.reply(() => ({ status: 422, body: { code: 'validation_failed', message: 'datos inválidos', details } }))
    const res = await request(t.app).get('/tasks').query({ cursor: 'AAAA' }).set('Authorization', auth)

    expect(res.status).toBe(422)
    expect(res.body).toEqual({ code: 'validation_failed', message: 'datos inválidos', details })
    expect(t.go.requests).toHaveLength(1)
  })

  it('un 500 de Go sigue siendo 500 internal_error genérico', async () => {
    t.go.reply(() => ({ status: 500, body: { code: 'internal_error', message: 'FAILED_PRECONDITION: the query requires an index' } }))
    const res = await request(t.app).get('/tasks').query({ limit: '5' }).set('Authorization', auth)

    expect(res.status).toBe(500)
    expect(res.body).toEqual({ code: 'internal_error', message: 'error interno' })
  })

  it.each([
    ['nextCursor vacío', { items: [], nextCursor: '' }],
    ['nextCursor null', { items: [], nextCursor: null }],
    ['nextCursor de más de 512 caracteres', { items: [], nextCursor: 'a'.repeat(513) }],
    ['campo extra junto a nextCursor', { items: [], nextCursor: 'abc', userId: 'otro' }],
  ])('respuesta de Go fuera de contrato (%s) es 502 y no se reenvía', async (_name, body) => {
    t.go.reply(() => ({ status: 200, body }))
    const res = await request(t.app).get('/tasks').set('Authorization', auth)

    expect(res.status).toBe(502)
    expect(res.body).toEqual({ code: 'upstream_unavailable', message: 'servicio no disponible' })
  })

  it('no registra el cursor ni lo devuelve en errores', async () => {
    t.logs.length = 0
    t.go.reply(() => ({ status: 200, body: { items: [], nextCursor: '' } }))
    const bad = await request(t.app).get('/tasks').query({ cursor: CURSOR }).set('Authorization', auth)
    const invalid = await request(t.app).get(`/tasks?cursor=${CURSOR}&limit=0`).set('Authorization', auth)

    expect(bad.text).not.toContain(CURSOR)
    expect(invalid.text).not.toContain(CURSOR)
    expect(t.logs.join('\n')).not.toContain(CURSOR)
  })
})

describe('mapeo de errores de Go a la API pública', () => {
  const errorFrom = (status: number, code: string, message: string) => () => ({ status, body: { code, message } })

  it('404 es idéntico para tarea inexistente y de otro usuario (código, mensaje, cuerpo y cabeceras)', async () => {
    t.go.reply(errorFrom(404, 'task_not_found', 'la tarea no existe'))
    const missing = await request(t.app).delete('/tasks/inexistente').set('Authorization', auth)
    t.go.reply(() => ({ status: 404, body: { code: 'task_not_found', message: 'la tarea pertenece a user-2' }, headers: { 'x-owner': 'user-2' } }))
    const foreign = await request(t.app).delete('/tasks/ajena').set('Authorization', auth)

    expect(missing.status).toBe(404)
    expect(missing.body).toEqual({ code: 'task_not_found', message: 'tarea no encontrada' })
    expect(foreign.status).toBe(missing.status)
    expect(foreign.text).toBe(missing.text)
    const strip = (headers: Record<string, unknown>) => Object.fromEntries(Object.entries(headers).filter(([name]) => name !== 'date'))
    expect(strip(foreign.headers)).toEqual(strip(missing.headers))
    expect(foreign.headers['x-owner']).toBeUndefined()
  })

  it('PATCH sobre una tarea inexistente o ajena también es el mismo 404', async () => {
    t.go.reply(errorFrom(404, 'task_not_found', 'a'))
    const a = await request(t.app).patch('/tasks/uno').set('Authorization', auth).send({ completed: true })
    t.go.reply(errorFrom(404, 'task_not_found', 'b'))
    const b = await request(t.app).patch('/tasks/dos').set('Authorization', auth).send({ completed: true })
    expect(a.text).toBe(b.text)
  })

  it('401 de Go es 401 con WWW-Authenticate: Bearer', async () => {
    t.go.reply(errorFrom(401, 'unauthorized', 'expirado en 2026'))
    const res = await request(t.app).get('/tasks').set('Authorization', auth)
    expect(res.status).toBe(401)
    expect(res.headers['www-authenticate']).toBe('Bearer')
    expect(res.body).toMatchObject({ code: 'unauthorized' })
  })

  it('400 de Go es 400 invalid_request', async () => {
    t.go.reply(errorFrom(400, 'invalid_request', 'campo desconocido: foo'))
    const res = await request(t.app).patch('/tasks/abc').set('Authorization', auth).send({ title: 'x' })
    expect(res.status).toBe(400)
    expect(res.body).toMatchObject({ code: 'invalid_request' })
  })

  it('500 de Go es 500 internal_error con mensaje genérico (sin filtrar detalles)', async () => {
    t.go.reply(errorFrom(500, 'internal_error', 'firestore: PERMISSION_DENIED projects/secret-project'))
    const res = await request(t.app).get('/tasks').set('Authorization', auth)
    expect(res.status).toBe(500)
    expect(res.body).toEqual({ code: 'internal_error', message: 'error interno' })
  })

  it('una respuesta de Go fuera de contrato es 502 upstream_unavailable y no se reenvía', async () => {
    t.go.reply(() => ({ status: 200, body: { items: [{ ...task, userId: 'otro-usuario' }] } }))
    const res = await request(t.app).get('/tasks').set('Authorization', auth)

    expect(res.status).toBe(502)
    expect(res.body).toEqual({ code: 'upstream_unavailable', message: 'servicio no disponible' })
    expect(res.text).not.toContain('otro-usuario')
  })

  it('Go inaccesible es 502 y Go lento es 504', async () => {
    const down = await buildTestApp({ TASKS_SERVICE_URL: 'http://127.0.0.1:1' })
    try {
      const { accessToken } = await down.signIn()
      const res = await request(down.app).get('/tasks').set('Authorization', `Bearer ${accessToken}`)
      expect(res.status).toBe(502)
      expect(res.body).toMatchObject({ code: 'upstream_unavailable' })
    } finally {
      await down.close()
    }

    t.go.reply(() => ({ status: 200, body: { items: [] }, delayMs: 1500 }))
    const slow = await request(t.app).get('/tasks').set('Authorization', auth)
    expect(slow.status).toBe(504)
    expect(slow.body).toEqual({ code: 'upstream_timeout', message: 'el servicio no respondió a tiempo' })
  })
})

describe('identidad de servicio hacia Go (GO_SERVICE_AUTH)', () => {
  it('con none (por defecto en local) no envía X-Serverless-Authorization', async () => {
    await request(t.app).get('/tasks').set('Authorization', auth).expect(200)

    expect(t.config.goServiceAuth).toBe('none')
    expect(t.serviceTokens.calls).toBe(0)
    expect(t.go.requests[0]!.headers['x-serverless-authorization']).toBeUndefined()
  })

  describe('con cloudrun-iam', () => {
    let iam: TestApp
    let userAuth: string
    beforeAll(async () => {
      iam = await buildTestApp({ GO_SERVICE_AUTH: 'cloudrun-iam' })
      userAuth = `Bearer ${(await iam.signIn()).accessToken}`
    })
    afterAll(() => iam.close())
    beforeEach(() => {
      iam.go.requests.length = 0
      iam.go.reply(conformant)
      iam.logs.length = 0
      iam.serviceTokens.failNext = false
    })

    it('cada operación lleva el ID token de servicio y el JWT del usuario intacto', async () => {
      await request(iam.app).get('/tasks').set('Authorization', userAuth).expect(200)
      await request(iam.app).post('/tasks').set('Authorization', userAuth).send({ title: 'x' }).expect(201)
      await request(iam.app).patch('/tasks/abc').set('Authorization', userAuth).send({ completed: true }).expect(200)
      await request(iam.app).delete('/tasks/abc').set('Authorization', userAuth).expect(204)

      expect(iam.go.requests).toHaveLength(4)
      for (const received of iam.go.requests) {
        expect(received.headers.authorization).toBe(userAuth)
        expect(received.headers['x-serverless-authorization']).toBe(`Bearer ${iam.serviceTokens.token}`)
      }
    })

    it('GET /tasks paginado lleva limit/cursor, el ID token de servicio y el JWT del usuario intacto', async () => {
      await request(iam.app).get('/tasks').query({ limit: '3', cursor: 'abc_-123' }).set('Authorization', userAuth).expect(200)

      expect(iam.go.requests[0]!.url).toBe('/tasks?limit=3&cursor=abc_-123')
      expect(iam.go.requests[0]!.headers.authorization).toBe(userAuth)
      expect(iam.go.requests[0]!.headers['x-serverless-authorization']).toBe(`Bearer ${iam.serviceTokens.token}`)
    })

    it('una petición de listado inválida (422) no obtiene ID token ni llama a Go', async () => {
      const before = iam.serviceTokens.calls
      await request(iam.app).get('/tasks?limit=0').set('Authorization', userAuth).expect(422)

      expect(iam.serviceTokens.calls).toBe(before)
      expect(iam.go.requests).toHaveLength(0)
    })

    it('ignora un X-Serverless-Authorization enviado por el cliente', async () => {
      await request(iam.app).get('/tasks').set('Authorization', userAuth).set('X-Serverless-Authorization', 'Bearer del-cliente').expect(200)
      expect(iam.go.requests[0]!.headers['x-serverless-authorization']).toBe(`Bearer ${iam.serviceTokens.token}`)
    })

    it('si el proveedor falla responde 502 upstream_unavailable, sin llamar a Go y sin filtrar el token', async () => {
      iam.serviceTokens.failNext = true
      const res = await request(iam.app).get('/tasks').set('Authorization', userAuth)

      expect(res.status).toBe(502)
      expect(res.body).toMatchObject({ code: 'upstream_unavailable' })
      expect(iam.go.requests).toHaveLength(0)
      expect(res.text).not.toContain(iam.serviceTokens.token)
      expect(JSON.stringify(res.headers)).not.toContain(iam.serviceTokens.token)
      expect(iam.logs.length).toBeGreaterThan(0)
      expect(iam.logs.join('\n')).not.toContain(iam.serviceTokens.token)
    })

    it('ni el cuerpo de un error de Go ni los registros contienen el ID token', async () => {
      iam.go.reply(() => ({ status: 500, body: { code: 'internal_error', message: 'fallo' } }))
      const res = await request(iam.app).get('/tasks').set('Authorization', userAuth)

      expect(res.status).toBe(500)
      expect(res.text).not.toContain(iam.serviceTokens.token)
      expect(iam.logs.join('\n')).not.toContain(iam.serviceTokens.token)
    })

    it('un 401 de Go (JWT del usuario inválido) sigue siendo 401 unauthorized', async () => {
      iam.go.reply(() => ({ status: 401, body: { code: 'unauthorized', message: 'token inválido' } }))
      const res = await request(iam.app).get('/tasks').set('Authorization', userAuth)
      expect(res.status).toBe(401)
      expect(res.body).toMatchObject({ code: 'unauthorized' })
    })
  })
})
