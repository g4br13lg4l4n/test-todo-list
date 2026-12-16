import { describe, expect, it } from 'vitest'
import { createCachedIdTokenProvider, ServiceAuthError } from '../../src/clients/service-auth.js'
import { fakeIdToken } from '../helpers/fake-id-token.js'

const T0 = Date.parse('2026-12-16T12:00:00Z')
const at = (offsetSeconds: number): number => Math.floor(T0 / 1000) + offsetSeconds

function setup(tokens: string[], options: { refreshMarginMs?: number } = {}) {
  let now = T0
  let calls = 0
  const provider = createCachedIdTokenProvider({
    fetchIdToken: () => {
      const token = tokens[Math.min(calls, tokens.length - 1)]!
      calls += 1
      return Promise.resolve(token)
    },
    clock: () => new Date(now),
    ...options,
  })
  return { provider, advance: (ms: number) => (now += ms), calls: () => calls }
}

describe('proveedor de ID token con caché', () => {
  it('reutiliza el token mientras no esté por expirar', async () => {
    const token = fakeIdToken(at(3600))
    const t = setup([token])

    expect(await t.provider.getIdToken()).toBe(token)
    t.advance(30 * 60_000)
    expect(await t.provider.getIdToken()).toBe(token)
    expect(t.calls()).toBe(1)
  })

  it('renueva poco antes de expirar (margen por defecto de 60 s)', async () => {
    const first = fakeIdToken(at(3600), 'uno')
    const second = fakeIdToken(at(7200), 'dos')
    const t = setup([first, second])

    await t.provider.getIdToken()
    t.advance((3600 - 61) * 1000)
    expect(await t.provider.getIdToken()).toBe(first)
    t.advance(2000)
    expect(await t.provider.getIdToken()).toBe(second)
    expect(t.calls()).toBe(2)
  })

  it('respeta un margen de renovación configurado', async () => {
    const t = setup([fakeIdToken(at(3600), 'uno'), fakeIdToken(at(7200), 'dos')], { refreshMarginMs: 10 * 60_000 })

    await t.provider.getIdToken()
    t.advance(51 * 60_000)
    await t.provider.getIdToken()
    expect(t.calls()).toBe(2)
  })

  it('unifica las peticiones concurrentes en una sola obtención', async () => {
    const t = setup([fakeIdToken(at(3600))])

    await Promise.all([t.provider.getIdToken(), t.provider.getIdToken(), t.provider.getIdToken()])
    expect(t.calls()).toBe(1)
  })

  it('un token que ya vence dentro del margen se usa pero no se cachea', async () => {
    const t = setup([fakeIdToken(at(30), 'corto'), fakeIdToken(at(30), 'corto2')])

    await t.provider.getIdToken()
    await t.provider.getIdToken()
    expect(t.calls()).toBe(2)
  })

  it('un fallo del origen es ServiceAuthError, no se cachea y no filtra el mensaje original ni el token', async () => {
    const secret = fakeIdToken(at(3600), 'secreto')
    let fail = true
    const provider = createCachedIdTokenProvider({
      fetchIdToken: () => (fail ? Promise.reject(new Error(`falló con ${secret}`)) : Promise.resolve(secret)),
      clock: () => new Date(T0),
    })

    const error = await provider.getIdToken().catch((e: unknown) => e)
    expect(error).toBeInstanceOf(ServiceAuthError)
    expect(String((error as Error).message)).not.toContain(secret)
    expect(JSON.stringify(error)).not.toContain(secret)
    expect((error as Error).cause).toBeUndefined()

    fail = false
    expect(await provider.getIdToken()).toBe(secret)
  })

  it.each([
    ['vacío', ''],
    ['sin forma de JWT', 'no-es-un-jwt'],
    ['con salto de línea (inyección de cabecera)', `${fakeIdToken(at(3600))}\r\nX-Evil: 1`],
    ['sin exp', `${Buffer.from('{"alg":"x"}').toString('base64url')}.${Buffer.from('{}').toString('base64url')}.sig`],
  ])('rechaza un token inválido (%s)', async (_name, token) => {
    const t = setup([token])
    await expect(t.provider.getIdToken()).rejects.toBeInstanceOf(ServiceAuthError)
  })
})
