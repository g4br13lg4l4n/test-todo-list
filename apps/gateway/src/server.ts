import { createApp } from './app.js'
import { ConfigError, loadConfig } from './config.js'
import { createGoogleOidcClient } from './modules/auth/google.js'

function main(): void {
  let config
  try {
    config = loadConfig(process.env)
  } catch (error) {
    if (error instanceof ConfigError) {
      process.stderr.write(`${error.message}\n`)
      process.exit(1)
    }
    throw error
  }

  const google = createGoogleOidcClient({
    clientId: config.googleClientId,
    clientSecret: config.googleClientSecret,
    redirectUri: `${config.jwtIssuer}/auth/google/callback`,
  })
  const app = createApp({ config, google })
  const server = app.listen(config.port, () => {
    process.stdout.write(`gateway (${config.appEnv}) escuchando en el puerto ${config.port}\n`)
  })

  const shutdown = (): void => {
    server.close(() => process.exit(0))
    setTimeout(() => process.exit(1), 10_000).unref()
  }
  process.on('SIGTERM', shutdown)
  process.on('SIGINT', shutdown)
}

main()
