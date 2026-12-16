import { randomUUID } from 'node:crypto'
import { jwtVerify, SignJWT } from 'jose'
import type { KeyStore } from './keys.js'

export const ACCESS_TOKEN_TTL_SECONDS = 900

export interface UserIdentity {
  /** `sub` de Google tal cual: es el userId que usa Go (`users/{sub}`). */
  sub: string
  name: string
  email: string
}

export class InvalidTokenError extends Error {
  constructor() {
    super('token inválido o expirado')
    this.name = 'InvalidTokenError'
  }
}

export interface TokenServiceOptions {
  keys: KeyStore
  issuer: string
  audience: string
  clock?: () => Date
}

export interface TokenService {
  issue(identity: UserIdentity): Promise<{ accessToken: string; expiresIn: number }>
  verify(token: string): Promise<UserIdentity>
}

export function createTokenService({ keys, issuer, audience, clock = () => new Date() }: TokenServiceOptions): TokenService {
  return {
    async issue({ sub, name, email }) {
      const iat = Math.floor(clock().getTime() / 1000)
      const accessToken = await new SignJWT({ name, email })
        .setProtectedHeader({ alg: 'ES256', typ: 'JWT', kid: keys.signingKid })
        .setIssuer(issuer)
        .setAudience(audience)
        .setSubject(sub)
        .setIssuedAt(iat)
        .setExpirationTime(iat + ACCESS_TOKEN_TTL_SECONDS)
        .setJti(randomUUID())
        .sign(keys.signingKey)
      return { accessToken, expiresIn: ACCESS_TOKEN_TTL_SECONDS }
    },

    async verify(token) {
      try {
        const { payload } = await jwtVerify(token, keys.verificationKeys, {
          algorithms: ['ES256'],
          typ: 'JWT',
          issuer,
          audience,
          currentDate: clock(),
          clockTolerance: 5,
          requiredClaims: ['sub', 'exp', 'iat'],
        })
        const { sub, name, email } = payload
        if (!sub || typeof name !== 'string' || !name || typeof email !== 'string' || !email) {
          throw new InvalidTokenError()
        }
        return { sub, name, email }
      } catch {
        throw new InvalidTokenError()
      }
    },
  }
}
