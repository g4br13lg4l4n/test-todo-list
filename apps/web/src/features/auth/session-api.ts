import type { QueryClient } from '@tanstack/react-query'
import { createApiClient, type ApiClient } from '../../api/client'
import { errorCode } from '../../api/errors'
import { gatewayUrl } from './config'
import { getAccessToken, resetSilentAttempts } from './session'
import { handleUnauthorized } from './unauthorized-policy'

const BEARER = /^Bearer (.+)$/

/**
 * Cliente de la API con la base de `VITE_GATEWAY_URL` y el JWT que vive en memoria (`Authorization: Bearer`).
 * Aplica la política de login.md: un `2xx` autenticado reinicia el contador de intentos silenciosos y un
 * `401` con `code: unauthorized` pasa por `handleUnauthorized`.
 *
 * Patrón de diseño: Interceptor (middleware del cliente HTTP) — `api.use` engancha la política de sesión a cada
 * respuesta, sin que ningún llamador tenga que repetirla.
 */
export function createSessionApi(queryClient: QueryClient): ApiClient {
  const api = createApiClient({ baseUrl: gatewayUrl().origin, getAccessToken })
  api.use({
    async onResponse({ request, response }) {
      const usedToken = BEARER.exec(request.headers.get('Authorization') ?? '')?.[1] ?? null
      if (response.ok) {
        if (usedToken) resetSilentAttempts()
        return undefined
      }
      if (response.status !== 401) return undefined
      const body: unknown = await response
        .clone()
        .json()
        .catch(() => undefined)
      if (errorCode(body) === 'unauthorized') handleUnauthorized(queryClient, usedToken)
      return undefined
    },
  })
  return api
}
