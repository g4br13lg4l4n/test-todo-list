import { createHash, createPrivateKey, createPublicKey, hkdfSync, type KeyObject } from 'node:crypto'
import { createLocalJWKSet, type JWTVerifyGetKey } from 'jose'
import type { Config, PublicJwk } from '../../config.js'

export interface KeyStore {
  /** Clave privada ES256 con la que se firma. No sale de este módulo salvo hacia `tokens`. */
  readonly signingKey: KeyObject
  readonly signingKid: string
  /** Claves públicas publicadas en el JWKS: la de firma primero, después las adicionales. */
  publicJwks(): PublicJwk[]
  /** Resolutor de claves para verificar tokens emitidos por este gateway (todas las publicadas). */
  readonly verificationKeys: JWTVerifyGetKey
  /** Secreto de 32 bytes derivado (HKDF) de la clave privada, distinto por propósito. */
  deriveSecret(purpose: string): Uint8Array
}

/** Thumbprint RFC 7638 de una clave EC P-256: base64url(SHA-256) de los miembros requeridos en orden. */
function thumbprint(x: string, y: string): string {
  const canonical = `{"crv":"P-256","kty":"EC","x":"${x}","y":"${y}"}`
  return createHash('sha256').update(canonical).digest('base64url')
}

function loadSigningKey(pem: string): KeyObject {
  let key: KeyObject
  try {
    key = createPrivateKey(pem)
  } catch {
    // Sin `cause`: el error original puede arrastrar fragmentos del PEM.
    throw new Error('La clave de firma (JWT_SIGNING_KEY) no es un PEM PKCS#8 válido')
  }
  if (key.asymmetricKeyType !== 'ec' || key.asymmetricKeyDetails?.namedCurve !== 'prime256v1') {
    throw new Error('La clave de firma (JWT_SIGNING_KEY) debe ser EC P-256 para firmar con ES256')
  }
  return key
}

export function createKeyStore(config: Pick<Config, 'signingKeyPem' | 'signingKeyId' | 'extraPublicJwks'>): KeyStore {
  const signingKey = loadSigningKey(config.signingKeyPem)
  const jwk = createPublicKey(signingKey).export({ format: 'jwk' })
  if (typeof jwk.x !== 'string' || typeof jwk.y !== 'string') {
    throw new Error('La clave de firma (JWT_SIGNING_KEY) no es EC P-256')
  }
  const signingKid = config.signingKeyId ?? thumbprint(jwk.x, jwk.y)
  if (config.extraPublicJwks.some((extra) => extra.kid === signingKid)) {
    throw new Error('Una clave de JWT_EXTRA_PUBLIC_JWKS repite el kid de la clave de firma')
  }

  const keys: PublicJwk[] = [
    { kty: 'EC', crv: 'P-256', alg: 'ES256', use: 'sig', kid: signingKid, x: jwk.x, y: jwk.y },
    ...config.extraPublicJwks,
  ]
  const ikm = signingKey.export({ type: 'pkcs8', format: 'der' })
  const verificationKeys = createLocalJWKSet({ keys: keys.map((key) => ({ ...key })) })

  return {
    signingKey,
    signingKid,
    publicJwks: () => keys.map((key) => ({ ...key })),
    verificationKeys,
    deriveSecret: (purpose) =>
      new Uint8Array(hkdfSync('sha256', ikm, 'todo-list-gateway/v1', `secret:${purpose}`, 32)),
  }
}
