import { ApiRequestError } from '../../api/errors'

// Mapa propio de la UI (tasks-list.md): el texto se decide por `code`, nunca por el `message` del servidor.
const UNAVAILABLE = 'El servicio de tareas no está disponible. Inténtalo de nuevo en unos minutos.'
const UNCONFIRMED = 'No pudimos confirmar si el cambio se guardó. Revisa tu lista antes de repetirlo.'
const TASK_GONE = 'La tarea ya no existe.'
const READ_FAILED = 'No se pudieron cargar tus tareas.'
const WRITE_FAILED = 'No se pudo completar la operación. Inténtalo de nuevo.'

export const FIELD_ERRORS = {
  title: 'El título es obligatorio y admite hasta 200 caracteres',
  description: 'La descripción admite hasta 2000 caracteres',
} as const

export type TaskField = keyof typeof FIELD_ERRORS

export const isTaskField = (field: string): field is TaskField => field === 'title' || field === 'description'

/** Mensaje de una lectura (`read`) o de una escritura (`write`) fallida, elegido por `code`. */
export function taskErrorMessage(error: unknown, mode: 'read' | 'write'): string {
  const code = error instanceof ApiRequestError ? error.code : undefined
  if (code === 'upstream_unavailable') return UNAVAILABLE
  if (code === 'upstream_timeout') return mode === 'read' ? UNAVAILABLE : UNCONFIRMED
  if (code === 'task_not_found' && mode === 'write') return TASK_GONE
  return mode === 'read' ? READ_FAILED : WRITE_FAILED
}

export const TASK_GONE_TEXT = TASK_GONE
