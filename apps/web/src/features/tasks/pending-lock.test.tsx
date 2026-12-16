import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { contractResponse } from '../../test/msw/contract-handlers'
import { server } from '../../test/msw/server'
import { renderApp } from '../../test/render-app'
import { createTasksBackend, deferred, errorResponse, makeTask } from '../../test/tasks-backend'
import { clearSession, setAccessToken } from '../auth/session'

vi.mock('../auth/navigation', () => ({ redirectTo: vi.fn() }))

async function setup() {
  const backend = createTasksBackend([makeTask({ id: 'a', title: 'Alfa' }), makeTask({ id: 'b', title: 'Beta' })])
  server.use(contractResponse('getMe'), ...backend.handlers)
  renderApp({ path: '/' })
  await screen.findByRole('list', { name: 'Tareas' })
  return { backend, user: userEvent.setup() }
}

const itemOf = (title: string) => screen.getByText(title).closest('li')!

describe('tarea con una operación pendiente (task-edit-delete.md AC-09, AC-30)', () => {
  beforeEach(() => {
    clearSession()
    setAccessToken('aaa.bbb.ccc', 900)
  })

  it('AC-09: mientras se guarda una edición, la tarea no se puede completar, editar ni eliminar, y las demás sí', async () => {
    const { backend, user } = await setup()
    const gate = deferred()
    backend.intercept('updateTask', async () => {
      await gate.promise
      return undefined
    })
    await user.click(within(itemOf('Alfa')).getByRole('button', { name: /Editar tarea/ }))
    const field = screen.getAllByRole('textbox', { name: 'Título' }).find((input) => input.closest('li'))!
    await user.type(field, ' nueva')
    await user.click(screen.getByRole('button', { name: 'Guardar' }))
    const pending = itemOf('Alfa nueva')

    await user.click(pending)
    await user.click(within(pending).getByRole('button', { name: /Editar tarea/ }))
    await user.click(within(pending).getByRole('button', { name: /Eliminar tarea/ }))

    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(within(pending).queryByRole('textbox')).not.toBeInTheDocument()
    expect(backend.of('updateTask')).toHaveLength(1)
    expect(backend.of('deleteTask')).toHaveLength(0)
    const other = itemOf('Beta')
    await user.click(within(other).getByRole('button', { name: /Editar tarea/ }))
    expect(within(other).getByRole('textbox', { name: 'Título' })).toBeInTheDocument()
    gate.resolve()
    await waitFor(() => expect(pending).not.toHaveAttribute('aria-busy'))
  })

  it('AC-09: mientras se elimina una tarea no se puede abrir su edición ni alternarla (ya no está en la lista)', async () => {
    const { backend, user } = await setup()
    const gate = deferred()
    backend.intercept('deleteTask', async () => {
      await gate.promise
      return undefined
    })

    await user.click(within(itemOf('Alfa')).getByRole('button', { name: /Eliminar tarea/ }))
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Eliminar' }))

    await waitFor(() => expect(screen.queryByText('Alfa')).not.toBeInTheDocument())
    expect(backend.of('updateTask')).toHaveLength(0)
    gate.resolve()
  })

  it('AC-09: tras un fallo, la tarea vuelve a ser operable', async () => {
    const { backend, user } = await setup()
    backend.intercept('updateTask', ({ count }) => (count === 1 ? errorResponse('updateTask', 500) : undefined))

    await user.click(itemOf('Alfa'))
    await screen.findByRole('alert')
    await user.click(itemOf('Alfa'))

    await waitFor(() => expect(backend.of('updateTask')).toHaveLength(2))
  })

  it('AC-30: un fallo al editar una tarea no altera a otra con una operación en curso', async () => {
    const { backend, user } = await setup()
    const gate = deferred()
    backend.intercept('updateTask', async ({ request }) => {
      if (request.id === 'a') return errorResponse('updateTask', 500)
      await gate.promise
      return undefined
    })
    await user.click(itemOf('Beta')) // completar Beta queda en vuelo
    await user.click(within(itemOf('Alfa')).getByRole('button', { name: /Editar tarea/ }))
    const field = screen.getAllByRole('textbox', { name: 'Título' }).find((input) => input.closest('li'))!
    await user.type(field, ' x')

    await user.click(screen.getByRole('button', { name: 'Guardar' }))
    await screen.findByRole('alert')

    expect(within(itemOf('Beta')).getByRole('checkbox')).toHaveAttribute('aria-checked', 'true')
    expect(itemOf('Beta')).toHaveAttribute('aria-busy', 'true')
    gate.resolve()
  })
})
