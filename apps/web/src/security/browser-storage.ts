// ÚNICO módulo que toca el almacenamiento del navegador (ESLint lo exige en el resto del código).
//
// ADR 0001 y decisión cerrada de E1: el JWT vive solo en memoria. En `sessionStorage` solo caben:
//   - `state` y `code_verifier` del login PKCE, entre el redirect a Google y el callback (se borran allí);
//   - el booleano de logout explícito (sin secretos).
// `localStorage` e `indexedDB` no se usan. No hay API genérica de clave/valor: solo estas claves.

export const STORAGE_KEYS = {
  pkceState: 'pkce.state',
  pkceVerifier: 'pkce.code_verifier',
  loggedOut: 'auth.logged_out',
} as const

// Formatos del contrato (gateway.yaml, `startGoogleLogin` y `TokenRequest`; RFC 7636).
const VERIFIER_FORMAT = /^[A-Za-z0-9._~-]{43,128}$/
const STATE_FORMAT = /^[A-Za-z0-9_-]{16,128}$/
// Todo JWT empieza por `eyJ` (base64url de `{"`): ni el state ni el verifier pueden parecerse a uno.
const LOOKS_LIKE_JWT = /^eyJ[A-Za-z0-9_-]*\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*$/

function assertStorable(name: string, value: string, format: RegExp): void {
  if (LOOKS_LIKE_JWT.test(value)) throw new Error(`${name}: un JWT nunca se guarda en el navegador`)
  if (!format.test(value)) throw new Error(`${name}: no cumple el formato PKCE del contrato`)
}

export interface PkceSession {
  state: string
  codeVerifier: string
}

/** Guarda `state` y `code_verifier` justo antes de redirigir a Google. */
export function savePkce({ state, codeVerifier }: PkceSession): void {
  assertStorable('state', state, STATE_FORMAT)
  assertStorable('code_verifier', codeVerifier, VERIFIER_FORMAT)
  window.sessionStorage.setItem(STORAGE_KEYS.pkceState, state)
  window.sessionStorage.setItem(STORAGE_KEYS.pkceVerifier, codeVerifier)
}

export function readPkce(): PkceSession | null {
  const state = window.sessionStorage.getItem(STORAGE_KEYS.pkceState)
  const codeVerifier = window.sessionStorage.getItem(STORAGE_KEYS.pkceVerifier)
  return state && codeVerifier ? { state, codeVerifier } : null
}

/** Se llama en el callback, tanto en éxito como en error. */
export function clearPkce(): void {
  window.sessionStorage.removeItem(STORAGE_KEYS.pkceState)
  window.sessionStorage.removeItem(STORAGE_KEYS.pkceVerifier)
}

/** Logout explícito: impide el re-login silencioso hasta que el usuario pulse el botón de Google. */
export function markLoggedOut(): void {
  window.sessionStorage.setItem(STORAGE_KEYS.loggedOut, '1')
}

export function isLoggedOut(): boolean {
  return window.sessionStorage.getItem(STORAGE_KEYS.loggedOut) === '1'
}

export function clearLoggedOut(): void {
  window.sessionStorage.removeItem(STORAGE_KEYS.loggedOut)
}
