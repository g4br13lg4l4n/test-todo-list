import { GoogleAuth } from 'google-auth-library'

/**
 * Obtiene ID tokens de la cuenta de servicio del entorno (servidor de metadatos en Cloud Run) con la audiencia
 * dada. Es la única pieza que habla con GCP; la caché y la validación están en `service-auth.ts`.
 */
export function createGoogleIdTokenFetcher(audience: string): () => Promise<string> {
  const auth = new GoogleAuth()
  return async () => {
    const client = await auth.getIdTokenClient(audience)
    return client.idTokenProvider.fetchIdToken(audience)
  }
}
