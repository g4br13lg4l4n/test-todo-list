import { exportPKCS8, generateKeyPair } from 'jose'

/** Genera una clave ES256 en memoria: ninguna prueba usa claves versionadas. */
export async function generateSigningKeyPem(): Promise<string> {
  const { privateKey } = await generateKeyPair('ES256', { extractable: true })
  return exportPKCS8(privateKey)
}

/** Entorno válido y completo para `loadConfig`; cada prueba sobrescribe lo que necesita. */
export async function testEnv(overrides: Record<string, string | undefined> = {}): Promise<NodeJS.ProcessEnv> {
  const env: NodeJS.ProcessEnv = {
    APP_ENV: 'local',
    PORT: '3000',
    JWT_ISSUER: 'http://localhost:3000',
    JWT_AUDIENCE: 'todo-list-api-local',
    SPA_ORIGIN: 'http://localhost:5173',
    SPA_CALLBACK_URL: 'http://localhost:5173/auth/callback',
    GOOGLE_CLIENT_ID: 'test-client-id.apps.googleusercontent.com',
    GOOGLE_CLIENT_SECRET: 'test-client-secret',
    JWT_SIGNING_KEY: await generateSigningKeyPem(),
    TASKS_SERVICE_URL: 'http://localhost:8080',
  }
  // qa y prod exigen GO_SERVICE_AUTH=cloudrun-iam (ADR 0002); la suite nunca llama a GCP: usa un proveedor falso.
  if ((overrides.APP_ENV === 'qa' || overrides.APP_ENV === 'prod') && !('GO_SERVICE_AUTH' in overrides)) env.GO_SERVICE_AUTH = 'cloudrun-iam'
  for (const [key, value] of Object.entries(overrides)) {
    if (value === undefined) delete env[key]
    else env[key] = value
  }
  return env
}
