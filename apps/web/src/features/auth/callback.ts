import type { ApiClient } from '../../api/client'
import { clearLoggedOut, clearPkce, readPkce } from '../../security/browser-storage'
import { noticeForCode } from './error-messages'
import { parseStateAttempt } from './pkce'
import { setAccessToken, setSilentAttempts, type LoginNotice } from './session'

/** Resultado de leer el fragmento del callback: o se muestra el login, o hay un código que canjear. */
export type CallbackRead =
  | { kind: 'login'; notice: LoginNotice | null }
  | { kind: 'exchange'; code: string; codeVerifier: string }

export type CallbackResult = { ok: true } | { ok: false; notice: LoginNotice | null }

/**
 * Parte síncrona del callback (login.md, flujo 3). Va antes de cualquier operación asíncrona:
 * limpia el fragmento de la URL (AC-09), lee y borra `state` y `code_verifier` en todos los casos
 * (AC-10), compara el `state` (AC-11) y toma el contador de intentos de su sufijo (AC-29).
 */
export function readCallback(): CallbackRead {
  const hash = window.location.hash
  window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search)
  const saved = readPkce()
  clearPkce()

  const fragment = hash.replace(/^#/, '')
  if (fragment === '') return { kind: 'login', notice: null }

  const params = new URLSearchParams(fragment)
  const state = params.get('state')
  if (!saved || !state || state !== saved.state) return { kind: 'login', notice: 'invalid' }
  setSilentAttempts(parseStateAttempt(state) ?? 0)

  const error = params.get('error')
  if (error) {
    // `login_required` termina la cadena del re-login silencioso sin mensaje.
    if (error === 'login_required') return { kind: 'login', notice: null }
    return { kind: 'login', notice: error === 'access_denied' ? 'access_denied' : 'service' }
  }
  const code = params.get('code')
  if (!code) return { kind: 'login', notice: 'invalid' }
  return { kind: 'exchange', code, codeVerifier: saved.codeVerifier }
}

/** Canje del código: una sola petición, sin reintento (el código y el verifier ya se descartaron). */
export async function exchangeCode(api: ApiClient, code: string, codeVerifier: string): Promise<CallbackResult> {
  try {
    const { data, error } = await api.POST('/auth/token', { body: { code, code_verifier: codeVerifier } })
    if (data) {
      setAccessToken(data.access_token, data.expires_in)
      clearLoggedOut()
      return { ok: true }
    }
    const code_ = typeof error === 'object' && error !== null ? error.code : undefined
    return { ok: false, notice: noticeForCode(code_) }
  } catch {
    return { ok: false, notice: 'service' }
  }
}
