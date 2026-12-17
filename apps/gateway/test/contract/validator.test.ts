import { beforeAll, describe, expect, it } from 'vitest'
import { ContractValidator } from '../../src/contract/validator.js'
import { contractPath, loadOpenApi } from '../../src/contract/spec.js'

let gateway: ContractValidator
let tasks: ContractValidator

beforeAll(() => {
  gateway = new ContractValidator(loadOpenApi(contractPath('gateway.yaml')), { lenientQuery: ['googleLoginCallback'] })
  tasks = new ContractValidator(loadOpenApi(contractPath('tasks.yaml')))
})

const request = (operationId: string, input: { body?: unknown; query?: Record<string, unknown>; params?: Record<string, unknown> }) =>
  gateway.operation(operationId).validateRequest({ query: {}, params: {}, ...input })

describe('carga de contratos', () => {
  it('compila todas las operaciones de gateway.yaml y de tasks.yaml', () => {
    expect(gateway.operationIds().sort()).toEqual(
      ['createTask', 'deleteTask', 'exchangeToken', 'getJwks', 'getMe', 'googleLoginCallback', 'listTasks', 'startGoogleLogin', 'updateTask'],
    )
    expect(tasks.operationIds().sort()).toEqual(['createTask', 'deleteTask', 'listTasks', 'updateTask'])
  })

  it('falla con una operación inexistente', () => {
    expect(() => gateway.operation('noExiste')).toThrow(/noExiste/)
  })
})

describe('validación de peticiones: dos niveles como Go', () => {
  it('acepta cuerpos válidos', () => {
    expect(request('createTask', { body: { title: 'Comprar leche' } })).toBeUndefined()
    expect(request('createTask', { body: { title: 'Comprar leche', description: 'Entera' } })).toBeUndefined()
    expect(request('updateTask', { params: { id: '7Hq2mXa9PzRtLw3KbN1c' }, body: { completed: true } })).toBeUndefined()
    expect(request('updateTask', { params: { id: 'abc' }, body: { description: null } })).toBeUndefined()
  })

  it('PATCH {} no lo valida el gateway: lo decide Go', () => {
    expect(request('updateTask', { params: { id: 'abc' }, body: {} })).toBeUndefined()
  })

  it.each([
    ['campo desconocido (userId)', { title: 'x', userId: 'otro' }],
    ['tipo equivocado', { title: 5 }],
    ['falta el título', {}],
    ['description null en create', { title: 'x', description: null }],
    ['cuerpo que no es objeto', ['x']],
  ])('forma incorrecta (%s) es invalid_request', (_name, body) => {
    expect(request('createTask', { body })).toMatchObject({ code: 'invalid_request' })
  })

  it('un cuerpo ausente es invalid_request', () => {
    expect(request('createTask', {})).toMatchObject({ code: 'invalid_request' })
  })

  it('los campos de solo lectura se rechazan como campo desconocido', () => {
    for (const field of ['id', 'createdAt', 'updatedAt', 'completedAt', 'userId']) {
      const violation = request('updateTask', { params: { id: 'abc' }, body: { [field]: 'x' } })
      expect(violation).toMatchObject({ code: 'invalid_request' })
    }
  })

  it('límite incumplido es validation_failed con details por campo', () => {
    expect(request('createTask', { body: { title: '' } })).toEqual({
      code: 'validation_failed',
      message: 'datos inválidos',
      details: [{ field: 'title', message: 'es obligatorio' }],
    })
    expect(request('createTask', { body: { title: 'x'.repeat(201) } })).toMatchObject({
      code: 'validation_failed',
      details: [{ field: 'title', message: 'no puede superar 200 caracteres' }],
    })
    expect(request('createTask', { body: { title: 'ok', description: 'x'.repeat(2001) } })).toMatchObject({
      code: 'validation_failed',
      details: [{ field: 'description', message: 'no puede superar 2000 caracteres' }],
    })
    expect(request('updateTask', { params: { id: 'abc' }, body: { title: '' } })).toMatchObject({ code: 'validation_failed' })
  })

  it('si hay forma incorrecta y límite incumplido a la vez, prevalece invalid_request', () => {
    expect(request('createTask', { body: { title: '', userId: 'x' } })).toMatchObject({ code: 'invalid_request' })
  })

  it('un id de ruta mal formado es invalid_request', () => {
    for (const id of ['a/b', 'x'.repeat(65), 'con espacio', 'con%2e', '']) {
      expect(request('deleteTask', { params: { id } })).toMatchObject({ code: 'invalid_request' })
    }
    expect(request('deleteTask', { params: { id: 'Zk40sD8vQe1YtN6uOa2f' } })).toBeUndefined()
  })

  it('los parámetros de query inválidos son invalid_request, nunca 422', () => {
    const ok = { code_challenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM', code_challenge_method: 'S256', state: 'x7Qe2mLw9RtP4kZs1VbNc8Ya' }
    expect(request('startGoogleLogin', { query: ok })).toBeUndefined()
    expect(request('startGoogleLogin', { query: { ...ok, prompt: 'none' } })).toBeUndefined()
    for (const bad of [
      { ...ok, code_challenge_method: 'plain' },
      { ...ok, code_challenge: 'corto' },
      { ...ok, state: 'corto' },
      { ...ok, prompt: 'login' },
      { ...ok, redirect_uri: 'https://evil.example.com' },
      { ...ok, state: ['a'.repeat(20), 'b'.repeat(20)] },
      { code_challenge: ok.code_challenge, code_challenge_method: 'S256' },
    ]) {
      expect(request('startGoogleLogin', { query: bad })).toMatchObject({ code: 'invalid_request' })
    }
  })

  it('el callback tolera los parámetros extra que añade Google', () => {
    expect(
      request('googleLoginCallback', { query: { state: 'abc.def', code: '4/0Abc', scope: 'email', authuser: '0', hd: 'example.com' } }),
    ).toBeUndefined()
    expect(request('googleLoginCallback', { query: { code: '4/0Abc' } })).toMatchObject({ code: 'invalid_request' })
    expect(request('googleLoginCallback', { query: { state: 'a b' } })).toMatchObject({ code: 'invalid_request' })
  })

  it('los endpoints de tareas rechazan toda query no declarada (p. ej. userId)', () => {
    expect(request('listTasks', { query: { userId: 'otro' } })).toMatchObject({ code: 'invalid_request' })
    expect(request('listTasks', { query: { limit: '5', extra: 'x' } })).toMatchObject({ code: 'invalid_request' })
    expect(request('listTasks', { query: { limit: '0', userId: 'otro' } })).toMatchObject({ code: 'invalid_request' })
    expect(request('listTasks', { query: {} })).toBeUndefined()
    expect(request('createTask', { query: { limit: '5' }, body: { title: 'x' } })).toMatchObject({ code: 'invalid_request' })
  })

  describe('listTasks: limit y cursor (paginación)', () => {
    const cursor512 = 'a'.repeat(512)

    it('acepta limit como texto entero de 1 a 100 y un cursor base64url', () => {
      for (const limit of ['1', '20', '99', '100']) expect(request('listTasks', { query: { limit } })).toBeUndefined()
      for (const cursor of ['eyJjIjoxNzk3MzU5NDAwMDAwMDAwLCJpIjoiWms0MHNEOHZRZTFZdE42dU9hMmYifQ', 'a', 'A_-0', cursor512]) {
        expect(request('listTasks', { query: { cursor } })).toBeUndefined()
      }
      expect(request('listTasks', { query: { limit: '5', cursor: 'abc' } })).toBeUndefined()
    })

    it.each(['0', '101', '-1', '1.5', 'abc', '', ' 5', '5 ', '01', '+5', '1e2', '0x10', '99999999999999999999'])(
      'limit=%j es 422 validation_failed con details[0].field = limit',
      (limit) => {
        expect(request('listTasks', { query: { limit } })).toEqual({
          code: 'validation_failed',
          message: 'datos inválidos',
          details: [{ field: 'limit', message: 'debe ser un entero entre 1 y 100' }],
        })
      },
    )

    it('limit repetido o con forma de arreglo/objeto es 422 en limit', () => {
      for (const limit of [['1', '2'], ['5'], { a: '1' }]) {
        expect(request('listTasks', { query: { limit } })).toMatchObject({ code: 'validation_failed', details: [{ field: 'limit' }] })
      }
    })

    it.each([
      ['vacío', ''],
      ['de 513 caracteres', 'a'.repeat(513)],
      ['con espacio', 'ab cd'],
      ['con +', 'ab+cd'],
      ['con /', 'ab/cd'],
      ['con relleno =', 'abcd=='],
      ['con punto', 'ab.cd'],
      ['con acento', 'abcé'],
      ['repetido', ['abc', 'def']],
    ])('cursor %s es 422 validation_failed con details[0].field = cursor', (_name, cursor) => {
      const violation = request('listTasks', { query: { cursor } })
      expect(violation).toMatchObject({ code: 'validation_failed', message: 'datos inválidos', details: [{ field: 'cursor' }] })
    })

    it('los mensajes de error nunca repiten el valor recibido', () => {
      const violation = request('listTasks', { query: { cursor: 'x'.repeat(600) + '!', limit: 'SECRETO' } })
      expect(JSON.stringify(violation)).not.toContain('SECRETO')
      expect(JSON.stringify(violation)).not.toContain('xxxxx')
    })

    it('si fallan los dos, informa cada parámetro una vez', () => {
      const violation = request('listTasks', { query: { limit: '0', cursor: '' } })
      expect(violation).toMatchObject({ code: 'validation_failed' })
      expect(violation?.details?.map((d) => d.field).sort()).toEqual(['cursor', 'limit'])
    })
  })

  it('exchangeToken: 400 invalid_request ante forma o límites incorrectos (no declara 422)', () => {
    const verifier = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk'
    expect(request('exchangeToken', { body: { code: 'c1.abc.def', code_verifier: verifier } })).toBeUndefined()
    for (const body of [
      { code: 'c1.abc.def' },
      { code: 'c1.abc.def', code_verifier: 'x'.repeat(42) },
      { code: 'c1.abc.def', code_verifier: verifier, extra: 1 },
      { code: 'con espacios', code_verifier: verifier },
    ]) {
      expect(request('exchangeToken', { body })).toMatchObject({ code: 'invalid_request' })
    }
  })

  it('no refleja valores del cliente en el mensaje salvo nombres de campo acotados', () => {
    const violation = request('createTask', { body: { title: 'x', '<script>alert(1)</script>': 1 } })
    expect(violation?.message).not.toContain('<script>')
  })
})

describe('validación de respuestas de Go contra tasks.yaml', () => {
  const task = {
    id: '7Hq2mXa9PzRtLw3KbN1c',
    title: 'Comprar leche',
    completed: false,
    createdAt: '2026-12-16T09:00:00Z',
    updatedAt: '2026-12-16T09:00:00Z',
  }
  const response = (operationId: string, status: number, body?: unknown) => tasks.operation(operationId).validateResponse(status, body)

  it('acepta respuestas conformes, con completedAt omitido o null', () => {
    expect(response('createTask', 201, task)).toBeUndefined()
    expect(response('updateTask', 200, { ...task, completedAt: null })).toBeUndefined()
    expect(response('listTasks', 200, { items: [task, { ...task, completed: true, completedAt: '2026-12-16T15:04:05Z' }] })).toBeUndefined()
    expect(response('listTasks', 200, { items: [] })).toBeUndefined()
  })

  it('204 sin cuerpo en deleteTask', () => {
    expect(response('deleteTask', 204, undefined)).toBeUndefined()
  })

  it('rechaza (no limpia) campos extra, fechas inválidas, tipos erróneos y userId', () => {
    expect(response('createTask', 201, { ...task, userId: 'u1' })).toBeDefined()
    expect(response('createTask', 201, { ...task, createdAt: 'ayer' })).toBeDefined()
    expect(response('createTask', 201, { ...task, completed: 'no' })).toBeDefined()
    expect(response('listTasks', 200, [task])).toBeDefined()
    expect(response('createTask', 201, undefined)).toBeDefined()
  })

  it('rechaza estados que el contrato no declara para la operación', () => {
    expect(tasks.operation('listTasks').isDeclared(200)).toBe(true)
    expect(tasks.operation('listTasks').isDeclared(404)).toBe(false)
    expect(response('listTasks', 418, { code: 'internal_error', message: 'x' })).toBeDefined()
    expect(response('listTasks', 404, { code: 'task_not_found', message: 'x' })).toBeDefined()
  })

  it('valida el esquema Error de los estados de error, incluidos los details de 422', () => {
    expect(response('createTask', 422, { code: 'validation_failed', message: 'datos inválidos', details: [{ field: 'title', message: 'es obligatorio' }] })).toBeUndefined()
    expect(response('createTask', 422, { code: 'otro_codigo', message: 'x' })).toBeDefined()
    expect(response('createTask', 401, { code: 'unauthorized', message: 'x' })).toBeUndefined()
  })
})

describe('validación de respuestas propias contra gateway.yaml', () => {
  it('acepta TokenResponse, Me y JWKS conformes y rechaza los que no', () => {
    const token = 'aaa.bbb.ccc'
    expect(gateway.operation('exchangeToken').validateResponse(200, { access_token: token, token_type: 'Bearer', expires_in: 900 })).toBeUndefined()
    expect(gateway.operation('exchangeToken').validateResponse(200, { access_token: token, token_type: 'Bearer', expires_in: 900, refresh_token: 'x' })).toBeDefined()
    expect(gateway.operation('getMe').validateResponse(200, { name: 'Ada', email: 'ada@example.com' })).toBeUndefined()
    expect(gateway.operation('getMe').validateResponse(200, { name: 'Ada', email: 'ada@example.com', picture: 'x' })).toBeDefined()
    expect(gateway.operation('getMe').validateResponse(200, { name: 'Ada', email: 'no-es-correo' })).toBeDefined()
    const jwk = { kty: 'EC', crv: 'P-256', alg: 'ES256', use: 'sig', kid: 'k', x: 'f83OJ3D2xF1Bg8vub9tLe1gHMzV76e8Tus9uPHvRVEU', y: 'x_FEzRu9m36HLN_tue659LNpXW6pCyStikYjKIWI5a0' }
    expect(gateway.operation('getJwks').validateResponse(200, { keys: [jwk] })).toBeUndefined()
    expect(gateway.operation('getJwks').validateResponse(200, { keys: [{ ...jwk, d: 'secreto' }] })).toBeDefined()
  })

  it('las respuestas sin cuerpo JSON declarado (302) no se validan', () => {
    expect(gateway.operation('startGoogleLogin').validateResponse(302, undefined)).toBeUndefined()
  })
})
