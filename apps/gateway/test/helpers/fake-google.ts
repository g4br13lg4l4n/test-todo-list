import { GoogleAuthError, type GoogleIdentity, type GoogleOidcClient } from '../../src/modules/auth/google.js'

export const defaultIdentity: GoogleIdentity = {
  sub: '112233445566778899001',
  email: 'ada@example.com',
  emailVerified: true,
  name: 'Ada Lovelace',
}

export interface FakeGoogle extends GoogleOidcClient {
  identity: GoogleIdentity
  /** Si es true, el canje del code falla como si Google lo rechazara. */
  failExchange: boolean
  lastAuthorization: { state: string; nonce: string; prompt?: string } | undefined
}

/** Google simulado: no hay red. Reemplaza al cliente OIDC real en todas las pruebas. */
export function createFakeGoogle(identity: GoogleIdentity = defaultIdentity): FakeGoogle {
  const fake: FakeGoogle = {
    identity,
    failExchange: false,
    lastAuthorization: undefined,
    authorizationUrl({ state, nonce, prompt }) {
      fake.lastAuthorization = { state, nonce, ...(prompt ? { prompt } : {}) }
      const url = new URL('https://accounts.google.com/o/oauth2/v2/auth')
      url.searchParams.set('state', state)
      url.searchParams.set('nonce', nonce)
      if (prompt) url.searchParams.set('prompt', prompt)
      return url.toString()
    },
    async exchangeCode() {
      if (fake.failExchange) throw new GoogleAuthError('exchange_failed')
      return fake.identity
    },
  }
  return fake
}
