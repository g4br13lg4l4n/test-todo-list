import { useMutation, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { ApiRequestError } from '../../api/errors'
import { useApi } from '../auth/api-context'
import { isTaskField, type TaskField } from './messages'
import { useNotice } from './notice'
import { CREATE_KEY, DELETE_KEY, TASKS_KEY, TaskApiError, UPDATE_KEY, toTaskApiError, type TasksData } from './tasks-api'
import type { CreateVars, DeleteVars, Task, UpdateVars } from './types'

const codeOf = (error: unknown) => (error instanceof ApiRequestError ? error.code : undefined)

/** Un `401` lo trata la política de login.md (descarta el JWT y cancela las consultas): ni aviso ni refresco aquí. */
export const isUnauthorized = (error: unknown) => codeOf(error) === 'unauthorized'

/** Campos de un `422` si todos son conocidos (`title`, `description`); `null` si no hay un error por campo claro. */
export function fieldErrorsOf(error: unknown): TaskField[] | null {
  if (!(error instanceof TaskApiError) || error.code !== 'validation_failed' || error.fields.length === 0) return null
  return error.fields.every(isTaskField) ? [...new Set(error.fields as TaskField[])] : null
}

/** Reconcilia con el servidor: re-pide todas las páginas ya cargadas, en orden (tasks-list.md AC-39). */
const refresh = (queryClient: QueryClient) => void queryClient.invalidateQueries({ queryKey: TASKS_KEY })

/**
 * Cambia las tareas de cada página cargada, en su sitio (ninguna cambia de página). Solo si la caché ya estaba cargada
 * (tras un logout la caché está vacía y no se repuebla). Los cursores no se tocan: son posiciones, no referencias a tareas.
 */
const patchList = (queryClient: QueryClient, change: (items: Task[]) => Task[]) =>
  queryClient.setQueryData<TasksData>(TASKS_KEY, (old) =>
    old ? { ...old, pages: old.pages.map((page) => ({ ...page, items: change(page.items) })) } : old,
  )

/** Una tarea creada entra al principio de lo cargado (es la más reciente), salvo que ya esté en alguna página. */
const prependToFirstPage = (queryClient: QueryClient, created: Task) =>
  queryClient.setQueryData<TasksData>(TASKS_KEY, (old) => {
    const [first, ...rest] = old?.pages ?? []
    if (!old || !first || old.pages.some((page) => page.items.some((item) => item.id === created.id))) return old
    return { ...old, pages: [{ ...first, items: [created, ...first.items] }, ...rest] }
  })

const removeFromList = (queryClient: QueryClient, id: string) => patchList(queryClient, (items) => items.filter((item) => item.id !== id))

export interface CreateCallbacks {
  onCreated: () => void
  /** Devuelve `true` si mostró el error en los campos (entonces no se añade el aviso genérico). */
  onRejected: (vars: CreateVars, error: unknown) => boolean
}

/** `POST /tasks` (RF-04). Nunca se reintenta solo: se evitan duplicados. */
export function useCreateTask({ onCreated, onRejected }: CreateCallbacks) {
  const api = useApi()
  const queryClient = useQueryClient()
  const { showWriteError } = useNotice()
  return useMutation<Task, Error, CreateVars>({
    mutationKey: CREATE_KEY,
    retry: false,
    mutationFn: async ({ title, description }) => {
      const { data, error, response } = await api.POST('/tasks', { body: { title, ...(description ? { description } : {}) } })
      if (!data) throw toTaskApiError(response.status, error)
      return data
    },
    onSuccess: (created) => {
      prependToFirstPage(queryClient, created)
      onCreated()
    },
    onError: (error, vars) => {
      if (isUnauthorized(error)) return
      if (!onRejected(vars, error)) showWriteError(error)
    },
    onSettled: (_data, error) => {
      if (!isUnauthorized(error)) refresh(queryClient)
    },
  })
}

/** `PATCH /tasks/{id}`: edición (RF-05) y alternar completada (RF-07). */
export function useUpdateTask(onRejected?: (vars: UpdateVars, error: unknown) => boolean) {
  const api = useApi()
  const queryClient = useQueryClient()
  const { showWriteError } = useNotice()
  return useMutation<Task, Error, UpdateVars>({
    mutationKey: UPDATE_KEY,
    retry: false,
    mutationFn: async ({ id, patch }) => {
      const { data, error, response } = await api.PATCH('/tasks/{id}', { params: { path: { id } }, body: patch })
      if (!data) throw toTaskApiError(response.status, error)
      return data
    },
    onSuccess: (updated) => {
      patchList(queryClient, (items) => items.map((item) => (item.id === updated.id ? updated : item)))
      refresh(queryClient)
    },
    onError: (error, vars) => {
      if (isUnauthorized(error)) return
      const code = codeOf(error)
      if (code === 'task_not_found') removeFromList(queryClient, vars.id)
      const handled = code === 'task_not_found' ? false : (onRejected?.(vars, error) ?? false)
      if (!handled) showWriteError(error)
      if (code === 'task_not_found' || code === 'upstream_timeout') refresh(queryClient)
    },
  })
}

/** `DELETE /tasks/{id}` (RF-06): borrado físico, siempre tras confirmar. */
export function useDeleteTask() {
  const api = useApi()
  const queryClient = useQueryClient()
  const { showWriteError } = useNotice()
  return useMutation<void, Error, DeleteVars>({
    mutationKey: DELETE_KEY,
    retry: false,
    mutationFn: async ({ id }) => {
      const { error, response } = await api.DELETE('/tasks/{id}', { params: { path: { id } } })
      if (!response.ok) throw toTaskApiError(response.status, error)
    },
    onSuccess: (_data, { id }) => {
      removeFromList(queryClient, id)
      refresh(queryClient)
    },
    onError: (error, { id }) => {
      if (isUnauthorized(error)) return
      const code = codeOf(error)
      if (code === 'task_not_found') removeFromList(queryClient, id)
      showWriteError(error)
      if (code === 'task_not_found' || code === 'upstream_timeout') refresh(queryClient)
    },
  })
}

/** ¿Hay una operación de escritura en vuelo sobre esta tarea? Se lee de la caché, sin esperar al render. */
export function hasPendingOperation(queryClient: QueryClient, id: string): boolean {
  const idOf = (variables: unknown) =>
    typeof variables === 'object' && variables !== null && 'id' in variables ? variables.id : undefined
  return (
    queryClient.isMutating({ mutationKey: UPDATE_KEY, predicate: (mutation) => idOf(mutation.state.variables) === id }) > 0 ||
    queryClient.isMutating({ mutationKey: DELETE_KEY, predicate: (mutation) => idOf(mutation.state.variables) === id }) > 0
  )
}
