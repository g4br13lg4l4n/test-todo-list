import { Navigate } from '@tanstack/react-router'
import { useEffect, type ReactNode } from 'react'
import { isLoggedOut } from '../../security/browser-storage'
import { FullScreenStatus } from './FullScreenStatus'
import { startLogin } from './login'
import { isRedirecting, setNotice } from './session'
import { useSession } from './use-session'

/**
 * Guardia de las rutas protegidas: exige el JWT en memoria. Sin JWT y sin marca de logout intenta una
 * sola vez el re-login silencioso (el arranque no cuenta para el máximo de la política ante 401);
 * con la marca o con un aviso pendiente va a `/login`. Nada de lo protegido se monta sin sesión.
 *
 * Patrón de diseño: Route Guard (Proxy de protección) — se interpone entre la ruta y su contenido y decide si lo
 * deja pasar, redirige o espera.
 */
export function ProtectedRoute({ children }: { children: ReactNode }) {
  const { authenticated, notice, redirecting } = useSession()
  const mustLogin = !authenticated && (isLoggedOut() || notice !== null)

  useEffect(() => {
    if (authenticated || mustLogin || redirecting || isRedirecting()) return
    startLogin({ attempt: 0, silent: true }).catch(() => setNotice('service'))
  }, [authenticated, mustLogin, redirecting])

  if (authenticated) return <>{children}</>
  if (mustLogin) return <Navigate to="/login" replace />
  return <FullScreenStatus text="Comprobando tu sesión…" />
}
