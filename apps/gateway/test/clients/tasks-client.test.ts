import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createTasksClient, UpstreamTimeoutError, UpstreamUnavailableError, type TasksClient } from '../../src/clients/tasks-client.js'
import { ContractValidator } from '../../src/contract/validator.js'
import { contractPath, loadOpenApi } from '../../src/contract/spec.js'
import { createFakeServiceTokens } from '../helpers/fake-id-token.js'
import { startFakeGo, type FakeGo, type FakeReply, type RecordedRequest } from '../helpers/fake-go.js'

const task = {
  id: '7Hq2mXa9PzRtLw3KbN1c',
  title: 'Comprar leche',
  completed: false,
  createdAt: '2026-12-16T09:00:00Z',
  updatedAt: '2026-12-16T09:00:00Z',
}
const AUTH = 'Bearer aaa.bbb.ccc'

/** Respuesta conforme a tasks.yaml para cada operación. */
const conformant = (request: RecordedRequest): FakeReply => {
  if (request.method === 'DELETE') return { status: 204 }
  if (request.method === 'POST') return { status: 201, body: task }
  if (request.method === 'PATCH') return { status: 200, body: task }
  return { status: 200, body: { items: [task] } }
}

let go: FakeGo
let client: TasksClient
const validator = new ContractValidator(loadOpenApi(contractPath('tasks.yaml')))

beforeAll(async () => {
  go = await startFakeGo()
  client = createTasksClient({ baseUrl: go.url, timeoutMs: 400, validator })
})
afterAll(async () => go.close())
beforeEach(() => {
  go.requests.length = 0
  go.reply(conformant)
})

describe('reenvío hacia Go', () => {
  it('reenvía Authorization tal cual, sin interpretarlo', async () => {
    const odd = 'Bearer no.es.un-jwt-valido  '
    await client.listTasks(odd)
    expect(go.requests[0]!.headers.authorization).toBe(odd.trim())
  })

  it('solo envía Authorization, Accept y Content-Type: ninguna cabecera de identidad ni cookie', async () => {
    await client.createTask(AUTH, { title: 'x' })
    const names = Object.keys(go.requests[0]!.headers)

    expect(names).toEqual(expect.arrayContaining(['authorization', 'accept', 'content-type']))
    for (const forbidden of ['cookie', 'x-user-id', 'x-userid', 'x-forwarded-user', 'x-goog-authenticated-user-email', 'x-forwarded-for']) {
      expect(names).not.toContain(forbidden)
    }
  })

  it('usa las rutas y métodos de tasks.yaml', async () => {
    await client.listTasks(AUTH)
    await client.createTask(AUTH, { title: 'x', description: 'y' })
    await client.updateTask(AUTH, 'Zk40sD8vQe1YtN6uOa2f', { completed: true })
    await client.deleteTask(AUTH, 'Zk40sD8vQe1YtN6uOa2f')

    expect(go.requests.map((r) => `${r.method} ${r.url}`)).toEqual([
      'GET /tasks',
      'POST /tasks',
      'PATCH /tasks/Zk40sD8vQe1YtN6uOa2f',
      'DELETE /tasks/Zk40sD8vQe1YtN6uOa2f',
    ])
    expect(go.requests[1]!.json).toEqual({ title: 'x', description: 'y' })
    expect(go.requests[2]!.json).toEqual({ completed: true })
  })

  it('nunca añade userId a la URL, la query ni el cuerpo', async () => {
    await client.listTasks(AUTH)
    await client.createTask(AUTH, { title: 'x' })
    await client.updateTask(AUTH, 'abc', { title: 'y' })
    await client.deleteTask(AUTH, 'abc')

    for (const request of go.requests) {
      expect(request.url.toLowerCase()).not.toContain('userid')
      expect(request.url).not.toContain('?')
      expect(request.rawBody.toLowerCase()).not.toContain('userid')
    }
  })

  it('reenvía limit y cursor sin modificarlos y sin añadir ningún otro parámetro', async () => {
    const cursor = 'eyJjIjoxNzk3MzU5NDAwMDAwMDAwLCJpIjoiWms0MHNEOHZRZTFZdE42dU9hMmYifQ'
    await client.listTasks(AUTH, { limit: '5', cursor })
    await client.listTasks(AUTH, { cursor })
    await client.listTasks(AUTH, { limit: '100' })
    await client.listTasks(AUTH, {})

    expect(go.requests.map((r) => r.url)).toEqual([
      `/tasks?limit=5&cursor=${cursor}`,
      `/tasks?cursor=${cursor}`,
      '/tasks?limit=100',
      '/tasks',
    ])
    for (const request of go.requests) expect(request.url.toLowerCase()).not.toContain('userid')
  })

  it('codifica los valores de la query: un cursor hostil no puede añadir parámetros', async () => {
    await client.listTasks(AUTH, { cursor: 'a b&userId=otro#x', limit: '5&userId=otro' })

    const url = new URL(go.requests[0]!.url, 'http://go.test')
    expect([...url.searchParams.keys()]).toEqual(['limit', 'cursor'])
    expect(url.searchParams.get('cursor')).toBe('a b&userId=otro#x')
    expect(url.searchParams.get('limit')).toBe('5&userId=otro')
  })

  it('devuelve nextCursor tal como lo da Go, y solo si lo da', async () => {
    go.reply(() => ({ status: 200, body: { items: [task], nextCursor: 'abc_-123' } }))
    expect(await client.listTasks(AUTH, { limit: '1' })).toEqual({ status: 200, body: { items: [task], nextCursor: 'abc_-123' } })

    go.reply(() => ({ status: 200, body: { items: [] } }))
    expect(await client.listTasks(AUTH)).toEqual({ status: 200, body: { items: [] } })
  })

  it('un 422 de Go en listTasks es una respuesta declarada, no un fallo del upstream', async () => {
    const body = { code: 'validation_failed', message: 'datos inválidos', details: [{ field: 'cursor', message: 'cursor inválido' }] }
    go.reply(() => ({ status: 422, body }))
    expect(await client.listTasks(AUTH, { cursor: 'abc' })).toEqual({ status: 422, body })
  })

  it('un nextCursor fuera de contrato (vacío, null, de más de 512) es UpstreamUnavailableError', async () => {
    for (const nextCursor of ['', null, 'a'.repeat(513)]) {
      go.reply(() => ({ status: 200, body: { items: [], nextCursor } }))
      await expect(client.listTasks(AUTH)).rejects.toBeInstanceOf(UpstreamUnavailableError)
    }
  })

  it('codifica el id en la ruta', async () => {
    go.reply(() => ({ status: 404, body: { code: 'task_not_found', message: 'x' } }))
    await client.deleteTask(AUTH, '../admin')
    expect(go.requests[0]!.url).toBe('/tasks/..%2Fadmin')
  })
})

describe('validación de la respuesta contra tasks.yaml', () => {
  it('devuelve estado y cuerpo de respuestas conformes, incluidos los errores declarados', async () => {
    expect(await client.listTasks(AUTH)).toEqual({ status: 200, body: { items: [task] } })

    go.reply(() => ({ status: 404, body: { code: 'task_not_found', message: 'tarea no encontrada' } }))
    expect(await client.deleteTask(AUTH, 'abc')).toEqual({ status: 404, body: { code: 'task_not_found', message: 'tarea no encontrada' } })

    go.reply(() => ({ status: 204 }))
    expect(await client.deleteTask(AUTH, 'abc')).toEqual({ status: 204, body: undefined })
  })

  it.each([
    ['campo extra (userId)', { status: 200, body: { items: [{ ...task, userId: 'u1' }] } }],
    ['fecha inválida', { status: 200, body: { items: [{ ...task, createdAt: 'ayer' }] } }],
    ['lista como arreglo desnudo', { status: 200, body: [task] }],
    ['estado no declarado', { status: 418, body: { code: 'internal_error', message: 'x' } }],
    ['404 en listTasks (no declarado)', { status: 404, body: { code: 'task_not_found', message: 'x' } }],
    ['código de error desconocido', { status: 500, body: { code: 'boom', message: 'x' } }],
    ['no es JSON', { status: 200, raw: '<html>', headers: { 'content-type': 'text/html' } }],
    ['cuerpo vacío donde se espera JSON', { status: 200 }],
    ['redirección', { status: 302, headers: { location: 'http://evil.example.com' } }],
  ])('respuesta fuera de contrato (%s) es UpstreamUnavailableError', async (_name, reply) => {
    go.reply(() => reply)
    await expect(client.listTasks(AUTH)).rejects.toBeInstanceOf(UpstreamUnavailableError)
  })
})

describe('fallos de red', () => {
  it('Go que no responde a tiempo es UpstreamTimeoutError', async () => {
    go.reply(() => ({ status: 200, body: { items: [] }, delayMs: 1500 }))
    await expect(client.listTasks(AUTH)).rejects.toBeInstanceOf(UpstreamTimeoutError)
  })

  it('Go inaccesible es UpstreamUnavailableError', async () => {
    const dead = createTasksClient({ baseUrl: 'http://127.0.0.1:1', timeoutMs: 400, validator })
    await expect(dead.listTasks(AUTH)).rejects.toBeInstanceOf(UpstreamUnavailableError)
  })
})

describe('identidad de servicio hacia Go (ADR 0002)', () => {
  it('sin proveedor (GO_SERVICE_AUTH=none) no añade X-Serverless-Authorization', async () => {
    await client.listTasks(AUTH)
    expect(go.requests[0]!.headers['x-serverless-authorization']).toBeUndefined()
  })

  it('con proveedor, cada operación lleva ambas cabeceras y Authorization llega idéntica', async () => {
    const tokens = createFakeServiceTokens()
    const withIam = createTasksClient({ baseUrl: go.url, timeoutMs: 400, validator, serviceTokens: tokens })

    await withIam.listTasks(AUTH)
    await withIam.createTask(AUTH, { title: 'x' })
    await withIam.updateTask(AUTH, 'abc', { completed: true })
    await withIam.deleteTask(AUTH, 'abc')

    expect(go.requests).toHaveLength(4)
    for (const request of go.requests) {
      expect(request.headers.authorization).toBe(AUTH)
      expect(request.headers['x-serverless-authorization']).toBe(`Bearer ${tokens.token}`)
    }
  })

  it('si el proveedor falla es UpstreamUnavailableError, no llama a Go sin identidad y no filtra el token', async () => {
    const tokens = createFakeServiceTokens()
    tokens.failNext = true
    const withIam = createTasksClient({ baseUrl: go.url, timeoutMs: 400, validator, serviceTokens: tokens })

    const error = await withIam.listTasks(AUTH).catch((e: unknown) => e)

    expect(error).toBeInstanceOf(UpstreamUnavailableError)
    expect(String((error as Error).message)).not.toContain(tokens.token)
    expect(go.requests).toHaveLength(0)
  })
})
