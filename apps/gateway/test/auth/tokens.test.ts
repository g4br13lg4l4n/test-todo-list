import { generateKeyPairSync } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { SignJWT, decodeJwt, decodeProtectedHeader } from 'jose'
import { loadConfig } from '../../src/config.js'
import { createKeyStore } from '../../src/modules/auth/keys.js'
import { createTokenService, InvalidTokenError } from '../../src/modules/auth/tokens.js'
import { testEnv } from '../helpers/env.js'

const T0 = new Date('2026-12-16T12:00:00Z')
const user = { sub: '112233445566778899001', name: 'Ada Lovelace', email: 'ada@example.com' }

async function setup(overrides: Record<string, string | undefined> = {}) {
  const config = loadConfig(await testEnv(overrides))
  let now = T0
  const keys = createKeyStore(config)
  const tokens = createTokenService({ keys, issuer: config.jwtIssuer, audience: config.jwtAudience, clock: () => now })
  return { config, keys, tokens, advance: (seconds: number) => (now = new Date(now.getTime() + seconds * 1000)) }
}

describe('emisión del JWT de acceso', () => {
  it('firma ES256 con typ JWT y el kid de la clave publicada', async () => {
    const { tokens, keys } = await setup()
    const { accessToken } = await tokens.issue(user)

    expect(decodeProtectedHeader(accessToken)).toEqual({ alg: 'ES256', typ: 'JWT', kid: keys.signingKid })
  })

  it('incluye iss, aud, sub, iat, exp = iat + 900, jti UUID y solo name y email de perfil', async () => {
    const { tokens, config } = await setup()
    const { accessToken, expiresIn } = await tokens.issue(user)
    const claims = decodeJwt(accessToken)

    expect(expiresIn).toBe(900)
    expect(claims).toEqual({
      iss: config.jwtIssuer,
      aud: config.jwtAudience,
      sub: user.sub,
      name: user.name,
      email: user.email,
      iat: Math.floor(T0.getTime() / 1000),
      exp: Math.floor(T0.getTime() / 1000) + 900,
      jti: expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/),
    })
  })

  it('genera un jti distinto por token', async () => {
    const { tokens } = await setup()
    const a = decodeJwt((await tokens.issue(user)).accessToken).jti
    const b = decodeJwt((await tokens.issue(user)).accessToken).jti
    expect(a).not.toBe(b)
  })

  it('el access_token cumple el patrón de TokenResponse del contrato', async () => {
    const { tokens } = await setup()
    const { accessToken } = await tokens.issue(user)
    expect(accessToken).toMatch(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/)
    expect(accessToken.length).toBeLessThanOrEqual(4096)
  })
})

describe('verificación del JWT de acceso (GET /me)', () => {
  it('acepta un token propio vigente y devuelve sub, name y email', async () => {
    const { tokens } = await setup()
    const { accessToken } = await tokens.issue(user)
    expect(await tokens.verify(accessToken)).toEqual(user)
  })

  it('rechaza un token expirado', async () => {
    const { tokens, advance } = await setup()
    const { accessToken } = await tokens.issue(user)
    advance(901 + 10)
    await expect(tokens.verify(accessToken)).rejects.toBeInstanceOf(InvalidTokenError)
  })

  it('sigue aceptando un token firmado con una clave anterior que aún se publica', async () => {
    const old = await setup({ JWT_SIGNING_KEY_ID: 'anterior' })
    const { accessToken } = await old.tokens.issue(user)
    const oldPublic = old.keys.publicJwks()[0]!

    const rotated = await setup({
      JWT_SIGNING_KEY_ID: 'nueva',
      JWT_EXTRA_PUBLIC_JWKS: JSON.stringify([oldPublic]),
    })
    expect(await rotated.tokens.verify(accessToken)).toEqual(user)
  })

  it('rechaza audiencia o emisor distintos', async () => {
    const a = await setup()
    const { accessToken } = await a.tokens.issue(user)
    const otherAud = createTokenService({ keys: a.keys, issuer: a.config.jwtIssuer, audience: 'todo-list-api-prod', clock: () => T0 })
    const otherIss = createTokenService({ keys: a.keys, issuer: 'https://otro.example.com', audience: a.config.jwtAudience, clock: () => T0 })

    await expect(otherAud.verify(accessToken)).rejects.toBeInstanceOf(InvalidTokenError)
    await expect(otherIss.verify(accessToken)).rejects.toBeInstanceOf(InvalidTokenError)
  })

  it('rechaza un token firmado con otra clave aunque use el kid publicado', async () => {
    const { tokens, keys, config } = await setup()
    const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
    const forged = await new SignJWT({ name: user.name, email: user.email })
      .setProtectedHeader({ alg: 'ES256', typ: 'JWT', kid: keys.signingKid })
      .setIssuer(config.jwtIssuer)
      .setAudience(config.jwtAudience)
      .setSubject(user.sub)
      .setIssuedAt(Math.floor(T0.getTime() / 1000))
      .setExpirationTime(Math.floor(T0.getTime() / 1000) + 900)
      .sign(privateKey)

    await expect(tokens.verify(forged)).rejects.toBeInstanceOf(InvalidTokenError)
  })

  it('rechaza alg none y HS256 (confusión de algoritmo)', async () => {
    const { tokens, keys, config } = await setup()
    const b64 = (value: object): string => Buffer.from(JSON.stringify(value)).toString('base64url')
    const payload = { iss: config.jwtIssuer, aud: config.jwtAudience, sub: user.sub, name: user.name, email: user.email, exp: 4102444800 }
    const none = `${b64({ alg: 'none', typ: 'JWT', kid: keys.signingKid })}.${b64(payload)}.`
    const hs256 = await new SignJWT(payload)
      .setProtectedHeader({ alg: 'HS256', kid: keys.signingKid })
      .sign(new TextEncoder().encode(JSON.stringify(keys.publicJwks()[0])))

    await expect(tokens.verify(none)).rejects.toBeInstanceOf(InvalidTokenError)
    await expect(tokens.verify(hs256)).rejects.toBeInstanceOf(InvalidTokenError)
  })

  it('rechaza un token con un kid desconocido o basura que no es un JWT', async () => {
    const { tokens, config } = await setup()
    const other = createKeyStore(loadConfig(await testEnv({ JWT_SIGNING_KEY_ID: 'otro' })))
    const issuer = createTokenService({ keys: other, issuer: config.jwtIssuer, audience: config.jwtAudience, clock: () => T0 })
    const { accessToken } = await issuer.issue(user)

    await expect(tokens.verify(accessToken)).rejects.toBeInstanceOf(InvalidTokenError)
    await expect(tokens.verify('basura')).rejects.toBeInstanceOf(InvalidTokenError)
    await expect(tokens.verify('')).rejects.toBeInstanceOf(InvalidTokenError)
  })

  it('rechaza un token firmado correctamente pero sin name o sin email', async () => {
    const { tokens, keys, config } = await setup()
    const sign = (claims: Record<string, string>): Promise<string> =>
      new SignJWT(claims)
        .setProtectedHeader({ alg: 'ES256', typ: 'JWT', kid: keys.signingKid })
        .setIssuer(config.jwtIssuer)
        .setAudience(config.jwtAudience)
        .setSubject(user.sub)
        .setIssuedAt(Math.floor(T0.getTime() / 1000))
        .setExpirationTime(Math.floor(T0.getTime() / 1000) + 900)
        .sign(keys.signingKey)

    await expect(tokens.verify(await sign({ email: user.email }))).rejects.toBeInstanceOf(InvalidTokenError)
    await expect(tokens.verify(await sign({ name: user.name }))).rejects.toBeInstanceOf(InvalidTokenError)
    await expect(tokens.verify(await sign({ name: user.name, email: user.email }))).resolves.toEqual(user)
  })
})
