import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import request from 'supertest'
import { buildTestApp, SPA_ORIGIN, type TestApp } from '../helpers/app.js'

let t: TestApp
beforeAll(async () => {
  t = await buildTestApp()
})
afterAll(() => t.close())

const CHALLENGE = 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM'
const SPA_STATE = 'x7Qe2mLw9RtP4kZs1VbNc8Ya'
const login = { code_challenge: CHALLENGE, code_challenge_method: 'S256', state: SPA_STATE }
const fragment = (location: string) => new URLSearchParams(new URL(location).hash.slice(1))

describe('GET /auth/google', () => {
  it('redirige 302 a Google con el state sellado y sin cache', async () => {
    const res = await request(t.app).get('/auth/google').query(login)

    expect(res.status).toBe(302)
    expect(res.headers['cache-control']).toBe('no-store')
    expect(res.text).toBe('')
    const location = new URL(res.headers.location as string)
    expect(location.origin).toBe('https://accounts.google.com')
    expect(location.searchParams.get('state')).toBe(t.google.lastAuthorization?.state)
    expect(location.searchParams.get('state')).not.toContain(SPA_STATE)
  })

  it('propaga prompt=none para el re-login silencioso', async () => {
    const res = await request(t.app).get('/auth/google').query({ ...login, prompt: 'none' })
    expect(new URL(res.headers.location as string).searchParams.get('prompt')).toBe('none')
  })

  it.each([
    ['code_challenge_method plain', { ...login, code_challenge_method: 'plain' }],
    ['code_challenge corto', { ...login, code_challenge: 'corto' }],
    ['state ausente', { code_challenge: CHALLENGE, code_challenge_method: 'S256' }],
    ['redirect_uri en la query (open redirect)', { ...login, redirect_uri: 'https://evil.example.com' }],
    ['prompt desconocido', { ...login, prompt: 'consent' }],
  ])('rechaza con 400 invalid_request: %s', async (_name, query) => {
    const res = await request(t.app).get('/auth/google').query(query)
    expect(res.status).toBe(400)
    expect(res.body).toMatchObject({ code: 'invalid_request' })
    expect(res.headers.location).toBeUndefined()
  })
})

describe('GET /auth/google/callback', () => {
  const start = async () => {
    await request(t.app).get('/auth/google').query(login)
    return t.google.lastAuthorization!.state
  }

  it('redirige al SPA con #code y #state en el fragmento, sin query ni JWT', async () => {
    const state = await start()
    const res = await request(t.app).get('/auth/google/callback').query({ state, code: '4/0Abc', scope: 'email', authuser: '0' })

    expect(res.status).toBe(302)
    const location = res.headers.location as string
    expect(location.startsWith(`${t.config.spaCallbackUrl}#`)).toBe(true)
    expect(new URL(location).search).toBe('')
    expect(new URL(location).pathname).toBe('/auth/callback')
    expect([...fragment(location).keys()].sort()).toEqual(['code', 'state'])
    expect(fragment(location).get('state')).toBe(SPA_STATE)
    expect(fragment(location).get('code')).not.toMatch(/^[\w-]+\.[\w-]+\.[\w-]+$/)
    expect(res.headers['cache-control']).toBe('no-store')
  })

  it('un error de Google con state válido vuelve al SPA como #error', async () => {
    const state = await start()
    const res = await request(t.app).get('/auth/google/callback').query({ state, error: 'login_required' })

    expect(res.status).toBe(302)
    expect(fragment(res.headers.location as string).get('error')).toBe('login_required')
    expect(fragment(res.headers.location as string).get('state')).toBe(SPA_STATE)
  })

  it('un fallo de Google al canjear vuelve como #error=server_error', async () => {
    const state = await start()
    t.google.failExchange = true
    try {
      const res = await request(t.app).get('/auth/google/callback').query({ state, code: 'c' })
      expect(fragment(res.headers.location as string).get('error')).toBe('server_error')
    } finally {
      t.google.failExchange = false
    }
  })

  it.each([
    ['sin state', {}],
    ['state manipulado', { state: 'abc.def.ghi', code: 'c' }],
    ['state con caracteres inválidos', { state: 'a b', code: 'c' }],
  ])('%s responde 400 invalid_request sin redirigir', async (_name, query) => {
    const res = await request(t.app).get('/auth/google/callback').query(query)
    expect(res.status).toBe(400)
    expect(res.body).toMatchObject({ code: 'invalid_request' })
    expect(res.headers.location).toBeUndefined()
  })
})

describe('POST /auth/token', () => {
  it('canjea el código y devuelve el JWT solo en el cuerpo, sin cachear', async () => {
    const { code, verifier } = await t.signIn()
    const res = await request(t.app).post('/auth/token').send({ code, code_verifier: verifier })

    expect(res.status).toBe(200)
    expect(res.headers['cache-control']).toBe('no-store')
    expect(res.headers['content-type']).toMatch(/^application\/json; charset=utf-8$/)
    expect(res.body).toEqual({ access_token: expect.stringMatching(/^[\w-]+\.[\w-]+\.[\w-]+$/), token_type: 'Bearer', expires_in: 900 })
    const jwt = (res.body as { access_token: string }).access_token
    expect(JSON.stringify(res.headers)).not.toContain(jwt)
  })

  it('el código es reutilizable dentro de sus 60 s con el mismo code_verifier', async () => {
    const { code, verifier } = await t.signIn()
    const first = await request(t.app).post('/auth/token').send({ code, code_verifier: verifier })
    const second = await request(t.app).post('/auth/token').send({ code, code_verifier: verifier })

    expect([first.status, second.status]).toEqual([200, 200])
  })

  it('un canje fallido es 400 invalid_grant, idéntico sin importar el motivo', async () => {
    const { code, verifier } = await t.signIn()
    const wrongVerifier = await request(t.app).post('/auth/token').send({ code, code_verifier: 'x'.repeat(43) })
    const tampered = await request(t.app).post('/auth/token').send({ code: `${code}x`, code_verifier: verifier })
    const garbage = await request(t.app).post('/auth/token').send({ code: 'a.b.c', code_verifier: verifier })

    for (const res of [wrongVerifier, tampered, garbage]) {
      expect(res.status).toBe(400)
      expect(res.body).toEqual({ code: 'invalid_grant', message: 'código inválido o caducado' })
    }
  })

  it('un código caducado (> 60 s) es invalid_grant', async () => {
    let now = new Date('2026-12-16T12:00:00Z')
    const aged = await buildTestApp({}, () => now)
    try {
      const { code, verifier } = await aged.signIn()
      now = new Date(now.getTime() + 61_000)
      const res = await request(aged.app).post('/auth/token').send({ code, code_verifier: verifier })
      expect(res.status).toBe(400)
      expect(res.body).toMatchObject({ code: 'invalid_grant' })
    } finally {
      await aged.close()
    }
  })

  it.each([
    ['sin code_verifier', { code: 'a.b.c' }],
    ['campo desconocido', { code: 'a.b.c', code_verifier: 'x'.repeat(43), refresh: true }],
    ['code_verifier demasiado corto', { code: 'a.b.c', code_verifier: 'corto' }],
    ['tipos equivocados', { code: 1, code_verifier: 2 }],
  ])('rechaza con 400 invalid_request: %s', async (_name, body) => {
    const res = await request(t.app).post('/auth/token').send(body)
    expect(res.status).toBe(400)
    expect(res.body).toMatchObject({ code: 'invalid_request' })
  })

  it('JSON inválido o Content-Type distinto de JSON es 400 invalid_request', async () => {
    const broken = await request(t.app).post('/auth/token').set('Content-Type', 'application/json').send('{"code":')
    const plain = await request(t.app).post('/auth/token').set('Content-Type', 'text/plain').send('code=x')

    expect(broken.status).toBe(400)
    expect(broken.body).toMatchObject({ code: 'invalid_request' })
    expect(plain.status).toBe(400)
  })

  it('un cuerpo de más de 16 KiB es 413 payload_too_large', async () => {
    const res = await request(t.app).post('/auth/token').send({ code: 'a'.repeat(17 * 1024), code_verifier: 'x'.repeat(43) })
    expect(res.status).toBe(413)
    expect(res.body).toMatchObject({ code: 'payload_too_large' })
  })
})

describe('GET /.well-known/jwks.json', () => {
  it('publica solo claves públicas ES256 con cache pública de 5 minutos', async () => {
    const res = await request(t.app).get('/.well-known/jwks.json')

    expect(res.status).toBe(200)
    expect(res.headers['cache-control']).toBe('public, max-age=300')
    const body = res.body as { keys: Record<string, string>[] }
    expect(body.keys).toHaveLength(1)
    expect(body.keys[0]).toMatchObject({ kty: 'EC', crv: 'P-256', alg: 'ES256', use: 'sig' })
    expect(res.text).not.toContain('"d"')
  })

  it('no exige autenticación ni cookies y es accesible desde cualquier cliente', async () => {
    expect((await request(t.app).get('/.well-known/jwks.json').set('Authorization', 'Bearer basura')).status).toBe(200)
  })
})

describe('GET /me', () => {
  it('devuelve solo name y email del JWT, sin cachear', async () => {
    const { accessToken } = await t.signIn()
    const res = await request(t.app).get('/me').set('Authorization', `Bearer ${accessToken}`)

    expect(res.status).toBe(200)
    expect(res.body).toEqual({ name: 'Ada Lovelace', email: 'ada@example.com' })
    expect(res.headers['cache-control']).toBe('no-store')
  })

  it('acepta el esquema Bearer sin distinguir mayúsculas (RFC 7235)', async () => {
    const { accessToken } = await t.signIn()
    expect((await request(t.app).get('/me').set('Authorization', `bearer ${accessToken}`)).status).toBe(200)
  })

  it.each([
    ['sin Authorization', undefined],
    ['esquema Basic', 'Basic abc'],
    ['Bearer vacío', 'Bearer '],
    ['token basura', 'Bearer no-es-un-jwt'],
  ])('responde 401 con WWW-Authenticate: Bearer: %s', async (_name, header) => {
    const req = request(t.app).get('/me')
    const res = await (header === undefined ? req : req.set('Authorization', header))

    expect(res.status).toBe(401)
    expect(res.headers['www-authenticate']).toBe('Bearer')
    expect(res.body).toMatchObject({ code: 'unauthorized' })
  })

  it('una cookie no sustituye al Authorization: no hay sesión por cookie', async () => {
    const { accessToken } = await t.signIn()
    const res = await request(t.app).get('/me').set('Cookie', `access_token=${accessToken}; session=${accessToken}`)
    expect(res.status).toBe(401)
  })

  it('un JWT de otra audiencia (otro ambiente) es 401', async () => {
    const other = await buildTestApp({ APP_ENV: 'qa', JWT_AUDIENCE: 'todo-list-api-qa', JWT_SIGNING_KEY: t.config.signingKeyPem })
    try {
      const { accessToken } = await other.signIn()
      const res = await request(t.app).get('/me').set('Authorization', `Bearer ${accessToken}`)
      expect(res.status).toBe(401)
    } finally {
      await other.close()
    }
  })
})

describe('CORS del SPA', () => {
  it('el preflight permite solo el origen exacto, los métodos y cabeceras del contrato, sin credentials', async () => {
    const res = await request(t.app)
      .options('/tasks')
      .set('Origin', SPA_ORIGIN)
      .set('Access-Control-Request-Method', 'PATCH')
      .set('Access-Control-Request-Headers', 'authorization,content-type')

    expect(res.status).toBe(204)
    expect(res.headers['access-control-allow-origin']).toBe(SPA_ORIGIN)
    expect(res.headers['access-control-allow-methods']).toBe('GET,POST,PATCH,DELETE')
    expect(res.headers['access-control-allow-headers']).toBe('Authorization,Content-Type')
    expect(res.headers['access-control-allow-credentials']).toBeUndefined()
    expect(res.headers.vary).toContain('Origin')
  })

  it('no concede nada a otros orígenes ni usa comodines', async () => {
    const res = await request(t.app).options('/tasks').set('Origin', 'https://evil.example.com').set('Access-Control-Request-Method', 'GET')
    expect(res.headers['access-control-allow-origin']).toBeUndefined()

    const simple = await request(t.app).get('/.well-known/jwks.json').set('Origin', 'https://evil.example.com')
    expect(simple.headers['access-control-allow-origin']).toBeUndefined()
    const own = await request(t.app).get('/.well-known/jwks.json').set('Origin', SPA_ORIGIN)
    expect(own.headers['access-control-allow-origin']).toBe(SPA_ORIGIN)
    expect(own.headers['access-control-allow-origin']).not.toBe('*')
  })
})
