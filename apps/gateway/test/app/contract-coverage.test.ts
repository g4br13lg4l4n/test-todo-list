import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import request from 'supertest'
import { contractPath, loadOpenApi } from '../../src/contract/spec.js'
import { buildTestApp, type TestApp } from '../helpers/app.js'

const HTTP_METHODS = ['get', 'post', 'patch', 'delete'] as const

let t: TestApp
beforeAll(async () => {
  t = await buildTestApp()
})
afterAll(() => t.close())

describe('cobertura de gateway.yaml', () => {
  const doc = loadOpenApi(contractPath('gateway.yaml'))
  const operations = Object.entries(doc.paths).flatMap(([path, item]) =>
    HTTP_METHODS.filter((method) => (item as Record<string, unknown>)[method]).map((method) => ({ path, method })),
  )

  it('el contrato declara las 9 operaciones esperadas', () => {
    expect(operations).toHaveLength(9)
  })

  it.each(operations)('$method $path tiene ruta implementada', async ({ path, method }) => {
    const res = await request(t.app)[method](path.replace('{id}', 'abc'))
    // Una ruta inexistente responde 404 `invalid_request` con "ruta no encontrada"; las implementadas, otra cosa.
    expect(res.body).not.toEqual({ code: 'invalid_request', message: 'ruta no encontrada' })
  })

  it('no hay rutas fuera del contrato (sin logout, refresh ni health)', async () => {
    for (const [method, path] of [['post', '/auth/logout'], ['post', '/auth/refresh'], ['get', '/health']] as const) {
      const res = await request(t.app)[method](path)
      expect(res.status, `${method} ${path}`).toBe(404)
    }
  })
})
