import { useQuery } from '@tanstack/react-query'
import { ApiRequestError, errorCode } from '../../api/errors'
import { useApi } from '../auth/api-context'
import type { Task } from './types'

export const TASKS_KEY = ['tasks'] as const
export const CREATE_KEY = ['tasks', 'create'] as const
export const UPDATE_KEY = ['tasks', 'update'] as const
export const DELETE_KEY = ['tasks', 'delete'] as const

/** Error de escritura con los campos que el servidor señaló en `details[].field` (solo los nombres). */
export class TaskApiError extends ApiRequestError {
  readonly fields: string[]

  constructor(status: number, code: string | undefined, fields: string[] = []) {
    super(status, code)
    this.name = 'TaskApiError'
    this.fields = fields
  }
}

/** Nombres de campo de `details`; el texto `message` del servidor nunca se usa. */
function detailFields(body: unknown): string[] {
  if (typeof body !== 'object' || body === null || !('details' in body) || !Array.isArray(body.details)) return []
  return body.details.flatMap((detail: unknown) =>
    typeof detail === 'object' && detail !== null && 'field' in detail && typeof detail.field === 'string' ? [detail.field] : [],
  )
}

export const toTaskApiError = (status: number, body: unknown): TaskApiError =>
  new TaskApiError(status, errorCode(body), detailFields(body))

const isTaskLike = (item: unknown): item is Task =>
  typeof item === 'object' && item !== null && 'id' in item && typeof item.id === 'string' && 'title' in item && typeof item.title === 'string'

/** `GET /tasks` (RF-03). Un cuerpo `200` cuyos `items` no son un arreglo es un error: no se pintan tareas parciales. */
export function useTasksQuery() {
  const api = useApi()
  return useQuery({
    queryKey: TASKS_KEY,
    queryFn: async ({ signal }): Promise<Task[]> => {
      const { data, error, response } = await api.GET('/tasks', { signal })
      if (!data) throw new ApiRequestError(response.status, errorCode(error))
      if (!Array.isArray(data.items) || !data.items.every(isTaskLike)) throw new ApiRequestError(response.status, undefined)
      return data.items
    },
  })
}
