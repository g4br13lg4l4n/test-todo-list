// PKCE (RFC 7636) y `state` del login. Solo `crypto.getRandomValues` y `crypto.subtle`; sin Math.random.

/** Contador de intentos silenciosos consecutivos: máximo 2 (login.md, política ante 401). */
export const MAX_SILENT_ATTEMPTS = 2

const STATE_ATTEMPT_SUFFIX = /-n([0-2])$/

function toBase64Url(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function randomBase64Url(byteLength: number): string {
  return toBase64Url(crypto.getRandomValues(new Uint8Array(byteLength)))
}

/** 32 bytes aleatorios en base64url: 43 caracteres de `[A-Za-z0-9_-]`, dentro de lo que admite RFC 7636. */
export function generateCodeVerifier(): string {
  return randomBase64Url(32)
}

/** `BASE64URL(SHA-256(code_verifier))`, 43 caracteres sin relleno. */
export async function deriveCodeChallenge(codeVerifier: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(codeVerifier))
  return toBase64Url(new Uint8Array(digest))
}

/** `<aleatorio de 32 caracteres>-n<k>`: el contador viaja dentro del `state` (login.md, decisión 5). */
export function generateState(attempt: number): string {
  if (!Number.isInteger(attempt) || attempt < 0 || attempt > MAX_SILENT_ATTEMPTS) {
    throw new Error('El contador de intentos del state debe ser un entero de 0 a 2.')
  }
  return `${randomBase64Url(24)}-n${attempt}`
}

/** Lee `k` del sufijo `-n<k>` del `state`; `null` si el formato no es el nuestro. */
export function parseStateAttempt(state: string): number | null {
  const match = STATE_ATTEMPT_SUFFIX.exec(state)
  return match?.[1] === undefined ? null : Number(match[1])
}
