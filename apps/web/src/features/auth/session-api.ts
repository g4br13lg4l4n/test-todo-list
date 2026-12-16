import { createApiClient, type ApiClient } from '../../api/client'
import { gatewayUrl } from './config'
import { getAccessToken } from './session'

/** Cliente de la API con la base de `VITE_GATEWAY_URL` y el JWT que vive en memoria (`Authorization: Bearer`). */
export function createSessionApi(): ApiClient {
  return createApiClient({ baseUrl: gatewayUrl().origin, getAccessToken })
}
