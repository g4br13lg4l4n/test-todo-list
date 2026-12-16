import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose'

const AUTHORIZATION_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth'
const TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token'
const JWKS_URI = 'https://www.googleapis.com/oauth2/v3/certs'
const ISSUERS = ['https://accounts.google.com', 'accounts.google.com']

export interface GoogleIdentity {
  /** `sub` de Google tal cual: cadena opaca que Go usa como userId. */
  sub: string
  email: string
  emailVerified: boolean
  name: string | undefined
}

export type GoogleAuthFailure = 'exchange_failed' | 'invalid_id_token'

/** Fallo al canjear el code o al verificar el id_token. Nunca arrastra el secreto ni el cuerpo de Google. */
export class GoogleAuthError extends Error {
  readonly kind: GoogleAuthFailure

  constructor(kind: GoogleAuthFailure) {
    super(kind === 'exchange_failed' ? 'Google rechazó el canje del código' : 'id_token de Google inválido')
    this.name = 'GoogleAuthError'
    this.kind = kind
  }
}

/**
 * El `sub` viaja al JWT y Go lo usa como id de `users/{sub}` en Firestore: Go rechaza (401) el que tenga espacios
 * laterales, `/`, más de 255 caracteres o sea `.`, `..` o `__x__`. Se descarta aquí para no emitir un token que
 * Go nunca aceptaría. El `sub` numérico de Google cumple.
 */
function isValidUserId(sub: string): boolean {
  return sub === sub.trim() && sub.length > 0 && sub.length <= 255 && !sub.includes('/') && sub !== '.' && sub !== '..' && !/^__.*__$/.test(sub)
}

export interface GoogleOidcClient {
  authorizationUrl(params: { state: string; nonce: string; prompt?: 'none' | 'select_account' }): string
  exchangeCode(code: string, nonce: string): Promise<GoogleIdentity>
}

export interface GoogleOidcOptions {
  clientId: string
  clientSecret: string
  /** `{JWT_ISSUER}/auth/google/callback`: fijo en el servidor, nunca viene del cliente. */
  redirectUri: string
  fetch?: typeof fetch
  keyResolver?: JWTVerifyGetKey
  timeoutMs?: number
  clock?: () => Date
}

export function createGoogleOidcClient(options: GoogleOidcOptions): GoogleOidcClient {
  const { clientId, clientSecret, redirectUri, timeoutMs = 5000, clock = () => new Date() } = options
  const http = options.fetch ?? fetch
  const keyResolver = options.keyResolver ?? createRemoteJWKSet(new URL(JWKS_URI))

  return {
    authorizationUrl({ state, nonce, prompt }) {
      const url = new URL(AUTHORIZATION_ENDPOINT)
      url.searchParams.set('response_type', 'code')
      url.searchParams.set('client_id', clientId)
      url.searchParams.set('redirect_uri', redirectUri)
      url.searchParams.set('scope', 'openid email profile')
      url.searchParams.set('state', state)
      url.searchParams.set('nonce', nonce)
      if (prompt) url.searchParams.set('prompt', prompt)
      return url.toString()
    },

    async exchangeCode(code, nonce) {
      let idToken: unknown
      try {
        const response = await http(TOKEN_ENDPOINT, {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
          body: new URLSearchParams({
            grant_type: 'authorization_code',
            code,
            client_id: clientId,
            client_secret: clientSecret,
            redirect_uri: redirectUri,
          }).toString(),
          signal: AbortSignal.timeout(timeoutMs),
        })
        if (!response.ok) throw new Error('estado HTTP no exitoso')
        idToken = ((await response.json()) as { id_token?: unknown }).id_token
      } catch {
        throw new GoogleAuthError('exchange_failed')
      }
      if (typeof idToken !== 'string' || !idToken) throw new GoogleAuthError('exchange_failed')

      try {
        const { payload } = await jwtVerify(idToken, keyResolver, {
          algorithms: ['RS256', 'ES256'],
          issuer: ISSUERS,
          audience: clientId,
          currentDate: clock(),
          requiredClaims: ['sub', 'exp'],
        })
        if (payload.nonce !== nonce) throw new Error('nonce distinto')
        const { sub, email, name, email_verified: verified } = payload
        if (!sub || typeof email !== 'string' || !email) throw new Error('faltan claims')
        if (!isValidUserId(sub)) throw new Error('sub no apto como userId')
        return {
          sub,
          email,
          emailVerified: verified === true || verified === 'true',
          name: typeof name === 'string' && name.trim() ? name.trim() : undefined,
        }
      } catch {
        throw new GoogleAuthError('invalid_id_token')
      }
    },
  }
}
