import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { contractResponse } from '../../test/msw/contract-handlers'
import { server } from '../../test/msw/server'
import { renderApp } from '../../test/render-app'
import { createTasksBackend, deferred, errorResponse, makeTask } from '../../test/tasks-backend'
import { clearSession, setAccessToken } from '../auth/session'

vi.mock('../auth/navigation', () => ({ redirectTo: vi.fn() }))

const JWT = 'aaa.bbb.ccc'
const SECRET_TITLE = 'Título secreto de la tarea'
const SECRET_DESCRIPTION = 'Descripción secreta de la tarea'

/** Todo lo que el navegador guarda: claves y valores de ambos almacenamientos. */
function storedText(): string {
  const dump = (storage: Storage) => Object.keys(storage).map((key) => `${key}=${storage.getItem(key) ?? ''}`)
  return [...dump(window.localStorage), ...dump(window.sessionStorage)].join('\n')
}

describe('sin persistencia en el navegador (tasks-list AC-21, task-create AC-24, task-edit-delete AC-29, task-toggle AC-19)', () => {
  beforeEach(() => {
    clearSession()
    setAccessToken(JWT, 900)
  })

  it('tras listar, crear, editar, alternar y eliminar, ninguna clave ni valor contiene el JWT ni datos de las tareas', async () => {
    const user = userEvent.setup()
    const backend = createTasksBackend([makeTask({ id: 'a', title: SECRET_TITLE, description: SECRET_DESCRIPTION })])
    const gate = deferred()
    server.use(contractResponse('getMe'), ...backend.handlers)
    renderApp({ path: '/' })
    await screen.findByRole('list', { name: 'Tareas' })
    expect(storedText()).not.toContain(JWT)
    expect(storedText()).not.toContain(SECRET_TITLE)

    // Escribir sin enviar: el borrador del formulario tampoco se guarda.
    await user.type(screen.getByRole('textbox', { name: 'Título' }), 'Borrador sin enviar')
    expect(storedText()).not.toContain('Borrador')
    await user.clear(screen.getByRole('textbox', { name: 'Título' }))

    await user.type(screen.getByRole('textbox', { name: 'Título' }), 'Nueva tarea persistente{Enter}')
    await screen.findByText('Nueva tarea persistente')
    await user.click(screen.getByText(SECRET_TITLE)) // alternar
    await waitFor(() => expect(backend.of('updateTask')).toHaveLength(1))
    await user.click(screen.getByRole('button', { name: `Editar tarea: ${SECRET_TITLE}` }))
    expect(storedText()).not.toContain(SECRET_TITLE)
    await user.click(screen.getByRole('button', { name: 'Cancelar' }))
    await user.click(screen.getByRole('button', { name: 'Eliminar tarea: Nueva tarea persistente' }))
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Eliminar' }))
    await waitFor(() => expect(backend.of('deleteTask')).toHaveLength(1))
    gate.resolve()

    const stored = storedText()
    for (const secret of [JWT, SECRET_TITLE, SECRET_DESCRIPTION, 'Nueva tarea persistente']) expect(stored).not.toContain(secret)
    expect(Object.keys(window.localStorage)).toEqual([])
    expect(Object.keys(window.sessionStorage)).toEqual([])
  })

  it('tras un error de escritura (con el formulario recuperado) tampoco se guarda nada', async () => {
    const user = userEvent.setup()
    const backend = createTasksBackend([])
    backend.intercept('createTask', () => errorResponse('createTask', 500))
    server.use(contractResponse('getMe'), ...backend.handlers)
    renderApp({ path: '/' })
    await screen.findByText('Aún no tienes tareas. Crea la primera.')

    await user.type(screen.getByRole('textbox', { name: 'Título' }), SECRET_TITLE)
    await user.type(screen.getByRole('textbox', { name: 'Descripción (opcional)' }), SECRET_DESCRIPTION)
    await user.click(screen.getByRole('button', { name: 'Agregar tarea' }))
    await screen.findByRole('alert')

    expect(storedText()).not.toContain(SECRET_TITLE)
    expect(storedText()).not.toContain(SECRET_DESCRIPTION)
    expect(storedText()).not.toContain(JWT)
  })
})
