import { beforeAll, describe, expect, it } from 'vitest'
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type CryptoKey, type JWK } from 'jose'
import { createGoogleOidcClient, GoogleAuthError } from '../../src/modules/auth/google.js'

const CLIENT_ID = 'test-client-id.apps.googleusercontent.com'
const CLIENT_SECRET = 'test-client-secret'
const REDIRECT_URI = 'https://gateway.qa.example.com/auth/google/callback'
const T0 = new Date('2026-12-16T12:00:00Z')
const NONCE = 'nonce-de-prueba-1234567'

let googleKey: CryptoKey
let otherKey: CryptoKey
let jwks: JWK

beforeAll(async () => {
  const pair = await generateKeyPair('RS256')
  googleKey = pair.privateKey
  jwks = { ...(await exportJWK(pair.publicKey)), kid: 'google-1', alg: 'RS256', use: 'sig' }
  otherKey = (await generateKeyPair('RS256')).privateKey
})

async function idToken(overrides: Record<string, unknown> = {}, key: CryptoKey = googleKey): Promise<string> {
  const { iss = 'https://accounts.google.com', aud = CLIENT_ID, exp = Math.floor(T0.getTime() / 1000) + 3600, ...claims } = overrides
  return new SignJWT({
    sub: '112233445566778899001',
    email: 'ada@example.com',
    email_verified: true,
    name: 'Ada Lovelace',
    nonce: NONCE,
    ...claims,
  })
    .setProtectedHeader({ alg: 'RS256', kid: 'google-1' })
    .setIssuer(iss as string)
    .setAudience(aud as string)
    .setIssuedAt(Math.floor(T0.getTime() / 1000))
    .setExpirationTime(exp as number)
    .sign(key)
}

interface Call {
  url: string
  method?: string
  headers: Record<string, string>
  body: URLSearchParams
}

function clientWith(respond: (call: Call) => Response | Promise<Response>) {
  const calls: Call[] = []
  const fetchFn: typeof fetch = async (input, init) => {
    const call: Call = {
      url: String(input),
      method: init?.method,
      headers: Object.fromEntries(new Headers(init?.headers).entries()),
      body: new URLSearchParams(String(init?.body ?? '')),
    }
    calls.push(call)
    return respond(call)
  }
  const client = createGoogleOidcClient({
    clientId: CLIENT_ID,
    clientSecret: CLIENT_SECRET,
    redirectUri: REDIRECT_URI,
    fetch: fetchFn,
    keyResolver: createLocalJWKSet({ keys: [jwks] }),
    clock: () => T0,
  })
  return { client, calls }
}

const ok = (token: string) => new Response(JSON.stringify({ id_token: token, access_token: 'x', token_type: 'Bearer' }), { status: 200, headers: { 'content-type': 'application/json' } })

describe('authorizationUrl', () => {
  it('construye la URL de Google con code flow, scope openid email profile, state y nonce', () => {
    const { client } = clientWith(() => ok(''))
    const url = new URL(client.authorizationUrl({ state: 'estado-sellado', nonce: NONCE }))

    expect(url.origin + url.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth')
    expect(Object.fromEntries(url.searchParams)).toEqual({
      response_type: 'code',
      client_id: CLIENT_ID,
      redirect_uri: REDIRECT_URI,
      scope: 'openid email profile',
      state: 'estado-sellado',
      nonce: NONCE,
    })
  })

  it('no pide acceso offline (sin refresh token) y propaga prompt solo si se indica', () => {
    const { client } = clientWith(() => ok(''))
    const silent = new URL(client.authorizationUrl({ state: 's', nonce: NONCE, prompt: 'none' }))
    const picker = new URL(client.authorizationUrl({ state: 's', nonce: NONCE, prompt: 'select_account' }))

    expect(silent.searchParams.get('prompt')).toBe('none')
    expect(picker.searchParams.get('prompt')).toBe('select_account')
    expect(silent.searchParams.has('access_type')).toBe(false)
    expect(silent.searchParams.has('include_granted_scopes')).toBe(false)
  })
})

describe('exchangeCode', () => {
  it('canjea el code en el endpoint de token de Google con el secreto y devuelve la identidad', async () => {
    const { client, calls } = clientWith(async () => ok(await idToken()))
    const identity = await client.exchangeCode('4/0Abc', NONCE)

    expect(identity).toEqual({ sub: '112233445566778899001', email: 'ada@example.com', emailVerified: true, name: 'Ada Lovelace' })
    expect(calls).toHaveLength(1)
    expect(calls[0]!.url).toBe('https://oauth2.googleapis.com/token')
    expect(calls[0]!.method).toBe('POST')
    expect(calls[0]!.headers['content-type']).toContain('application/x-www-form-urlencoded')
    expect(Object.fromEntries(calls[0]!.body)).toEqual({
      grant_type: 'authorization_code',
      code: '4/0Abc',
      client_id: CLIENT_ID,
      client_secret: CLIENT_SECRET,
      redirect_uri: REDIRECT_URI,
    })
  })

  it('devuelve name indefinido si Google no lo da y emailVerified falso si no está verificado', async () => {
    const { client } = clientWith(async () => ok(await idToken({ name: undefined, email_verified: false })))
    expect(await client.exchangeCode('c', NONCE)).toMatchObject({ name: undefined, emailVerified: false })
  })

  it.each([
    ['firma de otra clave', () => idToken({}, otherKey)],
    ['issuer ajeno', () => idToken({ iss: 'https://evil.example.com' })],
    ['audiencia ajena', () => idToken({ aud: 'otro-client-id' })],
    ['nonce distinto', () => idToken({ nonce: 'otro-nonce' })],
    ['sin nonce', () => idToken({ nonce: undefined })],
    ['expirado', () => idToken({ exp: Math.floor(T0.getTime() / 1000) - 3600 })],
    ['sin sub', () => idToken({ sub: undefined })],
    ['sin email', () => idToken({ email: undefined })],
    // El sub es el id de users/{sub} en Firestore: Go (nota go-a-gateway-verificacion-jwt-go) rechaza estos valores.
    ['sub con barra', () => idToken({ sub: 'a/b' })],
    ['sub con espacios laterales', () => idToken({ sub: ' 1234 ' })],
    ['sub igual a .', () => idToken({ sub: '.' })],
    ['sub igual a ..', () => idToken({ sub: '..' })],
    ['sub reservado __x__', () => idToken({ sub: '__id__' })],
    ['sub de más de 255 caracteres', () => idToken({ sub: '1'.repeat(256) })],
  ])('rechaza un id_token inválido: %s', async (_name, build) => {
    const token = await build()
    const { client } = clientWith(() => ok(token))
    await expect(client.exchangeCode('c', NONCE)).rejects.toBeInstanceOf(GoogleAuthError)
  })

  it('acepta el issuer sin esquema que Google también usa', async () => {
    const { client } = clientWith(async () => ok(await idToken({ iss: 'accounts.google.com' })))
    await expect(client.exchangeCode('c', NONCE)).resolves.toMatchObject({ sub: '112233445566778899001' })
  })

  it('falla ante errores HTTP, cuerpo sin id_token o fallo de red, sin filtrar el secreto', async () => {
    const failures: (() => Response | Promise<Response>)[] = [
      () => new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 400 }),
      () => new Response('<html>502</html>', { status: 502 }),
      () => new Response(JSON.stringify({ access_token: 'x' }), { status: 200 }),
      () => new Response('no es json', { status: 200 }),
      () => {
        throw new TypeError('fetch failed')
      },
    ]
    for (const failure of failures) {
      const { client } = clientWith(failure)
      const error = await client.exchangeCode('c', NONCE).catch((e: unknown) => e)
      expect(error).toBeInstanceOf(GoogleAuthError)
      expect(String((error as Error).message)).not.toContain(CLIENT_SECRET)
    }
  })
})
