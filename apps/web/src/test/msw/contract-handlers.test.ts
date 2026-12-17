// @vitest-environment node
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parse } from 'yaml'
import { describe, expect, it } from 'vitest'
import { server } from './server'
import { CONTRACT_BASE_URL, contractHandlers, contractOperations, contractResponse } from './contract-handlers'

const spec = parse(readFileSync(fileURLToPath(new URL('../../../../../contracts/openapi/gateway.yaml', import.meta.url)), 'utf8'))
const HTTP_METHODS = ['get', 'put', 'post', 'delete', 'patch']
const specOperationIds: string[] = Object.values<Record<string, { operationId?: string }>>(spec.paths).flatMap((item) =>
  HTTP_METHODS.filter((m) => item[m]).map((m) => item[m]!.operationId!),
)

describe('handlers de MSW derivados de gateway.yaml', () => {
  it('cubren exactamente las operaciones del contrato: ni una más, ni una menos', () => {
    expect(contractOperations.map((o) => o.operationId).sort()).toEqual([...specOperationIds].sort())
    expect(contractHandlers()).toHaveLength(specOperationIds.length)
  })

  it('usan la URL del primer server del contrato como base', () => {
    expect(CONTRACT_BASE_URL).toBe(spec.servers[0].url)
  })

  it('GET /me responde 200 con el ejemplo del contrato (solo name y email)', async () => {
    server.use(...contractHandlers())

    const response = await fetch(`${CONTRACT_BASE_URL}/me`)

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ name: 'Ada Lovelace', email: 'ada@example.com' })
  })

  it('GET /tasks usa el ejemplo `vacia` cuando se pide por nombre', async () => {
    server.use(contractResponse('listTasks', { example: 'vacia' }))

    const response = await fetch(`${CONTRACT_BASE_URL}/tasks`)

    expect(await response.json()).toEqual({ items: [] })
  })

  it('GET /tasks usa el ejemplo `conSiguientePagina` con su nextCursor cuando se pide por nombre', async () => {
    server.use(contractResponse('listTasks', { example: 'conSiguientePagina' }))

    const body = (await (await fetch(`${CONTRACT_BASE_URL}/tasks?limit=2`)).json()) as { items: unknown[]; nextCursor?: string }

    expect(body.items).toHaveLength(2)
    expect(body.nextCursor).toMatch(/^[A-Za-z0-9_-]{1,512}$/)
  })

  it('permite simular un error documentado: GET /me 401 con el formato Error', async () => {
    server.use(contractResponse('getMe', { status: 401 }))

    const response = await fetch(`${CONTRACT_BASE_URL}/me`)

    expect(response.status).toBe(401)
    expect(await response.json()).toMatchObject({ code: 'unauthorized' })
  })

  it('POST /auth/token 400 invalid_grant sale del ejemplo `codigoInvalido`', async () => {
    server.use(contractResponse('exchangeToken', { status: 400, example: 'codigoInvalido' }))

    const response = await fetch(`${CONTRACT_BASE_URL}/auth/token`, { method: 'POST' })

    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ code: 'invalid_grant' })
  })

  it('DELETE /tasks/:id responde 204 sin cuerpo', async () => {
    server.use(...contractHandlers())

    const response = await fetch(`${CONTRACT_BASE_URL}/tasks/7Hq2mXa9PzRtLw3KbN1c`, { method: 'DELETE' })

    expect(response.status).toBe(204)
    expect(await response.text()).toBe('')
  })

  it('GET /auth/google responde 302 con el Location del contrato', async () => {
    server.use(...contractHandlers())

    const response = await fetch(`${CONTRACT_BASE_URL}/auth/google`, { redirect: 'manual' })

    expect(response.status).toBe(302)
    expect(response.headers.get('location')).toMatch(/^https:\/\/accounts\.google\.com\//)
  })

  it('rechaza pedir un estado o ejemplo que el contrato no documenta', () => {
    expect(() => contractResponse('getMe', { status: 418 })).toThrow(/418/)
    expect(() => contractResponse('getMe', { example: 'inexistente' })).toThrow(/inexistente/)
    expect(() => contractResponse('noExiste')).toThrow(/noExiste/)
  })

  it('una ruta fuera del contrato no tiene handler (onUnhandledFrame: error)', async () => {
    server.use(...contractHandlers())

    await expect(fetch(`${CONTRACT_BASE_URL}/logout`, { method: 'POST' })).rejects.toThrow()
  })
})
