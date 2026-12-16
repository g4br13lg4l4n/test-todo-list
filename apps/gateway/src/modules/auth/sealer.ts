import { EncryptJWT, jwtDecrypt, type JWTPayload } from 'jose'
import type { KeyStore } from './keys.js'

export type SealPurpose = 'code' | 'state'

export class SealError extends Error {
  constructor() {
    super('valor sellado inválido o caducado')
    this.name = 'SealError'
  }
}

export interface Sealer {
  seal(payload: Record<string, unknown>, purpose: SealPurpose, ttlSeconds: number): Promise<string>
  open(sealed: string, purpose: SealPurpose): Promise<JWTPayload>
}

/**
 * Sella datos que viajan por el navegador (el `state` hacia Google y el código de canje hacia el SPA)
 * sin guardar estado en servidor: cifrado y autenticado (JWE `dir` + A256GCM) con un secreto derivado de la
 * clave de firma, distinto por propósito. Opaco para el SPA, no manipulable y con caducidad.
 */
export function createSealer({ keys, clock = () => new Date() }: { keys: KeyStore; clock?: () => Date }): Sealer {
  return {
    async seal(payload, purpose, ttlSeconds) {
      const iat = Math.floor(clock().getTime() / 1000)
      return new EncryptJWT(payload)
        .setProtectedHeader({ alg: 'dir', enc: 'A256GCM', typ: purpose })
        .setIssuedAt(iat)
        .setExpirationTime(iat + ttlSeconds)
        .encrypt(keys.deriveSecret(purpose))
    },

    async open(sealed, purpose) {
      try {
        const { payload } = await jwtDecrypt(sealed, keys.deriveSecret(purpose), {
          keyManagementAlgorithms: ['dir'],
          contentEncryptionAlgorithms: ['A256GCM'],
          typ: purpose,
          currentDate: clock(),
          requiredClaims: ['exp'],
        })
        return payload
      } catch {
        throw new SealError()
      }
    },
  }
}
