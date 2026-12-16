import createClient from 'openapi-fetch'
import type { paths } from './schema'

export interface ApiClientOptions {
  /** Origen del gateway (único origen permitido por `connect-src`). */
  baseUrl: string
  /** Devuelve el JWT que vive en memoria, o `null` si no hay sesión. Este módulo no lo guarda. */
  getAccessToken: () => string | null
}

/**
 * Cliente tipado de gateway.yaml. El JWT se pide en cada petición (nunca se almacena aquí) y
 * viaja como `Authorization: Bearer`; no hay cookies, así que nunca se usa `credentials: 'include'`.
 */
export function createApiClient({ baseUrl, getAccessToken }: ApiClientOptions) {
  const client = createClient<paths>({ baseUrl, credentials: 'omit' })
  client.use({
    onRequest({ request }) {
      const token = getAccessToken()
      if (token) request.headers.set('Authorization', `Bearer ${token}`)
      return request
    },
  })
  return client
}

export type ApiClient = ReturnType<typeof createApiClient>
