import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { generateSigningKeyPem } from '../helpers/env.js'

const gatewayDir = fileURLToPath(new URL('../..', import.meta.url))

async function startServer(overrides: Record<string, string>) {
  const env: NodeJS.ProcessEnv = {
    PATH: process.env.PATH,
    SystemRoot: process.env.SystemRoot,
    APP_ENV: 'qa',
    PORT: '3999',
    JWT_ISSUER: 'https://gateway.qa.example.com',
    JWT_AUDIENCE: 'todo-list-api-qa',
    SPA_ORIGIN: 'https://app.qa.example.com',
    SPA_CALLBACK_URL: 'https://app.qa.example.com/auth/callback',
    GOOGLE_CLIENT_ID: 'id.apps.googleusercontent.com',
    GOOGLE_CLIENT_SECRET: 'secreto-de-prueba',
    JWT_SIGNING_KEY: (await generateSigningKeyPem()).replaceAll('\n', '\\n'),
    TASKS_SERVICE_URL: 'https://tasks.qa.example.com',
    ...overrides,
  }
  // `timeout` corta el servidor si arrancó (no debería ocurrir en los casos que esperan fallo).
  return spawnSync(process.execPath, ['--import', 'tsx', 'src/server.ts'], { cwd: gatewayDir, env, encoding: 'utf8', timeout: 8000 })
}

describe('arranque del servidor', () => {
  it.each(['qa', 'prod'])('en %s con GO_SERVICE_AUTH=none termina con código 1 y nombra la variable', async (appEnv) => {
    const result = await startServer({ APP_ENV: appEnv, JWT_AUDIENCE: `todo-list-api-${appEnv}`, GO_SERVICE_AUTH: 'none' })

    expect(result.status).toBe(1)
    expect(result.stderr).toContain('GO_SERVICE_AUTH')
    expect(result.stdout).not.toContain('escuchando')
    expect(result.stderr).not.toContain('secreto-de-prueba')
  }, 15_000)

  it('en qa sin GO_SERVICE_AUTH también falla (el valor por defecto es none)', async () => {
    const result = await startServer({})
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('GO_SERVICE_AUTH')
  }, 15_000)
})
