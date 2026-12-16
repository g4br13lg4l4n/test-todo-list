import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import request from 'supertest'
import { buildTestApp, type TestApp } from '../helpers/app.js'

describe('Swagger UI habilitado (local y qa)', () => {
  let t: TestApp
  beforeAll(async () => {
    t = await buildTestApp({ APP_ENV: 'qa', JWT_AUDIENCE: 'todo-list-api-qa', JWT_ISSUER: 'https://gateway.qa.example.com' })
  })
  afterAll(() => t.close())

  it('sirve la página con su propia CSP sin scripts inline', async () => {
    const res = await request(t.app).get('/docs')

    expect(res.status).toBe(200)
    expect(res.headers['content-type']).toContain('text/html')
    expect(res.headers['x-content-type-options']).toBe('nosniff')
    const csp = res.headers['content-security-policy'] as string
    expect(csp).toContain("script-src 'self'")
    expect(csp).toContain("connect-src 'self'")
    expect(csp).toContain("frame-ancestors 'none'")
    expect(csp).not.toMatch(/script-src[^;]*'unsafe-inline'/)
    expect(csp).not.toContain('*')
    // Todo <script> de la página debe cargar un archivo propio: sin código inline.
    for (const tag of res.text.match(/<script[^>]*>/g) ?? []) expect(tag).toContain('src="/docs/')
    expect(res.text).not.toMatch(/<script[^>]*>\s*\S[^<]*<\/script>/)
  })

  it('sirve el bundle de Swagger UI y la especificación pública con el servidor del ambiente', async () => {
    const bundle = await request(t.app).get('/docs/swagger-ui-bundle.js')
    const css = await request(t.app).get('/docs/swagger-ui.css')
    const init = await request(t.app).get('/docs/init.js')
    const spec = await request(t.app).get('/docs/openapi.json')

    expect(bundle.status).toBe(200)
    expect(css.status).toBe(200)
    expect(init.status).toBe(200)
    expect(spec.status).toBe(200)
    expect(spec.body).toMatchObject({ openapi: '3.1.0', servers: [{ url: 'https://gateway.qa.example.com' }] })
    expect(Object.keys((spec.body as { paths: object }).paths)).toContain('/tasks')
    expect(spec.text).not.toContain('tasks.qa.internal')
  })

  it('no sirve archivos arbitrarios del paquete de Swagger UI', async () => {
    expect((await request(t.app).get('/docs/package.json')).status).toBe(404)
    expect((await request(t.app).get('/docs/..%2f..%2fpackage.json')).status).toBe(404)
  })

  it('la CSP de la API sigue siendo la estricta fuera de /docs', async () => {
    const res = await request(t.app).get('/.well-known/jwks.json')
    expect(res.headers['content-security-policy']).toContain("default-src 'none'")
  })
})

describe('Swagger UI desactivado en prod', () => {
  let t: TestApp
  beforeAll(async () => {
    t = await buildTestApp({ APP_ENV: 'prod', JWT_AUDIENCE: 'todo-list-api-prod' })
  })
  afterAll(() => t.close())

  it.each(['/docs', '/docs/', '/docs/openapi.json', '/docs/swagger-ui-bundle.js', '/docs/init.js'])('%s responde 404', async (path) => {
    const res = await request(t.app).get(path)
    expect(res.status).toBe(404)
    expect(res.headers['content-type']).toContain('application/json')
  })
})

describe('Swagger UI en local se puede apagar con el flag', () => {
  it('SWAGGER_UI_ENABLED=false lo desactiva', async () => {
    const t = await buildTestApp({ SWAGGER_UI_ENABLED: 'false' })
    try {
      expect((await request(t.app).get('/docs')).status).toBe(404)
    } finally {
      await t.close()
    }
  })
})
