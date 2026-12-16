import { clearPkce, savePkce } from '../../security/browser-storage'
import { gatewayUrl } from './config'
import { redirectTo } from './navigation'
import { deriveCodeChallenge, generateCodeVerifier, generateState } from './pkce'
import { clearRedirecting, isRedirecting, markRedirecting, resetSilentAttempts, setNotice } from './session'

export interface StartLoginOptions {
  /** Contador de intentos silenciosos que viaja en el sufijo `-n<k>` del `state` (0 a 2). */
  attempt: number
  /** `true` para el re-login silencioso (`prompt=none`); `false` para el botón de Google. */
  silent: boolean
}

/**
 * Genera `code_verifier`, `code_challenge` y `state`, los guarda (solo `state` y `code_verifier`, vía
 * `browser-storage.ts`) y navega a `GET /auth/google`. Una segunda llamada mientras hay una navegación
 * en curso se ignora, para no pisar el `state` guardado ni contar dos intentos.
 */
export async function startLogin({ attempt, silent }: StartLoginOptions): Promise<void> {
  if (isRedirecting()) return
  markRedirecting()
  try {
    if (!silent) {
      // El login con el botón empieza de cero: sin aviso previo y con el contador a 0 (AC-27).
      setNotice(null)
      resetSilentAttempts()
    }
    const codeVerifier = generateCodeVerifier()
    const state = generateState(attempt)
    const codeChallenge = await deriveCodeChallenge(codeVerifier)
    savePkce({ state, codeVerifier })

    const url = gatewayUrl('/auth/google')
    url.searchParams.set('code_challenge', codeChallenge)
    url.searchParams.set('code_challenge_method', 'S256')
    url.searchParams.set('state', state)
    if (silent) url.searchParams.set('prompt', 'none')
    redirectTo(url.href)
  } catch (error) {
    clearPkce()
    clearRedirecting()
    throw error
  }
}
