import express, { type Express } from 'express'
import { createGoogleIdTokenFetcher } from './clients/google-id-token.js'
import { createCachedIdTokenProvider, type ServiceTokenProvider } from './clients/service-auth.js'
import { createTasksClient, type TasksClient } from './clients/tasks-client.js'
import type { Config } from './config.js'
import { contractPath, loadOpenApi } from './contract/spec.js'
import { ContractValidator } from './contract/validator.js'
import { errorHandler, notFound } from './http/error-handler.js'
import { apiHelmet, spaCors } from './http/security.js'
import { stderrLogger, type Logger } from './logger.js'
import type { GoogleOidcClient } from './modules/auth/google.js'
import { createKeyStore } from './modules/auth/keys.js'
import { createSealer } from './modules/auth/sealer.js'
import { createAuthService } from './modules/auth/service.js'
import { createTokenService } from './modules/auth/tokens.js'
import { authRoutes } from './routes/auth.js'
import type { RouteContext } from './routes/context.js'
import { docsRoutes } from './routes/docs.js'
import { meRoutes } from './routes/me.js'
import { tasksRoutes } from './routes/tasks.js'

export interface AppDependencies {
  config: Config
  google: GoogleOidcClient
  logger?: Logger
  clock?: () => Date
  /** Solo para pruebas; por defecto se construye con `TASKS_SERVICE_URL`. */
  tasksClient?: TasksClient
  /** Solo para pruebas: sustituye al ID token de Google. Se ignora con `GO_SERVICE_AUTH=none`. */
  serviceTokens?: ServiceTokenProvider
}

function serviceTokensFor(config: Config, override: ServiceTokenProvider | undefined): ServiceTokenProvider | undefined {
  if (config.goServiceAuth !== 'cloudrun-iam') return undefined
  return override ?? createCachedIdTokenProvider({ fetchIdToken: createGoogleIdTokenFetcher(config.goServiceAudience as string) })
}

export function createApp({ config, google, logger = stderrLogger, clock, tasksClient, serviceTokens }: AppDependencies): Express {
  const gatewaySpec = loadOpenApi(contractPath('gateway.yaml', config.gatewayContractPath))
  const gatewayValidator = new ContractValidator(gatewaySpec, { lenientQuery: ['googleLoginCallback'] })
  const tasksValidator = new ContractValidator(loadOpenApi(contractPath('tasks.yaml', config.tasksContractPath)))

  const clockOption = clock ? { clock } : {}
  const idTokens = serviceTokensFor(config, serviceTokens)
  const keys = createKeyStore(config)
  const sealer = createSealer({ keys, ...clockOption })
  const tokens = createTokenService({ keys, issuer: config.jwtIssuer, audience: config.jwtAudience, ...clockOption })
  const context: RouteContext = {
    validator: gatewayValidator,
    logger,
    keys,
    tokens,
    auth: createAuthService({ google, sealer, tokens, spaCallbackUrl: config.spaCallbackUrl }),
    tasks:
      tasksClient ??
      createTasksClient({
        baseUrl: config.tasksServiceUrl,
        timeoutMs: config.tasksTimeoutMs,
        validator: tasksValidator,
        logger,
        ...(idTokens ? { serviceTokens: idTokens } : {}),
      }),
  }

  const app = express()
  // Cloud Run: la IP real del cliente viene de X-Forwarded-For (necesario para el límite por IP de F2).
  app.set('trust proxy', config.trustProxy)
  app.disable('x-powered-by')
  app.set('etag', false)

  if (config.swaggerUiEnabled) app.use(docsRoutes(gatewaySpec, config.jwtIssuer))

  app.use(apiHelmet())
  app.use((_req, res, next) => {
    // Datos de usuario y tokens nunca se cachean; el JWKS público lo sobrescribe en su ruta.
    res.set('Cache-Control', 'no-store')
    next()
  })
  app.use(spaCors(config.spaOrigin))
  app.use(express.json({ limit: config.bodyLimitBytes }))

  app.use(authRoutes(context), meRoutes(context), tasksRoutes(context))
  app.use(notFound)
  app.use(errorHandler(logger))

  return app
}
