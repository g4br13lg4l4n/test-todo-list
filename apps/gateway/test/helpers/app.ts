import { createHash, randomBytes } from 'node:crypto'
import request from 'supertest'
import type { Express } from 'express'
import { createApp } from '../../src/app.js'
import { loadConfig, type Config } from '../../src/config.js'
import { createFakeGoogle, type FakeGoogle } from './fake-google.js'
import { startFakeGo, type FakeGo } from './fake-go.js'
import { createFakeServiceTokens, type FakeServiceTokens } from './fake-id-token.js'
import { testEnv } from './env.js'

export const SPA_ORIGIN = 'http://localhost:5173'

export interface TestApp {
  app: Express
  go: FakeGo
  google: FakeGoogle
  config: Config
  /** Proveedor de ID token falso; solo se usa con GO_SERVICE_AUTH=cloudrun-iam. */
  serviceTokens: FakeServiceTokens
  /** Mensajes y metadatos que el gateway registró, ya serializados. */
  logs: string[]
  close(): Promise<void>
  /** Recorre el login completo por HTTP (con Google simulado) y devuelve el JWT emitido. */
  signIn(): Promise<{ accessToken: string; code: string; verifier: string; challenge: string; spaState: string }>
}

export async function buildTestApp(env: Record<string, string | undefined> = {}, clock?: () => Date): Promise<TestApp> {
  const go = await startFakeGo()
  const config = loadConfig(await testEnv({ TASKS_SERVICE_URL: go.url, TASKS_TIMEOUT_MS: '400', ...env }))
  const google = createFakeGoogle()
  const serviceTokens = createFakeServiceTokens()
  const logs: string[] = []
  const logger = { error: (message: string, meta?: Record<string, unknown>) => void logs.push(JSON.stringify({ message, ...meta })) }
  const app = createApp({ config, google, logger, serviceTokens, ...(clock ? { clock } : {}) })

  async function signIn() {
    const verifier = randomBytes(32).toString('base64url')
    const challenge = createHash('sha256').update(verifier).digest('base64url')
    const spaState = randomBytes(16).toString('base64url')
    await request(app).get('/auth/google').query({ code_challenge: challenge, code_challenge_method: 'S256', state: spaState }).expect(302)
    const callback = await request(app)
      .get('/auth/google/callback')
      .query({ state: google.lastAuthorization?.state, code: 'google-code' })
      .expect(302)
    const code = new URLSearchParams(new URL(callback.headers.location as string).hash.slice(1)).get('code') as string
    const token = await request(app).post('/auth/token').send({ code, code_verifier: verifier }).expect(200)
    return { accessToken: (token.body as { access_token: string }).access_token, code, verifier, challenge, spaState }
  }

  return { app, go, google, config, serviceTokens, logs, close: () => go.close(), signIn }
}
