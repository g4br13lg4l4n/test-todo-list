import type { ServiceTokenProvider } from '../../src/clients/service-auth.js'

const b64 = (value: unknown): string => Buffer.from(JSON.stringify(value)).toString('base64url')

/** ID token con forma de JWT (sin firma real) y `exp` en segundos Unix. Nunca es un token de Google. */
export function fakeIdToken(expSeconds: number, tag = 'a'): string {
  return `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64({ exp: expSeconds, iat: expSeconds - 3600, tag })}.firma-falsa-${tag}`
}

export interface FakeServiceTokens extends ServiceTokenProvider {
  token: string
  calls: number
  failNext: boolean
}

/** Proveedor de ID token inyectable: devuelve siempre `token` y puede simular un fallo. */
export function createFakeServiceTokens(token = fakeIdToken(4_102_444_800, 'fake')): FakeServiceTokens {
  const provider: FakeServiceTokens = {
    token,
    calls: 0,
    failNext: false,
    getIdToken() {
      provider.calls += 1
      if (provider.failNext) return Promise.reject(new Error(`metadata no disponible para ${provider.token}`))
      return Promise.resolve(provider.token)
    },
  }
  return provider
}
