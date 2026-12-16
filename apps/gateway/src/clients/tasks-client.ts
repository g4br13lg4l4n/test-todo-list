import type { ContractValidator } from '../contract/validator.js'

/** Respuesta de Go ya comprobada contra `tasks.yaml`: estado declarado y cuerpo conforme. */
export interface UpstreamResult {
  status: number
  body: unknown
}

export class UpstreamUnavailableError extends Error {
  constructor(reason: string) {
    super(`servicio de tareas no disponible: ${reason}`)
    this.name = 'UpstreamUnavailableError'
  }
}

export class UpstreamTimeoutError extends Error {
  constructor() {
    super('el servicio de tareas no respondió a tiempo')
    this.name = 'UpstreamTimeoutError'
  }
}

export interface TasksClient {
  listTasks(authorization: string): Promise<UpstreamResult>
  createTask(authorization: string, body: unknown): Promise<UpstreamResult>
  updateTask(authorization: string, id: string, body: unknown): Promise<UpstreamResult>
  deleteTask(authorization: string, id: string): Promise<UpstreamResult>
}

export interface TasksClientOptions {
  baseUrl: string
  timeoutMs: number
  /** Validador de `tasks.yaml` (RNF-04): la respuesta de Go se rechaza si no lo cumple. */
  validator: ContractValidator
}

/**
 * Cliente HTTP del servicio Go. Solo reenvía `Authorization` (sin interpretarlo), `Accept` y
 * `Content-Type`: ninguna otra cabecera del cliente llega a Go y el `userId` nunca viaja en la URL, la
 * query ni el cuerpo (lo toma Go del `sub` del JWT).
 */
export function createTasksClient({ baseUrl, timeoutMs, validator }: TasksClientOptions): TasksClient {
  async function call(operationId: string, method: string, path: string, authorization: string, body?: unknown): Promise<UpstreamResult> {
    let status: number
    let text: string
    try {
      const response = await fetch(`${baseUrl}${path}`, {
        method,
        headers: {
          authorization,
          accept: 'application/json',
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        redirect: 'manual',
        signal: AbortSignal.timeout(timeoutMs),
      })
      status = response.status
      text = await response.text()
    } catch (error) {
      const name = (error as { name?: string }).name
      if (name === 'TimeoutError' || name === 'AbortError') throw new UpstreamTimeoutError()
      throw new UpstreamUnavailableError('sin conexión')
    }

    let parsed: unknown
    if (text) {
      try {
        parsed = JSON.parse(text)
      } catch {
        throw new UpstreamUnavailableError('respuesta que no es JSON')
      }
    }
    const violations = validator.operation(operationId).validateResponse(status, parsed)
    if (violations) throw new UpstreamUnavailableError('respuesta fuera de contrato')
    return { status, body: parsed }
  }

  return {
    listTasks: (authorization) => call('listTasks', 'GET', '/tasks', authorization),
    createTask: (authorization, body) => call('createTask', 'POST', '/tasks', authorization, body),
    updateTask: (authorization, id, body) => call('updateTask', 'PATCH', `/tasks/${encodeURIComponent(id)}`, authorization, body),
    deleteTask: (authorization, id) => call('deleteTask', 'DELETE', `/tasks/${encodeURIComponent(id)}`, authorization),
  }
}
