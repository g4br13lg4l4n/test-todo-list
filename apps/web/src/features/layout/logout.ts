import type { QueryClient } from '@tanstack/react-query'
import { markLoggedOut } from '../../security/browser-storage'
import { clearSession } from '../auth/session'

/**
 * Cierre de sesión (RF-08), solo del cliente: no hay endpoint de logout ni se emite ninguna petición.
 * Marca el logout (evita el re-login silencioso), cancela las consultas en curso, vacía la caché de
 * TanStack Query y descarta el JWT y el contador de intentos en memoria. La marca va primero para
 * que la ruta protegida, al ver que no hay sesión, vaya a `/login` en vez de reintentar el login.
 */
export function logout(queryClient: QueryClient): void {
  markLoggedOut()
  void queryClient.cancelQueries()
  queryClient.clear()
  clearSession()
}
