import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { contractResponse } from '../../test/msw/contract-handlers'
import { server } from '../../test/msw/server'
import { renderApp } from '../../test/render-app'
import { createTasksBackend, makeTask } from '../../test/tasks-backend'
import { clearSession, setAccessToken } from '../auth/session'

vi.mock('../auth/navigation', () => ({ redirectTo: vi.fn() }))

const XSS = '<img src=x onerror=alert(1)>'

async function setup(task = makeTask({ id: 'a', title: XSS, description: `desc ${XSS}` })) {
  const backend = createTasksBackend([task])
  server.use(contractResponse('getMe'), ...backend.handlers)
  renderApp({ path: '/' })
  await screen.findByRole('list', { name: 'Tareas' })
  return { backend, user: userEvent.setup() }
}

describe('datos de usuario siempre como texto (RNF-05)', () => {
  beforeEach(() => {
    clearSession()
    setAccessToken('aaa.bbb.ccc', 900)
  })

  it('AC-28: en el modo edición el payload es el valor de los campos, no marcado', async () => {
    const alert = vi.spyOn(window, 'alert').mockImplementation(() => {})
    const { user } = await setup()

    await user.click(screen.getByRole('button', { name: `Editar tarea: ${XSS}` }))

    const li = screen.getByRole('list', { name: 'Tareas' })
    expect(within(li).getByRole('textbox', { name: 'Título' })).toHaveValue(XSS)
    expect(within(li).getByRole('textbox', { name: 'Descripción (opcional)' })).toHaveValue(`desc ${XSS}`)
    expect(document.querySelector('img')).toBeNull()
    expect(alert).not.toHaveBeenCalled()
  })

  it('AC-28: guardado un título con HTML, la tarea guardada lo muestra como texto', async () => {
    const { user } = await setup(makeTask({ id: 'a', title: 'Inicial' }))
    await user.click(screen.getByRole('button', { name: 'Editar tarea: Inicial' }))
    const title = screen.getAllByRole('textbox', { name: 'Título' }).find((input) => input.closest('li'))!
    await user.clear(title)
    await user.click(title)
    await user.paste(XSS)

    await user.click(screen.getByRole('button', { name: 'Guardar' }))

    await waitFor(() => expect(screen.getByText(XSS).closest('li')).not.toHaveAttribute('aria-busy'))
    expect(document.querySelector('img')).toBeNull()
  })

  it('AC-28: el diálogo de confirmación muestra el título como texto, sin crear elementos', async () => {
    const alert = vi.spyOn(window, 'alert').mockImplementation(() => {})
    const { user } = await setup()

    await user.click(screen.getByRole('button', { name: `Eliminar tarea: ${XSS}` }))

    const dialog = await screen.findByRole('alertdialog')
    expect(dialog).toHaveAccessibleName(`¿Eliminar "${XSS}"?`)
    expect(within(dialog).getByRole('heading')).toHaveTextContent(XSS)
    expect(dialog.querySelector('img')).toBeNull()
    expect(document.querySelector('img')).toBeNull()
    expect(alert).not.toHaveBeenCalled()
  })

  it('AC-18 (alternar): completada, el payload sigue siendo texto y el nombre del control es el título', async () => {
    const { user } = await setup()

    await user.click(screen.getByRole('checkbox', { name: XSS }))

    await waitFor(() => expect(screen.getByRole('checkbox', { name: XSS })).toHaveAttribute('aria-checked', 'true'))
    expect(screen.getByText(XSS)).toHaveClass('line-through')
    expect(document.querySelector('img')).toBeNull()
  })
})
