import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { loadConfig } from '../../src/config.js'
import { createAuthService, InvalidGrantError, InvalidStateError } from '../../src/modules/auth/service.js'
import { GoogleAuthError, type GoogleIdentity, type GoogleOidcClient } from '../../src/modules/auth/google.js'
import { createKeyStore } from '../../src/modules/auth/keys.js'
import { createSealer } from '../../src/modules/auth/sealer.js'
import { createTokenService } from '../../src/modules/auth/tokens.js'
import { testEnv } from '../helpers/env.js'

const T0 = new Date('2026-12-16T12:00:00Z')
const VERIFIER = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk'
const CHALLENGE = createHash('sha256').update(VERIFIER).digest('base64url')
const SPA_STATE = 'x7Qe2mLw9RtP4kZs1VbNc8Ya'
const identity: GoogleIdentity = { sub: '112233445566778899001', email: 'ada@example.com', emailVerified: true, name: 'Ada Lovelace' }

async function setup(google?: Partial<GoogleOidcClient>) {
  const config = loadConfig(await testEnv())
  let now = T0
  const clock = () => now
  const keys = createKeyStore(config)
  const sealer = createSealer({ keys, clock })
  const tokens = createTokenService({ keys, issuer: config.jwtIssuer, audience: config.jwtAudience, clock })
  const seen: { state?: string; nonce?: string; prompt?: string; codes: string[] } = { codes: [] }
  const client: GoogleOidcClient = {
    authorizationUrl: ({ state, nonce, prompt }) => {
      Object.assign(seen, { state, nonce, prompt })
      return `https://accounts.google.com/o/oauth2/v2/auth?state=${state}&nonce=${nonce}`
    },
    exchangeCode: async (code) => {
      seen.codes.push(code)
      return identity
    },
    ...google,
  }
  const service = createAuthService({ google: client, sealer, tokens, spaCallbackUrl: config.spaCallbackUrl, clock })
  return { service, sealer, tokens, seen, config, advance: (s: number) => (now = new Date(now.getTime() + s * 1000)) }
}

const fragmentOf = (location: string) => new URLSearchParams(new URL(location).hash.slice(1))

describe('startLogin', () => {
  it('devuelve la URL de Google con un state sellado que lleva el state del SPA, el challenge y el nonce', async () => {
    const { service, sealer, seen } = await setup()
    const url = await service.startLogin({ codeChallenge: CHALLENGE, state: SPA_STATE })

    expect(url).toContain('accounts.google.com')
    expect(seen.state).toMatch(/^[A-Za-z0-9._-]+$/)
    expect(seen.nonce).toMatch(/^[A-Za-z0-9_-]{22,}$/)
    expect(await sealer.open(seen.state!, 'state')).toMatchObject({ s: SPA_STATE, cc: CHALLENGE, n: seen.nonce })
  })

  it('propaga prompt y usa un nonce distinto en cada login', async () => {
    const { service, seen } = await setup()
    await service.startLogin({ codeChallenge: CHALLENGE, state: SPA_STATE, prompt: 'none' })
    const first = seen.nonce
    await service.startLogin({ codeChallenge: CHALLENGE, state: SPA_STATE })

    expect(seen.prompt).toBeUndefined()
    expect(seen.nonce).not.toBe(first)
  })
})

describe('handleCallback', () => {
  async function login(ctx: Awaited<ReturnType<typeof setup>>) {
    await ctx.service.startLogin({ codeChallenge: CHALLENGE, state: SPA_STATE })
    return ctx.seen.state!
  }

  it('redirige al SPA con #code y #state en el fragmento y nunca con un JWT ni query', async () => {
    const ctx = await setup()
    const state = await login(ctx)
    const location = await ctx.service.handleCallback({ state, code: '4/0Abc' })
    const url = new URL(location)

    expect(`${url.origin}${url.pathname}`).toBe(ctx.config.spaCallbackUrl)
    expect(url.search).toBe('')
    expect([...fragmentOf(location).keys()].sort()).toEqual(['code', 'state'])
    expect(fragmentOf(location).get('state')).toBe(SPA_STATE)
    expect(fragmentOf(location).get('code')).not.toMatch(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/)
    expect(ctx.seen.codes).toEqual(['4/0Abc'])
  })

  it('el código lleva la identidad y el challenge, y vale 60 s', async () => {
    const ctx = await setup()
    const location = await ctx.service.handleCallback({ state: await login(ctx), code: '4/0Abc' })
    const code = fragmentOf(location).get('code')!

    expect(await ctx.sealer.open(code, 'code')).toMatchObject({ sub: identity.sub, name: identity.name, email: identity.email, cc: CHALLENGE, exp: Math.floor(T0.getTime() / 1000) + 60 })
  })

  it('usa la parte local del correo cuando Google no da nombre', async () => {
    const ctx = await setup({ exchangeCode: async () => ({ ...identity, name: undefined }) })
    const code = fragmentOf(await ctx.service.handleCallback({ state: await login(ctx), code: 'c' })).get('code')!
    expect(await ctx.sealer.open(code, 'code')).toMatchObject({ name: 'ada' })
  })

  it.each([
    ['access_denied', 'access_denied'],
    ['login_required', 'login_required'],
    ['interaction_required', 'login_required'],
    ['consent_required', 'login_required'],
    ['account_selection_required', 'login_required'],
    ['temporarily_unavailable', 'server_error'],
    ['loquesea', 'server_error'],
  ])('error de Google %s se informa como #error=%s con el state del SPA', async (google, expected) => {
    const ctx = await setup()
    const location = await ctx.service.handleCallback({ state: await login(ctx), error: google })

    expect(fragmentOf(location).get('error')).toBe(expected)
    expect(fragmentOf(location).get('state')).toBe(SPA_STATE)
    expect(fragmentOf(location).has('code')).toBe(false)
    expect(ctx.seen.codes).toEqual([])
  })

  it('sin code ni error, o si Google falla al canjear, informa server_error', async () => {
    const ctx = await setup()
    const state = await login(ctx)
    expect(fragmentOf(await ctx.service.handleCallback({ state })).get('error')).toBe('server_error')

    const failing = await setup({
      exchangeCode: async () => {
        throw new GoogleAuthError('exchange_failed')
      },
    })
    expect(fragmentOf(await failing.service.handleCallback({ state: await login(failing), code: 'c' })).get('error')).toBe('server_error')
  })

  it('un correo no verificado es access_denied', async () => {
    const ctx = await setup({ exchangeCode: async () => ({ ...identity, emailVerified: false }) })
    expect(fragmentOf(await ctx.service.handleCallback({ state: await login(ctx), code: 'c' })).get('error')).toBe('access_denied')
  })

  it('un state inválido, manipulado, caducado o de otro propósito lanza InvalidStateError (sin redirigir)', async () => {
    const ctx = await setup()
    const state = await login(ctx)
    const code = fragmentOf(await ctx.service.handleCallback({ state, code: 'c' })).get('code')!

    await expect(ctx.service.handleCallback({ state: `${state}x`, code: 'c' })).rejects.toBeInstanceOf(InvalidStateError)
    await expect(ctx.service.handleCallback({ state: code, code: 'c' })).rejects.toBeInstanceOf(InvalidStateError)
    await expect(ctx.service.handleCallback({ state: 'a.b.c', code: 'c' })).rejects.toBeInstanceOf(InvalidStateError)
    ctx.advance(601)
    await expect(ctx.service.handleCallback({ state, code: 'c' })).rejects.toBeInstanceOf(InvalidStateError)
  })
})

describe('exchangeToken', () => {
  async function codeFor(ctx: Awaited<ReturnType<typeof setup>>): Promise<string> {
    await ctx.service.startLogin({ codeChallenge: CHALLENGE, state: SPA_STATE })
    return fragmentOf(await ctx.service.handleCallback({ state: ctx.seen.state!, code: 'c' })).get('code')!
  }

  it('canjea el código con su code_verifier y emite un JWT verificable con la identidad de Google', async () => {
    const ctx = await setup()
    const result = await ctx.service.exchangeToken({ code: await codeFor(ctx), codeVerifier: VERIFIER })

    expect(result.expiresIn).toBe(900)
    expect(await ctx.tokens.verify(result.accessToken)).toEqual({ sub: identity.sub, name: identity.name, email: identity.email })
  })

  it('el código es reutilizable dentro de sus 60 s siempre con el code_verifier', async () => {
    const ctx = await setup()
    const code = await codeFor(ctx)
    const first = await ctx.service.exchangeToken({ code, codeVerifier: VERIFIER })
    ctx.advance(30)
    const second = await ctx.service.exchangeToken({ code, codeVerifier: VERIFIER })

    expect(second.accessToken).not.toBe(first.accessToken)
  })

  it('un code_verifier que no corresponde es invalid_grant', async () => {
    const ctx = await setup()
    const code = await codeFor(ctx)
    await expect(ctx.service.exchangeToken({ code, codeVerifier: 'x'.repeat(43) })).rejects.toBeInstanceOf(InvalidGrantError)
  })

  it('un código caducado, manipulado o ajeno es invalid_grant', async () => {
    const ctx = await setup()
    const code = await codeFor(ctx)

    await expect(ctx.service.exchangeToken({ code: `${code}x`, codeVerifier: VERIFIER })).rejects.toBeInstanceOf(InvalidGrantError)
    await expect(ctx.service.exchangeToken({ code: 'a.b.c', codeVerifier: VERIFIER })).rejects.toBeInstanceOf(InvalidGrantError)
    await expect(ctx.service.exchangeToken({ code: ctx.seen.state!, codeVerifier: VERIFIER })).rejects.toBeInstanceOf(InvalidGrantError)
    ctx.advance(61)
    await expect(ctx.service.exchangeToken({ code, codeVerifier: VERIFIER })).rejects.toBeInstanceOf(InvalidGrantError)
  })
})
