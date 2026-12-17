import type { ContractValidator } from '../contract/validator.js'
import type { Logger } from '../logger.js'
import type { ServiceTokenProvider } from './service-auth.js'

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

/**
 * Parámetros de paginación de `listTasks`, ya validados contra gateway.yaml. Se reenvían como texto y sin
 * interpretarlos: el cursor es opaco para el gateway.
 */
export interface ListTasksQuery {
  limit?: string
  cursor?: string
}

export interface TasksClient {
  listTasks(authorization: string, query?: ListTasksQuery): Promise<UpstreamResult>
  createTask(authorization: string, body: unknown): Promise<UpstreamResult>
  updateTask(authorization: string, id: string, body: unknown): Promise<UpstreamResult>
  deleteTask(authorization: string, id: string): Promise<UpstreamResult>
}

export interface TasksClientOptions {
  baseUrl: string
  timeoutMs: number
  /** Validador de `tasks.yaml` (RNF-04): la respuesta de Go se rechaza si no lo cumple. */
  validator: ContractValidator
  /**
   * Identidad de servicio (ADR 0002). Si se da, cada llamada lleva `X-Serverless-Authorization: Bearer <ID token>`;
   * si el token no se puede obtener, la llamada falla y nunca se hace sin identidad de servicio.
   */
  serviceTokens?: ServiceTokenProvider
  logger?: Logger
}

/** Query hacia Go: solo `limit` y `cursor`, en ese orden y codificados; ningún otro parámetro entra por aquí. */
function listQuery({ limit, cursor }: ListTasksQuery): string {
  const pairs = [
    ...(limit === undefined ? [] : [`limit=${encodeURIComponent(limit)}`]),
    ...(cursor === undefined ? [] : [`cursor=${encodeURIComponent(cursor)}`]),
  ]
  return pairs.length === 0 ? '' : `?${pairs.join('&')}`
}

/**
 * Cliente HTTP del servicio Go. Solo reenvía `Authorization` (sin interpretarlo), `Accept` y
 * `Content-Type`, y añade por su cuenta `X-Serverless-Authorization` con `serviceTokens`: ninguna otra cabecera
 * del cliente llega a Go y el `userId` nunca viaja en la URL, la query ni el cuerpo (lo toma Go del `sub` del JWT).
 */
export function createTasksClient({ baseUrl, timeoutMs, validator, serviceTokens, logger }: TasksClientOptions): TasksClient {
  async function call(operationId: string, method: string, path: string, authorization: string, body?: unknown): Promise<UpstreamResult> {
    let serviceAuthorization: string | undefined
    if (serviceTokens) {
      try {
        serviceAuthorization = `Bearer ${await serviceTokens.getIdToken()}`
      } catch {
        // Sin registrar la causa: el origen podría incluir el token en su mensaje.
        logger?.error('no se pudo obtener el ID token de servicio para llamar al servicio de tareas')
        throw new UpstreamUnavailableError('sin identidad de servicio')
      }
    }

    let status: number
    let text: string
    try {
      const response = await fetch(`${baseUrl}${path}`, {
        method,
        headers: {
          authorization,
          accept: 'application/json',
          ...(serviceAuthorization ? { 'x-serverless-authorization': serviceAuthorization } : {}),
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
    listTasks: (authorization, query = {}) => call('listTasks', 'GET', `/tasks${listQuery(query)}`, authorization),
    createTask: (authorization, body) => call('createTask', 'POST', '/tasks', authorization, body),
    updateTask: (authorization, id, body) => call('updateTask', 'PATCH', `/tasks/${encodeURIComponent(id)}`, authorization, body),
    deleteTask: (authorization, id) => call('deleteTask', 'DELETE', `/tasks/${encodeURIComponent(id)}`, authorization),
  }
}
