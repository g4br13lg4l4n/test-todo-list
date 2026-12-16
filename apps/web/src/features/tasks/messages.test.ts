import { describe, expect, it } from 'vitest'
import { ApiRequestError } from '../../api/errors'
import { TaskApiError } from './tasks-api'
import { FIELD_ERRORS, taskErrorMessage } from './messages'

const UNAVAILABLE = 'El servicio de tareas no está disponible. Inténtalo de nuevo en unos minutos.'
const UNCONFIRMED = 'No pudimos confirmar si el cambio se guardó. Revisa tu lista antes de repetirlo.'

describe('mapa de mensajes de tareas por code (tasks-list.md)', () => {
  it('502 upstream_unavailable: el mismo mensaje en lectura y escritura', () => {
    const error = new ApiRequestError(502, 'upstream_unavailable')

    expect(taskErrorMessage(error, 'read')).toBe(UNAVAILABLE)
    expect(taskErrorMessage(error, 'write')).toBe(UNAVAILABLE)
  })

  it('504 upstream_timeout: servicio no disponible al leer, "no pudimos confirmar" al escribir', () => {
    const error = new ApiRequestError(504, 'upstream_timeout')

    expect(taskErrorMessage(error, 'read')).toBe(UNAVAILABLE)
    expect(taskErrorMessage(error, 'write')).toBe(UNCONFIRMED)
  })

  it('500, 400, 413, red y cualquier otro: mensaje genérico', () => {
    for (const error of [
      new ApiRequestError(500, 'internal_error'),
      new ApiRequestError(400, 'invalid_request'),
      new ApiRequestError(413, 'payload_too_large'),
      new ApiRequestError(418, undefined),
      new TypeError('Failed to fetch'),
    ]) {
      expect(taskErrorMessage(error, 'read')).toBe('No se pudieron cargar tus tareas.')
      expect(taskErrorMessage(error, 'write')).toBe('No se pudo completar la operación. Inténtalo de nuevo.')
    }
  })

  it('404 task_not_found al escribir: "La tarea ya no existe."', () => {
    expect(taskErrorMessage(new ApiRequestError(404, 'task_not_found'), 'write')).toBe('La tarea ya no existe.')
  })

  it('422 sin campos reconocidos cae en el genérico de escritura', () => {
    expect(taskErrorMessage(new TaskApiError(422, 'validation_failed', ['otro']), 'write')).toBe(
      'No se pudo completar la operación. Inténtalo de nuevo.',
    )
  })

  it('los textos de campo salen de la UI, no del servidor', () => {
    expect(FIELD_ERRORS.title).toBe('El título es obligatorio y admite hasta 200 caracteres')
    expect(FIELD_ERRORS.description).toBe('La descripción admite hasta 2000 caracteres')
  })
})
