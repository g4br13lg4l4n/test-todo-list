import { createPublicKey, verify } from 'node:crypto'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createRemoteJWKSet, decodeProtectedHeader, jwtVerify, type JWK } from 'jose'
import { buildTestApp, type TestApp } from '../helpers/app.js'

// Interoperabilidad: lo que hará el servicio Go. Obtiene el JWKS por HTTP y verifica el JWT emitido.

let t: TestApp
let server: Server
let baseUrl: string
beforeAll(async () => {
  t = await buildTestApp()
  server = await new Promise<Server>((resolve) => {
    const s = t.app.listen(0, '127.0.0.1', () => resolve(s))
  })
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})
afterAll(async () => {
  await new Promise<void>((resolve) => {
    server.closeAllConnections()
    server.close(() => resolve())
  })
  await t.close()
})

describe('un JWT del gateway se verifica con el JWKS publicado', () => {
  it('ES256, kid, iss, aud, exp y sub, usando el JWKS por HTTP (como Go)', async () => {
    const { accessToken } = await t.signIn()
    const jwks = createRemoteJWKSet(new URL(`${baseUrl}/.well-known/jwks.json`))
    const { payload, protectedHeader } = await jwtVerify(accessToken, jwks, {
      algorithms: ['ES256'],
      issuer: t.config.jwtIssuer,
      audience: t.config.jwtAudience,
      requiredClaims: ['exp', 'sub', 'iat', 'jti'],
    })

    expect(protectedHeader).toMatchObject({ alg: 'ES256', typ: 'JWT' })
    expect(protectedHeader.kid).toBeTruthy()
    expect(payload.sub).toBe('112233445566778899001')
    expect(payload.exp).toBe((payload.iat as number) + 900)
    expect(Object.keys(payload).sort()).toEqual(['aud', 'email', 'exp', 'iat', 'iss', 'jti', 'name', 'sub'])
  })

  it('verificación independiente con node:crypto y el JWK publicado (firma ES256 en formato r||s)', async () => {
    const { accessToken } = await t.signIn()
    const [header, payload, signature] = accessToken.split('.') as [string, string, string]
    const kid = decodeProtectedHeader(accessToken).kid
    const jwks = (await (await fetch(`${baseUrl}/.well-known/jwks.json`)).json()) as { keys: (JWK & { kid: string })[] }
    const jwk = jwks.keys.find((key) => key.kid === kid)

    expect(jwk).toBeDefined()
    expect(jwk).not.toHaveProperty('d')
    const publicKey = createPublicKey({ key: jwk as JWK, format: 'jwk' })
    const valid = verify('sha256', Buffer.from(`${header}.${payload}`), { key: publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(signature, 'base64url'))
    expect(valid).toBe(true)
  })

  it('un JWT manipulado no verifica con el JWKS', async () => {
    const { accessToken } = await t.signIn()
    const [header, payload, signature] = accessToken.split('.') as [string, string, string]
    const forgedPayload = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(payload, 'base64url').toString()), sub: 'otro-usuario' })).toString('base64url')
    const jwks = createRemoteJWKSet(new URL(`${baseUrl}/.well-known/jwks.json`))

    await expect(jwtVerify(`${header}.${forgedPayload}.${signature}`, jwks, { algorithms: ['ES256'] })).rejects.toThrow()
  })
})
