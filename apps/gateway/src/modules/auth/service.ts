import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import type { GoogleOidcClient } from './google.js'
import type { Sealer } from './sealer.js'
import type { TokenService } from './tokens.js'

const STATE_TTL_SECONDS = 600
const CODE_TTL_SECONDS = 60

export type LoginPrompt = 'none' | 'select_account'
export type SpaLoginError = 'access_denied' | 'login_required' | 'server_error'

/** El `state` firmado que vuelve de Google no es válido o caducó: no hay a quién redirigir. */
export class InvalidStateError extends Error {
  constructor() {
    super('state inválido o caducado')
    this.name = 'InvalidStateError'
  }
}

/** Código del callback o code_verifier inválidos o caducados. No distingue el motivo. */
export class InvalidGrantError extends Error {
  constructor() {
    super('código inválido o caducado')
    this.name = 'InvalidGrantError'
  }
}

export interface AuthService {
  /** URL de Google a la que redirigir. El state del SPA y el code_challenge viajan sellados en el `state`. */
  startLogin(input: { codeChallenge: string; state: string; prompt?: LoginPrompt }): Promise<string>
  /** URL del SPA (con el resultado en el fragmento) a la que redirigir tras Google. */
  handleCallback(input: { state: string; code?: string; error?: string }): Promise<string>
  exchangeToken(input: { code: string; codeVerifier: string }): Promise<{ accessToken: string; expiresIn: number }>
}

export interface AuthServiceOptions {
  google: GoogleOidcClient
  sealer: Sealer
  tokens: TokenService
  spaCallbackUrl: string
}

const INTERACTION_ERRORS = new Set(['login_required', 'interaction_required', 'consent_required', 'account_selection_required'])

function spaError(googleError: string): SpaLoginError {
  if (googleError === 'access_denied') return 'access_denied'
  return INTERACTION_ERRORS.has(googleError) ? 'login_required' : 'server_error'
}

const challengeOf = (verifier: string): string => createHash('sha256').update(verifier).digest('base64url')

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a)
  const right = Buffer.from(b)
  return left.length === right.length && timingSafeEqual(left, right)
}

export function createAuthService({ google, sealer, tokens, spaCallbackUrl }: AuthServiceOptions): AuthService {
  // El resultado va en el fragmento (#...): no llega a logs ni a Referer. Nunca lleva un JWT de acceso.
  const spaRedirect = (params: Record<string, string>): string => {
    const url = new URL(spaCallbackUrl)
    url.hash = new URLSearchParams(params).toString()
    return url.toString()
  }

  return {
    async startLogin({ codeChallenge, state, prompt }) {
      const nonce = randomBytes(16).toString('base64url')
      const sealedState = await sealer.seal({ s: state, cc: codeChallenge, n: nonce }, 'state', STATE_TTL_SECONDS)
      return google.authorizationUrl({ state: sealedState, nonce, ...(prompt ? { prompt } : {}) })
    },

    async handleCallback({ state, code, error }) {
      let sealed
      try {
        sealed = await sealer.open(state, 'state')
      } catch {
        throw new InvalidStateError()
      }
      const { s: spaState, cc: codeChallenge, n: nonce } = sealed
      if (typeof spaState !== 'string' || typeof codeChallenge !== 'string' || typeof nonce !== 'string') {
        throw new InvalidStateError()
      }
      const fail = (reason: SpaLoginError): string => spaRedirect({ error: reason, state: spaState })

      if (error) return fail(spaError(error))
      if (!code) return fail('server_error')

      let identity
      try {
        identity = await google.exchangeCode(code, nonce)
      } catch {
        // GoogleAuthError ya es opaco; cualquier otro fallo inesperado también se informa como server_error.
        return fail('server_error')
      }
      if (!identity.emailVerified) return fail('access_denied')

      const name = identity.name ?? identity.email.split('@')[0] ?? identity.email
      const sealedCode = await sealer.seal({ sub: identity.sub, name, email: identity.email, cc: codeChallenge }, 'code', CODE_TTL_SECONDS)
      return spaRedirect({ code: sealedCode, state: spaState })
    },

    async exchangeToken({ code, codeVerifier }) {
      let claims
      try {
        claims = await sealer.open(code, 'code')
      } catch {
        throw new InvalidGrantError()
      }
      const { sub, name, email, cc } = claims
      if (typeof sub !== 'string' || typeof name !== 'string' || typeof email !== 'string' || typeof cc !== 'string') {
        throw new InvalidGrantError()
      }
      if (!safeEqual(challengeOf(codeVerifier), cc)) throw new InvalidGrantError()
      return tokens.issue({ sub, name, email })
    },
  }
}
