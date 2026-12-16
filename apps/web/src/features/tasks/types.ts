import type { components } from '../../api/schema'

export type Task = components['schemas']['Task']
export type UpdateTaskBody = components['schemas']['UpdateTaskRequest']

/** Variables de `createTask`: el `tempId` solo existe en el cliente y nunca sale en una petición. */
export interface CreateVars {
  tempId: string
  title: string
  description?: string
}

export interface UpdateVars {
  id: string
  patch: UpdateTaskBody
}

export interface DeleteVars {
  id: string
}

/** `idle`: tarea confirmada; `creating`: optimista sin `id` del servidor; `updating`: con una edición o alternancia en vuelo. */
export type TaskStatus = 'idle' | 'creating' | 'updating'

/** Lo que pinta la lista: la caché del servidor más las operaciones en vuelo (actualización optimista). */
export interface DisplayTask {
  /** Clave estable de React (el `id` real, o el temporal mientras se crea). */
  key: string
  /** `id` del servidor; `null` mientras se crea. */
  id: string | null
  title: string
  description?: string
  completed: boolean
  createdAt: string | null
  status: TaskStatus
}
