import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import request, { type Response } from 'supertest'
import { buildTestApp, SPA_ORIGIN, type TestApp } from '../helpers/app.js'

// RNF-05: pruebas de seguridad obligatorias del gateway.

let t: TestApp
let auth: string
beforeAll(async () => {
  t = await buildTestApp()
  auth = `Bearer ${(await t.signIn()).accessToken}`
  t.go.reply((r) => {
    if (r.method === 'DELETE') return { status: 204 }
    if (r.method === 'POST') return { status: 201, body: { id: 'a', title: 'x', completed: false, createdAt: '2026-12-16T09:00:00Z', updatedAt: '2026-12-16T09:00:00Z' } }
    return { status: 200, body: { items: [] } }
  })
})
afterAll(() => t.close())

const CHALLENGE = 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM'
const STATE = 'x7Qe2mLw9RtP4kZs1VbNc8Ya'
const JWT_SHAPE = /eyJ[\w-]+\.[\w-]+\.[\w-]+/

/** Una petición por cada ruta y por cada tipo de respuesta (éxito, redirección y cada error). */
async function everyResponse(): Promise<[string, Response][]> {
  await request(t.app).get('/auth/google').query({ code_challenge: CHALLENGE, code_challenge_method: 'S256', state: STATE })
  const goodState = t.google.lastAuthorization!.state
  const { code, verifier } = await t.signIn()
  const origin = { Origin: SPA_ORIGIN }
  const entries: [string, () => Promise<Response>][] = [
    ['GET /auth/google 302', () => request(t.app).get('/auth/google').query({ code_challenge: CHALLENGE, code_challenge_method: 'S256', state: STATE })],
    ['GET /auth/google 400', () => request(t.app).get('/auth/google')],
    ['GET /auth/google/callback 302 code', () => request(t.app).get('/auth/google/callback').query({ state: goodState, code: 'c' })],
    ['GET /auth/google/callback 302 error', () => request(t.app).get('/auth/google/callback').query({ state: goodState, error: 'access_denied' })],
    ['GET /auth/google/callback 400', () => request(t.app).get('/auth/google/callback').query({ state: 'x' })],
    ['POST /auth/token 200', () => request(t.app).post('/auth/token').send({ code, code_verifier: verifier })],
    ['POST /auth/token 400 grant', () => request(t.app).post('/auth/token').send({ code: 'a.b.c', code_verifier: verifier })],
    ['POST /auth/token 400 request', () => request(t.app).post('/auth/token').send({})],
    ['POST /auth/token 413', () => request(t.app).post('/auth/token').send({ code: 'a'.repeat(20_000), code_verifier: verifier })],
    ['GET /.well-known/jwks.json 200', () => request(t.app).get('/.well-known/jwks.json')],
    ['GET /me 200', () => request(t.app).get('/me').set('Authorization', auth).set(origin)],
    ['GET /me 401', () => request(t.app).get('/me')],
    ['GET /tasks 200', () => request(t.app).get('/tasks').set('Authorization', auth).set(origin)],
    ['GET /tasks 401', () => request(t.app).get('/tasks')],
    ['POST /tasks 201', () => request(t.app).post('/tasks').set('Authorization', auth).send({ title: 'x' })],
    ['POST /tasks 400', () => request(t.app).post('/tasks').set('Authorization', auth).send({ title: 5 })],
    ['POST /tasks 422', () => request(t.app).post('/tasks').set('Authorization', auth).send({ title: '' })],
    ['PATCH /tasks/x 400 id', () => request(t.app).patch('/tasks/con%20espacio').set('Authorization', auth).send({})],
    ['DELETE /tasks/x 204', () => request(t.app).delete('/tasks/abc').set('Authorization', auth)],
    ['OPTIONS /tasks preflight', () => request(t.app).options('/tasks').set(origin).set('Access-Control-Request-Method', 'GET')],
    ['GET /no-existe 404', () => request(t.app).get('/no-existe')],
    ['POST /me 404', () => request(t.app).post('/me')],
    ['GET /docs/inexistente', () => request(t.app).get('/docs/inexistente')],
  ]
  return Promise.all(entries.map(async ([name, send]) => [name, await send()] as [string, Response]))
}

describe('RNF-05: ninguna respuesta lleva Set-Cookie', () => {
  it('en ninguna ruta ni tipo de respuesta, aunque el cliente envíe cookies', async () => {
    const responses = await everyResponse()
    expect(responses.length).toBeGreaterThan(20)
    for (const [name, res] of responses) {
      expect(res.headers['set-cookie'], name).toBeUndefined()
    }
    const withCookie = await request(t.app).get('/me').set('Cookie', 'a=b').set('Authorization', auth)
    expect(withCookie.headers['set-cookie']).toBeUndefined()
  })
})

describe('RNF-05: cabeceras de helmet y nosniff en todas las respuestas', () => {
  it('X-Content-Type-Options: nosniff, CSP estricta y el resto de cabeceras de helmet', async () => {
    for (const [name, res] of await everyResponse()) {
      expect(res.headers['x-content-type-options'], name).toBe('nosniff')
      expect(res.headers['content-security-policy'], name).toContain("default-src 'none'")
      expect(res.headers['content-security-policy'], name).toContain("frame-ancestors 'none'")
      expect(res.headers['strict-transport-security'], name).toBeDefined()
      expect(res.headers['referrer-policy'], name).toBe('no-referrer')
      expect(res.headers['x-powered-by'], name).toBeUndefined()
    }
  })

  it('las respuestas con datos o tokens no se cachean (salvo el JWKS público)', async () => {
    for (const [name, res] of await everyResponse()) {
      if (name.includes('jwks')) expect(res.headers['cache-control'], name).toBe('public, max-age=300')
      else expect(res.headers['cache-control'], name).toBe('no-store')
    }
  })
})

describe('RNF-05: entradas inválidas rechazadas por el contrato', () => {
  it('cada rechazo usa el esquema Error con un code del contrato', async () => {
    const valid = ['invalid_request', 'invalid_grant', 'unauthorized', 'task_not_found', 'validation_failed', 'payload_too_large', 'upstream_unavailable', 'upstream_timeout', 'internal_error']
    for (const [name, res] of await everyResponse()) {
      if (res.status >= 400) {
        const body = res.body as { code: string; message: string }
        expect(valid, name).toContain(body.code)
        expect(typeof body.message, name).toBe('string')
      }
    }
  })
})

describe('RNF-05: el JWT nunca aparece en una URL', () => {
  it('ni en la redirección a Google, ni en el Location del callback, ni en ninguna cabecera', async () => {
    const { accessToken } = await t.signIn()
    const responses = await everyResponse()
    const callback = await request(t.app).get('/auth/google/callback').query({ state: t.google.lastAuthorization!.state, code: 'c' })

    for (const [name, res] of [...responses, ['callback', callback] as [string, Response]]) {
      const location = res.headers.location
      if (location) {
        expect(location, name).not.toContain(accessToken)
        expect(location, name).not.toMatch(JWT_SHAPE)
      }
      expect(JSON.stringify(res.headers), name).not.toMatch(JWT_SHAPE)
    }
    // El código de canje viaja en el fragmento, no en la query, y no es el JWT de acceso.
    const location = callback.headers.location as string
    expect(new URL(location).search).toBe('')
    expect(location).toContain('#code=')
  })

  it('el JWT solo viaja en el cuerpo de POST /auth/token', async () => {
    const { verifier, code } = await t.signIn()
    const res = await request(t.app).post('/auth/token').send({ code, code_verifier: verifier })
    const token = (res.body as { access_token: string }).access_token

    expect(JSON.stringify(res.headers)).not.toContain(token)
    expect(res.headers.location).toBeUndefined()
  })
})

describe('RNF-05: 404 idéntico para tarea inexistente y ajena', () => {
  it('Go distingue los casos en su mensaje; el gateway no', async () => {
    t.go.reply((r) => ({ status: 404, body: { code: 'task_not_found', message: `no existe ${r.url}` } }))
    const a = await request(t.app).delete('/tasks/aaa').set('Authorization', auth)
    const b = await request(t.app).delete('/tasks/bbb').set('Authorization', auth)
    expect(a.status).toBe(404)
    expect(a.text).toBe(b.text)
  })
})
