// Sesión en memoria (ADR 0001). El JWT es una variable de módulo: nunca localStorage, sessionStorage,
// IndexedDB ni cookies. Este módulo no importa `browser-storage.ts`: la marca de logout es otra cosa.
import { MAX_SILENT_ATTEMPTS } from './pkce'

/** Mensajes de login que decide la UI por `code` (ver error-messages.ts). */
export type LoginNotice = 'access_denied' | 'service' | 'invalid' | 'session_invalid'

export interface SessionSnapshot {
  authenticated: boolean
  /** Aviso a mostrar en `/login`; `null` si no hay ninguno. */
  notice: LoginNotice | null
  /** Hay una navegación hacia Google en curso (re-login silencioso o botón). */
  redirecting: boolean
}

let accessToken: string | null = null
let receivedAt = 0
let expiresInMs = 0
let silentAttempts = 0
let notice: LoginNotice | null = null
let redirecting = false
let unauthorizedHandled = false
let snapshot: SessionSnapshot = { authenticated: false, notice: null, redirecting: false }
const listeners = new Set<() => void>()

function publish(): void {
  const next: SessionSnapshot = { authenticated: accessToken !== null, notice, redirecting }
  if (next.authenticated === snapshot.authenticated && next.notice === snapshot.notice && next.redirecting === snapshot.redirecting) {
    return
  }
  snapshot = next
  listeners.forEach((listener) => listener())
}

/**
 * Patrón de diseño: Observer — la sesión es el sujeto (variable de módulo más `listeners`): `publish` avisa a los
 * suscriptores solo cuando cambia el `SessionSnapshot`; `use-session.ts` es el observador que lo lleva a React.
 */
export function subscribeSession(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function getSessionSnapshot(): SessionSnapshot {
  return snapshot
}

export function getAccessToken(): string | null {
  return accessToken
}

/** Guarda el JWT, la hora de recepción y `expires_in` (segundos). Un JWT nuevo limpia el aviso. */
export function setAccessToken(token: string, expiresInSeconds: number): void {
  accessToken = token
  receivedAt = Date.now()
  expiresInMs = expiresInSeconds * 1000
  notice = null
  redirecting = false
  unauthorizedHandled = false
  publish()
}

/**
 * Descarta el JWT e informa si ya había superado su vigencia según el reloj local
 * (`recepción + expires_in`). Sin JWT cuenta como expirado (login.md, política ante 401).
 */
export function discardAccessToken(): { hadToken: boolean; expired: boolean } {
  const hadToken = accessToken !== null
  const expired = !hadToken || Date.now() >= receivedAt + expiresInMs
  accessToken = null
  receivedAt = 0
  expiresInMs = 0
  publish()
  return { hadToken, expired }
}

export function getSilentAttempts(): number {
  return silentAttempts
}

export function setSilentAttempts(attempts: number): void {
  if (!Number.isInteger(attempts) || attempts < 0 || attempts > MAX_SILENT_ATTEMPTS) {
    throw new Error('El contador de intentos silenciosos debe ser un entero de 0 a 2.')
  }
  silentAttempts = attempts
}

export function resetSilentAttempts(): void {
  silentAttempts = 0
}

export function setNotice(next: LoginNotice | null): void {
  notice = next
  publish()
}

export function markRedirecting(): void {
  redirecting = true
  publish()
}

export function clearRedirecting(): void {
  redirecting = false
  publish()
}

export function isRedirecting(): boolean {
  return redirecting
}

/** Un `401` ya se trató para esta sesión: las demás respuestas `401` en vuelo se ignoran. */
export function markUnauthorizedHandled(): void {
  unauthorizedHandled = true
}

export function hasHandledUnauthorized(): boolean {
  return unauthorizedHandled
}

/** Borra todo el estado en memoria (cierre de sesión, y recarga simulada en las pruebas). */
export function clearSession(): void {
  accessToken = null
  receivedAt = 0
  expiresInMs = 0
  silentAttempts = 0
  notice = null
  redirecting = false
  unauthorizedHandled = false
  publish()
}
