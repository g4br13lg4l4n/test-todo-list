import { HttpResponse } from 'msw'
import type { Task } from '../features/tasks/types'
import { contractJson, contractRoute } from './msw/contract-handlers'

export type TaskOperation = 'listTasks' | 'createTask' | 'updateTask' | 'deleteTask'

export interface RecordedRequest {
  operation: TaskOperation
  method: string
  search: string
  authorization: string | null
  credentials: string
  /** Cuerpo JSON recibido (`undefined` si no lo había). */
  body: unknown
  /** `id` de la ruta, en `PATCH` y `DELETE`. */
  id?: string
}

export interface InterceptContext {
  request: RecordedRequest
  /** Número de orden (desde 1) de esta petición entre las de su operación. */
  count: number
}

/** Devuelve una respuesta para sustituir la normal, o `undefined` para seguir con el comportamiento por defecto. */
export type Interceptor = (context: InterceptContext) => Response | Promise<Response | undefined> | undefined

export const makeTask = (overrides: Partial<Task> = {}): Task => ({
  id: 't1',
  title: 'Comprar leche',
  completed: false,
  createdAt: '2026-12-16T09:00:00Z',
  updatedAt: '2026-12-16T09:00:00Z',
  ...overrides,
})

/** Respuesta de error documentada en el contrato (`details` y `code` incluidos), con otro `message` si se pide. */
export function errorResponse(operationId: TaskOperation, status: number, overrides: Record<string, unknown> = {}): Response {
  const { body } = contractJson(operationId, { status })
  return HttpResponse.json({ ...(body as object), ...overrides }, { status })
}

export function deferred<T = void>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

/** Cursor opaco del servicio falso: posición (id y índice de la última tarea de la página). Solo el servicio lo interpreta. */
const encodeCursor = (id: string, index: number) =>
  btoa(JSON.stringify({ i: id, n: index })).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')

function decodeCursor(cursor: string): { id: string; index: number } | null {
  try {
    const parsed: unknown = JSON.parse(atob(cursor.replaceAll('-', '+').replaceAll('_', '/')))
    if (typeof parsed === 'object' && parsed !== null && 'i' in parsed && 'n' in parsed && typeof parsed.i === 'string' && typeof parsed.n === 'number') {
      return { id: parsed.i, index: parsed.n }
    }
  } catch {
    // cursor manipulado: se trata como inválido
  }
  return null
}

export const DEFAULT_PAGE_SIZE = 20

/**
 * `GET /tasks` paginado como el contrato: `limit` (1 a 100, 20 por defecto), `cursor` opaco, `nextCursor` solo si hay más,
 * `422` por `limit`/`cursor` inválido y `400` por parámetros desconocidos. Un cursor es una posición: si la tarea del cursor
 * ya no existe, se sigue desde donde estaba.
 */
function listPage(items: Task[], search: URLSearchParams): Response {
  const unknown = [...search.keys()].find((key) => key !== 'limit' && key !== 'cursor')
  if (unknown) return errorResponse('listTasks', 400)
  const limits = search.getAll('limit')
  const cursors = search.getAll('cursor')
  const limit = limits.length === 0 ? DEFAULT_PAGE_SIZE : Number(limits[0])
  if (limits.length > 1 || (limits.length === 1 && (!/^\d+$/.test(limits[0]!) || limit < 1 || limit > 100))) {
    return errorResponse('listTasks', 422, { details: [{ field: 'limit', message: 'inválido' }] })
  }
  let start = 0
  if (cursors.length > 1 || (cursors.length === 1 && !cursors[0])) {
    return errorResponse('listTasks', 422, { details: [{ field: 'cursor', message: 'inválido' }] })
  }
  if (cursors.length === 1) {
    const position = decodeCursor(cursors[0]!)
    if (!position) return errorResponse('listTasks', 422, { details: [{ field: 'cursor', message: 'inválido' }] })
    const found = items.findIndex((item) => item.id === position.id)
    start = found === -1 ? position.index : found + 1
  }
  const page = items.slice(start, start + limit)
  const last = page.at(-1)
  const hasMore = last !== undefined && start + limit < items.length
  return HttpResponse.json({ items: page, ...(hasMore ? { nextCursor: encodeCursor(last.id, start + page.length) } : {}) })
}

/** `n` tareas `t01`, `t02`… con `createdAt` descendente (la más reciente primero), como las ordena el servidor. */
export const makeTasks = (count: number, prefix = 't'): Task[] =>
  Array.from({ length: count }, (_, index) =>
    makeTask({
      id: `${prefix}${String(index + 1).padStart(2, '0')}`,
      title: `Tarea ${prefix}${String(index + 1).padStart(2, '0')}`,
      createdAt: new Date(Date.UTC(2026, 11, 16, 12, 0, 0) - index * 60_000).toISOString(),
    }),
  )

/**
 * Servicio de tareas simulado y con estado, montado sobre las rutas del contrato (`gateway.yaml`).
 * Guarda las peticiones recibidas y deja a cada test sustituir la respuesta de una operación.
 */
export function createTasksBackend(initial: Task[] = []) {
  let items = [...initial]
  let sequence = 0
  const requests: RecordedRequest[] = []
  const counts: Record<TaskOperation, number> = { listTasks: 0, createTask: 0, updateTask: 0, deleteTask: 0 }
  const interceptors: Partial<Record<TaskOperation, Interceptor>> = {}

  async function handle(
    operation: TaskOperation,
    request: Request,
    id: string | undefined,
    fallback: (body: unknown) => Response,
  ): Promise<Response> {
    const text = await request.clone().text()
    const recorded: RecordedRequest = {
      operation,
      method: request.method,
      search: new URL(request.url).search,
      authorization: request.headers.get('Authorization'),
      credentials: request.credentials,
      body: text ? (JSON.parse(text) as unknown) : undefined,
      ...(id ? { id } : {}),
    }
    requests.push(recorded)
    counts[operation] += 1
    const replaced = await interceptors[operation]?.({ request: recorded, count: counts[operation] })
    return replaced ?? fallback(recorded.body)
  }

  const handlers = [
    contractRoute('listTasks', ({ request }) => handle('listTasks', request, undefined, () => listPage(items, new URL(request.url).searchParams))),
    contractRoute('createTask', ({ request }) =>
      handle('createTask', request, undefined, (body) => {
        const { title, description } = body as { title: string; description?: string }
        sequence += 1
        const now = new Date().toISOString()
        const created: Task = {
          id: `srv-${sequence}`,
          title,
          ...(description !== undefined ? { description } : {}),
          completed: false,
          createdAt: now,
          updatedAt: now,
        }
        items = [created, ...items]
        return HttpResponse.json(created, { status: 201 })
      }),
    ),
    contractRoute('updateTask', ({ request, params }) =>
      handle('updateTask', request, String(params.id), (body) => {
        const index = items.findIndex((item) => item.id === params.id)
        const current = items[index]
        if (!current) return errorResponse('updateTask', 404)
        const patch = body as { title?: string; description?: string | null; completed?: boolean }
        const { description: _description, completedAt: _completedAt, ...rest } = current // eslint-disable-line @typescript-eslint/no-unused-vars
        const next: Task = {
          ...rest,
          ...(patch.title !== undefined ? { title: patch.title } : {}),
          ...(patch.completed !== undefined ? { completed: patch.completed } : {}),
          ...(patch.completed === true ? { completedAt: '2026-12-16T15:04:05Z' } : {}),
          updatedAt: new Date().toISOString(),
        }
        const description = patch.description === undefined ? current.description : (patch.description ?? undefined)
        if (description !== undefined) next.description = description
        items = items.map((item, position) => (position === index ? next : item))
        return HttpResponse.json(next)
      }),
    ),
    contractRoute('deleteTask', ({ request, params }) =>
      handle('deleteTask', request, String(params.id), () => {
        if (!items.some((item) => item.id === params.id)) return errorResponse('deleteTask', 404)
        items = items.filter((item) => item.id !== params.id)
        return new HttpResponse(null, { status: 204 })
      }),
    ),
  ]

  return {
    handlers,
    requests,
    /** Sustituye la respuesta de una operación (por ejemplo para fallar o para retenerla hasta soltarla). */
    intercept(operation: TaskOperation, interceptor: Interceptor | undefined) {
      if (interceptor) interceptors[operation] = interceptor
      else delete interceptors[operation]
    },
    /** Peticiones recibidas de una operación. */
    of: (operation: TaskOperation) => requests.filter((request) => request.operation === operation),
    get items() {
      return items
    },
    setItems(next: Task[]) {
      items = next
    },
  }
}

export type TasksBackend = ReturnType<typeof createTasksBackend>
