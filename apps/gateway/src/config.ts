// Configuración por variables de entorno. Falla al arrancar con todos los problemas a la vez
// y nunca incluye valores en el mensaje (pueden ser secretos).

export type AppEnv = 'local' | 'qa' | 'prod'

/** Cómo se identifica el gateway ante Go: sin identidad (local) o con ID token de la cuenta de servicio (ADR 0002). */
export type GoServiceAuth = 'none' | 'cloudrun-iam'

export interface PublicJwk {
  kty: 'EC'
  crv: 'P-256'
  alg: 'ES256'
  use: 'sig'
  kid: string
  x: string
  y: string
}

export interface Config {
  appEnv: AppEnv
  port: number
  /** URL pública del gateway, sin barra final. Es el `iss` del JWT y base del `redirect_uri` de Google. */
  jwtIssuer: string
  jwtAudience: string
  spaOrigin: string
  spaCallbackUrl: string
  googleClientId: string
  googleClientSecret: string
  /** Clave privada ES256 en PKCS#8 PEM. En producción llega de Secret Manager. */
  signingKeyPem: string
  /** `kid` explícito; si falta se deriva del thumbprint de la clave pública (RFC 7638). */
  signingKeyId: string | undefined
  /** Claves públicas adicionales que se publican en el JWKS (anterior o próxima en una rotación). */
  extraPublicJwks: PublicJwk[]
  tasksServiceUrl: string
  tasksTimeoutMs: number
  goServiceAuth: GoServiceAuth
  /** Audiencia del ID token: URL base de Go, o `GO_SERVICE_AUDIENCE`. Solo con `cloudrun-iam`. */
  goServiceAudience: string | undefined
  bodyLimitBytes: number
  trustProxy: boolean | number | string
  swaggerUiEnabled: boolean
  /** Rutas de los contratos OpenAPI; por defecto, `contracts/openapi/` del monorepo. */
  gatewayContractPath: string | undefined
  tasksContractPath: string | undefined
}

export class ConfigError extends Error {
  readonly problems: string[]

  constructor(problems: string[]) {
    super(`Configuración inválida:\n- ${problems.join('\n- ')}`)
    this.name = 'ConfigError'
    this.problems = problems
  }
}

const APP_ENVS: readonly AppEnv[] = ['local', 'qa', 'prod']
const GO_SERVICE_AUTHS: readonly GoServiceAuth[] = ['none', 'cloudrun-iam']
const BODY_LIMIT_BYTES = 16 * 1024

function parseUrl(value: string): URL | undefined {
  try {
    const url = new URL(value)
    return url.protocol === 'http:' || url.protocol === 'https:' ? url : undefined
  } catch {
    return undefined
  }
}

function parseInteger(value: string): number | undefined {
  return /^\d+$/.test(value) ? Number(value) : undefined
}

function parseTrustProxy(value: string | undefined): boolean | number | string {
  const raw = value?.trim()
  if (!raw || raw === 'false') return false
  if (raw === 'true') return true
  const hops = parseInteger(raw)
  return hops ?? raw
}

function parseExtraJwks(raw: string | undefined, problems: string[]): PublicJwk[] {
  if (!raw?.trim()) return []
  const fail = (reason: string): PublicJwk[] => {
    problems.push(`JWT_EXTRA_PUBLIC_JWKS ${reason}`)
    return []
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return fail('no es JSON válido')
  }
  if (!Array.isArray(parsed)) return fail('debe ser un arreglo JSON de claves públicas')
  const keys: PublicJwk[] = []
  for (const item of parsed as unknown[]) {
    const jwk = item as Record<string, unknown> | null
    const base64url = /^[A-Za-z0-9_-]{43}$/
    const valid =
      jwk !== null &&
      typeof jwk === 'object' &&
      jwk.kty === 'EC' &&
      jwk.crv === 'P-256' &&
      !('d' in jwk) &&
      typeof jwk.kid === 'string' &&
      jwk.kid.length > 0 &&
      jwk.kid.length <= 64 &&
      typeof jwk.x === 'string' &&
      base64url.test(jwk.x) &&
      typeof jwk.y === 'string' &&
      base64url.test(jwk.y)
    if (!valid) return fail('solo admite claves públicas EC P-256 con kid, x e y (sin el parámetro privado d)')
    keys.push({ kty: 'EC', crv: 'P-256', alg: 'ES256', use: 'sig', kid: jwk.kid as string, x: jwk.x as string, y: jwk.y as string })
  }
  if (new Set(keys.map((key) => key.kid)).size !== keys.length) return fail('tiene kid repetidos')
  if (keys.length > 3) return fail('admite como máximo 3 claves (el JWKS publica 4 como máximo con la de firma)')
  return keys
}

export function loadConfig(env: NodeJS.ProcessEnv): Config {
  const problems: string[] = []
  const text = (name: string): string => {
    const value = env[name]?.trim()
    if (!value) problems.push(`${name} es obligatoria`)
    return value ?? ''
  }

  const appEnvRaw = text('APP_ENV')
  const appEnv = APP_ENVS.find((candidate) => candidate === appEnvRaw)
  if (appEnvRaw && !appEnv) problems.push(`APP_ENV debe ser una de: ${APP_ENVS.join(', ')}`)

  const jwtIssuer = text('JWT_ISSUER')
  if (jwtIssuer && (!parseUrl(jwtIssuer) || jwtIssuer.endsWith('/'))) {
    problems.push('JWT_ISSUER debe ser una URL http(s) absoluta sin barra final')
  }

  const jwtAudience = text('JWT_AUDIENCE')
  if (appEnv && jwtAudience && jwtAudience !== `todo-list-api-${appEnv}`) {
    problems.push(`JWT_AUDIENCE debe ser todo-list-api-${appEnv} para APP_ENV=${appEnv}`)
  }

  const spaOrigin = text('SPA_ORIGIN')
  if (spaOrigin) {
    const url = parseUrl(spaOrigin)
    if (!url || url.origin !== spaOrigin) problems.push('SPA_ORIGIN debe ser un origen exacto (esquema://host[:puerto], sin ruta ni barra final)')
  }

  const spaCallbackUrl = text('SPA_CALLBACK_URL')
  if (spaCallbackUrl) {
    const url = parseUrl(spaCallbackUrl)
    if (!url || url.hash || (spaOrigin && url.origin !== spaOrigin)) {
      problems.push('SPA_CALLBACK_URL debe ser una URL absoluta del origen del SPA, sin fragmento')
    }
  }

  const googleClientId = text('GOOGLE_CLIENT_ID')
  const googleClientSecret = text('GOOGLE_CLIENT_SECRET')
  const signingKeyPem = text('JWT_SIGNING_KEY').replaceAll('\\n', '\n')

  const tasksServiceRaw = text('TASKS_SERVICE_URL')
  const tasksServiceUrl = tasksServiceRaw.replace(/\/+$/, '')
  if (tasksServiceRaw && !parseUrl(tasksServiceUrl)) problems.push('TASKS_SERVICE_URL debe ser una URL http(s) absoluta')

  const goServiceAuthRaw = env.GO_SERVICE_AUTH?.trim() || 'none'
  const goServiceAuth = GO_SERVICE_AUTHS.find((candidate) => candidate === goServiceAuthRaw)
  if (!goServiceAuth) problems.push(`GO_SERVICE_AUTH debe ser una de: ${GO_SERVICE_AUTHS.join(', ')}`)
  // ADR 0002: Go es privado en qa y prod; sin identidad de servicio no se arranca (no se despliega sin protección por olvido).
  if (goServiceAuth === 'none' && (appEnv === 'qa' || appEnv === 'prod')) {
    problems.push(`GO_SERVICE_AUTH no puede ser none con APP_ENV=${appEnv}: usa cloudrun-iam`)
  }
  const goServiceAudienceRaw = env.GO_SERVICE_AUDIENCE?.trim().replace(/\/+$/, '')
  if (goServiceAudienceRaw && !parseUrl(goServiceAudienceRaw)) problems.push('GO_SERVICE_AUDIENCE debe ser una URL http(s) absoluta')
  const goServiceAudience = goServiceAuth === 'cloudrun-iam' ? goServiceAudienceRaw || tasksServiceUrl : undefined

  const port = env.PORT?.trim() ? parseInteger(env.PORT.trim()) : 3000
  if (port === undefined || port < 1 || port > 65535) problems.push('PORT debe ser un entero entre 1 y 65535')

  const timeout = env.TASKS_TIMEOUT_MS?.trim() ? parseInteger(env.TASKS_TIMEOUT_MS.trim()) : 5000
  if (timeout === undefined || timeout < 1 || timeout > 60_000) problems.push('TASKS_TIMEOUT_MS debe ser un entero entre 1 y 60000')

  const swaggerRaw = env.SWAGGER_UI_ENABLED?.trim().toLowerCase()
  if (swaggerRaw && swaggerRaw !== 'true' && swaggerRaw !== 'false') problems.push('SWAGGER_UI_ENABLED debe ser true o false')
  const swaggerUiEnabled = swaggerRaw ? swaggerRaw === 'true' : appEnv !== 'prod'
  if (appEnv === 'prod' && swaggerUiEnabled) problems.push('SWAGGER_UI_ENABLED no puede ser true en prod')

  const extraPublicJwks = parseExtraJwks(env.JWT_EXTRA_PUBLIC_JWKS, problems)

  if (problems.length > 0 || !appEnv) throw new ConfigError(problems)

  return {
    appEnv,
    port: port as number,
    jwtIssuer,
    jwtAudience,
    spaOrigin,
    spaCallbackUrl,
    googleClientId,
    googleClientSecret,
    signingKeyPem,
    signingKeyId: env.JWT_SIGNING_KEY_ID?.trim() || undefined,
    extraPublicJwks,
    tasksServiceUrl,
    tasksTimeoutMs: timeout as number,
    goServiceAuth: goServiceAuth as GoServiceAuth,
    goServiceAudience,
    bodyLimitBytes: BODY_LIMIT_BYTES,
    trustProxy: parseTrustProxy(env.TRUST_PROXY),
    swaggerUiEnabled,
    gatewayContractPath: env.OPENAPI_GATEWAY_PATH?.trim() || undefined,
    tasksContractPath: env.OPENAPI_TASKS_PATH?.trim() || undefined,
  }
}
