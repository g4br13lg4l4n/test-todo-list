import type { QueryClient } from '@tanstack/react-query'
import { isLoggedOut } from '../../security/browser-storage'
import { startLogin } from './login'
import { MAX_SILENT_ATTEMPTS } from './pkce'
import {
  discardAccessToken,
  getAccessToken,
  getSilentAttempts,
  hasHandledUnauthorized,
  markUnauthorizedHandled,
  setNotice,
  setSilentAttempts,
} from './session'

/**
 * Política ante `401` (login.md): descarta el JWT, cancela las consultas en curso y vacía la caché. Intenta el re-login
 * silencioso solo si no hay marca de logout, el JWT descartado ya había caducado según el reloj local
 * (o no había JWT) y hay menos de 2 intentos consecutivos; si no, muestra el login con "Tu sesión no
 * es válida" (sin bucle de redirecciones).
 *
 * `usedToken` es el JWT con el que se hizo la petición que respondió `401`: si ya no es el de la
 * sesión (se descartó o se sustituyó mientras la petición volaba) el `401` es antiguo y se ignora,
 * y varios `401` simultáneos cuentan un solo intento.
 */
export function handleUnauthorized(queryClient: QueryClient, usedToken: string | null): void {
  if (hasHandledUnauthorized() || usedToken !== getAccessToken()) return
  markUnauthorizedHandled()

  const { expired } = discardAccessToken()
  void queryClient.cancelQueries()
  queryClient.clear()

  const attempts = getSilentAttempts()
  if (!isLoggedOut() && expired && attempts < MAX_SILENT_ATTEMPTS) {
    setSilentAttempts(attempts + 1)
    startLogin({ attempt: attempts + 1, silent: true }).catch(() => setNotice('service'))
    return
  }
  setNotice('session_invalid')
}
