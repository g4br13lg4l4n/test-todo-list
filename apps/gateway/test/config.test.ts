import { describe, expect, it } from 'vitest'
import { ConfigError, loadConfig } from '../src/config.js'
import { testEnv } from './helpers/env.js'

describe('loadConfig', () => {
  it('lee un entorno válido con valores por defecto seguros', async () => {
    const config = loadConfig(await testEnv())

    expect(config).toMatchObject({
      appEnv: 'local',
      port: 3000,
      jwtIssuer: 'http://localhost:3000',
      jwtAudience: 'todo-list-api-local',
      spaOrigin: 'http://localhost:5173',
      spaCallbackUrl: 'http://localhost:5173/auth/callback',
      tasksServiceUrl: 'http://localhost:8080',
      tasksTimeoutMs: 5000,
      bodyLimitBytes: 16 * 1024,
      trustProxy: false,
      swaggerUiEnabled: true,
    })
    expect(config.signingKeyId).toBeUndefined()
    expect(config.extraPublicJwks).toEqual([])
  })

  it.each([
    'JWT_ISSUER',
    'JWT_AUDIENCE',
    'SPA_ORIGIN',
    'SPA_CALLBACK_URL',
    'GOOGLE_CLIENT_ID',
    'GOOGLE_CLIENT_SECRET',
    'JWT_SIGNING_KEY',
    'TASKS_SERVICE_URL',
    'APP_ENV',
  ])('falla si falta %s y lo nombra en el error', async (name) => {
    const env = await testEnv({ [name]: undefined })

    expect(() => loadConfig(env)).toThrow(ConfigError)
    expect(() => loadConfig(env)).toThrow(name)
  })

  it('no incluye valores secretos en el mensaje de error', async () => {
    const env = await testEnv({ GOOGLE_CLIENT_SECRET: 'super-secreto-123', JWT_ISSUER: 'http://x/' })

    try {
      loadConfig(env)
      expect.unreachable()
    } catch (error) {
      expect(String((error as Error).message)).not.toContain('super-secreto-123')
      expect(String((error as Error).message)).not.toContain('BEGIN PRIVATE KEY')
    }
  })

  it('rechaza un JWT_ISSUER con barra final o que no es una URL http(s)', async () => {
    expect(() => loadConfig(awaitedEnv({ JWT_ISSUER: 'http://localhost:3000/' }))).toThrow('JWT_ISSUER')
    expect(() => loadConfig(awaitedEnv({ JWT_ISSUER: 'localhost:3000' }))).toThrow('JWT_ISSUER')
    expect(() => loadConfig(awaitedEnv({ JWT_ISSUER: 'ftp://gateway.example.com' }))).toThrow('JWT_ISSUER')
  })

  it('rechaza una audiencia que no corresponde al ambiente', async () => {
    const env = await testEnv({ APP_ENV: 'qa', JWT_AUDIENCE: 'todo-list-api-prod' })
    expect(() => loadConfig(env)).toThrow('JWT_AUDIENCE')
  })

  it('acepta la audiencia de cada ambiente', async () => {
    for (const appEnv of ['local', 'qa', 'prod'] as const) {
      const env = await testEnv({ APP_ENV: appEnv, JWT_AUDIENCE: `todo-list-api-${appEnv}` })
      expect(loadConfig(env).jwtAudience).toBe(`todo-list-api-${appEnv}`)
    }
  })

  it('exige que SPA_ORIGIN sea un origen exacto (sin ruta ni barra final ni comodín)', async () => {
    for (const bad of ['*', 'http://localhost:5173/', 'http://localhost:5173/app', 'localhost:5173']) {
      const env = await testEnv({ SPA_ORIGIN: bad })
      expect(() => loadConfig(env)).toThrow('SPA_ORIGIN')
    }
  })

  it('exige que SPA_CALLBACK_URL sea absoluta, sin fragmento y del origen del SPA', async () => {
    for (const bad of [
      '/auth/callback',
      'http://localhost:5173/auth/callback#x',
      'https://evil.example.com/auth/callback',
    ]) {
      const env = await testEnv({ SPA_CALLBACK_URL: bad })
      expect(() => loadConfig(env)).toThrow('SPA_CALLBACK_URL')
    }
  })

  it('limpia la barra final de TASKS_SERVICE_URL y rechaza URLs no http(s)', async () => {
    expect(loadConfig(await testEnv({ TASKS_SERVICE_URL: 'http://tasks:8080/' })).tasksServiceUrl).toBe('http://tasks:8080')
    await expect(testEnv({ TASKS_SERVICE_URL: 'tasks:8080' }).then(loadConfig)).rejects.toThrow('TASKS_SERVICE_URL')
  })

  it('interpreta TRUST_PROXY como booleano, número de saltos o expresión de Express', async () => {
    expect(loadConfig(await testEnv({ TRUST_PROXY: 'true' })).trustProxy).toBe(true)
    expect(loadConfig(await testEnv({ TRUST_PROXY: 'false' })).trustProxy).toBe(false)
    expect(loadConfig(await testEnv({ TRUST_PROXY: '1' })).trustProxy).toBe(1)
    expect(loadConfig(await testEnv({ TRUST_PROXY: 'loopback' })).trustProxy).toBe('loopback')
  })

  it('activa Swagger UI en local y qa, y nunca en prod', async () => {
    expect(loadConfig(await testEnv({ APP_ENV: 'qa', JWT_AUDIENCE: 'todo-list-api-qa' })).swaggerUiEnabled).toBe(true)
    const prod = { APP_ENV: 'prod', JWT_AUDIENCE: 'todo-list-api-prod' }
    expect(loadConfig(await testEnv(prod)).swaggerUiEnabled).toBe(false)
    expect(() => loadConfig(awaitedEnv({ ...prod, SWAGGER_UI_ENABLED: 'true' }))).toThrow('SWAGGER_UI_ENABLED')
    expect(loadConfig(await testEnv({ SWAGGER_UI_ENABLED: 'false' })).swaggerUiEnabled).toBe(false)
  })

  it('acepta \\n literales en la clave de firma (Secret Manager / variables de una línea)', async () => {
    const base = await testEnv()
    const oneLine = (base.JWT_SIGNING_KEY ?? '').trim().replaceAll('\n', '\\n')
    const config = loadConfig({ ...base, JWT_SIGNING_KEY: oneLine })
    expect(config.signingKeyPem).toContain('\n')
    expect(config.signingKeyPem).toContain('BEGIN PRIVATE KEY')
  })

  it('rechaza un PORT o un TASKS_TIMEOUT_MS fuera de rango', async () => {
    expect(() => loadConfig(awaitedEnv({ PORT: '70000' }))).toThrow('PORT')
    expect(() => loadConfig(awaitedEnv({ TASKS_TIMEOUT_MS: '0' }))).toThrow('TASKS_TIMEOUT_MS')
  })

  it('valida JWT_EXTRA_PUBLIC_JWKS: solo claves públicas EC P-256 con kid', async () => {
    const pub = { kty: 'EC', crv: 'P-256', x: 'f83OJ3D2xF1Bg8vub9tLe1gHMzV76e8Tus9uPHvRVEU', y: 'x_FEzRu9m36HLN_tue659LNpXW6pCyStikYjKIWI5a0', kid: 'old-1' }
    expect(loadConfig(await testEnv({ JWT_EXTRA_PUBLIC_JWKS: JSON.stringify([pub]) })).extraPublicJwks).toEqual([
      { ...pub, alg: 'ES256', use: 'sig' },
    ])
    for (const bad of [
      'no-es-json',
      JSON.stringify({ not: 'array' }),
      JSON.stringify([{ ...pub, d: 'secreto' }]),
      JSON.stringify([{ ...pub, kid: undefined }]),
      JSON.stringify([{ ...pub, crv: 'P-384' }]),
    ]) {
      const env = await testEnv({ JWT_EXTRA_PUBLIC_JWKS: bad })
      expect(() => loadConfig(env)).toThrow('JWT_EXTRA_PUBLIC_JWKS')
    }
  })
})

describe('autenticación servicio a servicio hacia Go (GO_SERVICE_AUTH)', () => {
  it('en local es none por defecto y la audiencia no aplica', async () => {
    const config = loadConfig(await testEnv())
    expect(config.goServiceAuth).toBe('none')
    expect(config.goServiceAudience).toBeUndefined()
  })

  it('con cloudrun-iam la audiencia es la URL base de Go, sin barra final', async () => {
    const config = loadConfig(await testEnv({ GO_SERVICE_AUTH: 'cloudrun-iam', TASKS_SERVICE_URL: 'https://tasks-abc-uc.a.run.app/' }))
    expect(config.goServiceAuth).toBe('cloudrun-iam')
    expect(config.goServiceAudience).toBe('https://tasks-abc-uc.a.run.app')
  })

  it('GO_SERVICE_AUDIENCE sustituye la audiencia por defecto', async () => {
    const config = loadConfig(
      await testEnv({ GO_SERVICE_AUTH: 'cloudrun-iam', TASKS_SERVICE_URL: 'https://tasks.example.com', GO_SERVICE_AUDIENCE: 'https://tasks-abc-uc.a.run.app' }),
    )
    expect(config.goServiceAudience).toBe('https://tasks-abc-uc.a.run.app')
  })

  it('rechaza una GO_SERVICE_AUDIENCE que no es una URL http(s)', () => {
    expect(() => loadConfig(awaitedEnv({ GO_SERVICE_AUTH: 'cloudrun-iam', GO_SERVICE_AUDIENCE: 'tasks' }))).toThrow('GO_SERVICE_AUDIENCE')
  })

  it('rechaza un valor desconocido', () => {
    expect(() => loadConfig(awaitedEnv({ GO_SERVICE_AUTH: 'iam' }))).toThrow('GO_SERVICE_AUTH')
  })

  it.each(['qa', 'prod'] as const)('en %s se niega a arrancar con GO_SERVICE_AUTH=none', async (appEnv) => {
    const overrides = { APP_ENV: appEnv, JWT_AUDIENCE: `todo-list-api-${appEnv}`, GO_SERVICE_AUTH: 'none' }
    expect(() => loadConfig(awaitedEnv(overrides))).toThrow(ConfigError)
    expect(() => loadConfig(awaitedEnv(overrides))).toThrow('GO_SERVICE_AUTH')
  })

  it.each(['qa', 'prod'] as const)('en %s tampoco arranca si GO_SERVICE_AUTH falta (el valor por defecto es none)', (appEnv) => {
    const overrides = { APP_ENV: appEnv, JWT_AUDIENCE: `todo-list-api-${appEnv}`, GO_SERVICE_AUTH: undefined }
    expect(() => loadConfig(awaitedEnv(overrides))).toThrow('GO_SERVICE_AUTH')
  })

  it.each(['qa', 'prod'] as const)('en %s arranca con cloudrun-iam', async (appEnv) => {
    const config = loadConfig(await testEnv({ APP_ENV: appEnv, JWT_AUDIENCE: `todo-list-api-${appEnv}`, GO_SERVICE_AUTH: 'cloudrun-iam' }))
    expect(config.goServiceAuth).toBe('cloudrun-iam')
  })
})

// `testEnv` es asíncrono por la generación de claves; para casos sincrónicos se reutiliza un entorno base.
const baseEnv = await testEnv()
function awaitedEnv(overrides: Record<string, string | undefined>): NodeJS.ProcessEnv {
  const env = { ...baseEnv }
  for (const [key, value] of Object.entries(overrides)) {
    if (value === undefined) delete env[key]
    else env[key] = value
  }
  return env
}
