import { generateKeyPairSync } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { calculateJwkThumbprint, exportJWK } from 'jose'
import { createKeyStore } from '../../src/modules/auth/keys.js'
import { loadConfig } from '../../src/config.js'
import { testEnv } from '../helpers/env.js'

const pemOf = (type: 'ec-p256' | 'ec-p384' | 'rsa'): string => {
  const { privateKey } =
    type === 'rsa'
      ? generateKeyPairSync('rsa', { modulusLength: 2048 })
      : generateKeyPairSync('ec', { namedCurve: type === 'ec-p256' ? 'prime256v1' : 'secp384r1' })
  return privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()
}

describe('KeyStore', () => {
  it('deriva el kid del thumbprint (RFC 7638) cuando no se configura uno', async () => {
    const store = createKeyStore(loadConfig(await testEnv()))
    const [jwk] = store.publicJwks()

    expect(jwk).toBeDefined()
    expect(store.signingKid).toBe(await calculateJwkThumbprint({ kty: 'EC', crv: 'P-256', x: jwk!.x, y: jwk!.y }))
    expect(store.signingKid.length).toBeLessThanOrEqual(64)
  })

  it('usa el kid configurado', async () => {
    const store = createKeyStore(loadConfig(await testEnv({ JWT_SIGNING_KEY_ID: 'qa-2026-12' })))
    expect(store.signingKid).toBe('qa-2026-12')
    expect(store.publicJwks()[0]?.kid).toBe('qa-2026-12')
  })

  it('publica solo la parte pública: kty, crv, alg, use, kid, x, y y nunca d', async () => {
    const store = createKeyStore(loadConfig(await testEnv()))
    const jwks = store.publicJwks()

    expect(jwks).toHaveLength(1)
    expect(Object.keys(jwks[0]!).sort()).toEqual(['alg', 'crv', 'kid', 'kty', 'use', 'x', 'y'])
    expect(jwks[0]).toMatchObject({ kty: 'EC', crv: 'P-256', alg: 'ES256', use: 'sig' })
    expect(JSON.stringify(jwks)).not.toContain('"d"')
  })

  it('publica la clave de firma primero y las adicionales después (rotación)', async () => {
    const { publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
    const jwk = await exportJWK(publicKey)
    const extra = JSON.stringify([{ ...jwk, kid: 'anterior' }])
    const store = createKeyStore(loadConfig(await testEnv({ JWT_SIGNING_KEY_ID: 'nueva', JWT_EXTRA_PUBLIC_JWKS: extra })))

    expect(store.publicJwks().map((key) => key.kid)).toEqual(['nueva', 'anterior'])
  })

  it('rechaza un kid adicional igual al de la clave de firma', async () => {
    const { publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
    const extra = JSON.stringify([{ ...(await exportJWK(publicKey)), kid: 'misma' }])
    const config = loadConfig(await testEnv({ JWT_SIGNING_KEY_ID: 'misma', JWT_EXTRA_PUBLIC_JWKS: extra }))

    expect(() => createKeyStore(config)).toThrow(/kid/)
  })

  it('rechaza claves que no son EC P-256 y no filtra el PEM en el error', async () => {
    for (const type of ['rsa', 'ec-p384'] as const) {
      const pem = pemOf(type)
      const config = loadConfig(await testEnv({ JWT_SIGNING_KEY: pem }))
      expect(() => createKeyStore(config)).toThrow(/ES256|P-256/)
      try {
        createKeyStore(config)
      } catch (error) {
        expect(String(error)).not.toContain(pem.split('\n')[1])
      }
    }
  })

  it('rechaza un PEM ilegible', async () => {
    const config = loadConfig(await testEnv({ JWT_SIGNING_KEY: 'no-es-una-clave' }))
    expect(() => createKeyStore(config)).toThrow(/clave de firma/)
  })

  it('deriva secretos distintos y estables por propósito, sin exponer la clave privada', async () => {
    const config = loadConfig(await testEnv())
    const a = createKeyStore(config)
    const b = createKeyStore(config)

    expect(Buffer.from(a.deriveSecret('code')).equals(Buffer.from(b.deriveSecret('code')))).toBe(true)
    expect(Buffer.from(a.deriveSecret('code')).equals(Buffer.from(a.deriveSecret('state')))).toBe(false)
    expect(a.deriveSecret('code')).toHaveLength(32)
  })
})
