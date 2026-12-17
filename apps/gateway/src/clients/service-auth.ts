// Identidad de servicio del gateway hacia Go (ADR 0002). El ID token de la cuenta de servicio se envía en
// `X-Serverless-Authorization`; `Authorization` sigue llevando el JWT del usuario, sin tocar.
//
// El token es un secreto de corta vida: nunca se registra ni se incluye en mensajes de error, y el error que
// se propaga es siempre genérico (sin el mensaje ni la causa del origen, que podrían contenerlo).

/**
 * Contrato de la identidad de servicio hacia Go.
 *
 * Patrón de diseño: Strategy — `app.ts` elige la implementación según `GO_SERVICE_AUTH` (ID token de Google con
 * `cloudrun-iam`, ninguna con `none`) y las pruebas inyectan un proveedor falso; `tasks-client.ts` solo conoce esta interfaz.
 */
export interface ServiceTokenProvider {
  /** ID token vigente de la cuenta de servicio, con la audiencia ya fijada por quien lo construye. */
  getIdToken(): Promise<string>
}

export class ServiceAuthError extends Error {
  constructor() {
    super('no se pudo obtener el ID token de servicio')
    this.name = 'ServiceAuthError'
  }
}

export interface CachedIdTokenProviderOptions {
  /** Obtiene un ID token nuevo (p. ej. del servidor de metadatos). */
  fetchIdToken: () => Promise<string>
  clock?: () => Date
  /** Se renueva cuando faltan menos de estos ms para `exp`. Por defecto 60 s (muy por encima del plazo hacia Go). */
  refreshMarginMs?: number
}

const DEFAULT_REFRESH_MARGIN_MS = 60_000
const JWT_SHAPE = /^[\w-]+\.[\w-]+\.[\w-]+$/

/** `exp` en ms del payload de un ID token de Google, sin verificar la firma: solo sirve para dimensionar la caché. */
function expiryOf(token: string): number | undefined {
  if (!JWT_SHAPE.test(token)) return undefined
  try {
    const payload = JSON.parse(Buffer.from(token.split('.')[1] as string, 'base64url').toString('utf8')) as { exp?: unknown }
    return typeof payload.exp === 'number' && Number.isFinite(payload.exp) ? payload.exp * 1000 : undefined
  } catch {
    return undefined
  }
}

/**
 * Patrón de diseño: Proxy de caché con deduplicación de peticiones (single-flight) — se interpone ante `fetchIdToken`: sirve
 * el token vigente desde memoria y las llamadas concurrentes durante una renovación comparten una sola promesa (`inFlight`).
 */
export function createCachedIdTokenProvider({
  fetchIdToken,
  clock = () => new Date(),
  refreshMarginMs = DEFAULT_REFRESH_MARGIN_MS,
}: CachedIdTokenProviderOptions): ServiceTokenProvider {
  let cached: { token: string; refreshAt: number } | undefined
  let inFlight: Promise<string> | undefined

  async function renew(): Promise<string> {
    let token: string
    try {
      token = await fetchIdToken()
    } catch {
      throw new ServiceAuthError()
    }
    const expiresAt = expiryOf(token)
    if (expiresAt === undefined) throw new ServiceAuthError()
    const refreshAt = expiresAt - refreshMarginMs
    // Un token que ya vence dentro del margen se usa una vez, pero no se guarda.
    cached = refreshAt > clock().getTime() ? { token, refreshAt } : undefined
    return token
  }

  return {
    getIdToken() {
      if (cached && clock().getTime() < cached.refreshAt) return Promise.resolve(cached.token)
      // Peticiones concurrentes comparten una sola obtención; un fallo no se cachea.
      inFlight ??= renew().finally(() => {
        inFlight = undefined
      })
      return inFlight
    },
  }
}
