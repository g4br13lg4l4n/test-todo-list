import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { contractResponse } from '../../test/msw/contract-handlers'
import { server } from '../../test/msw/server'
import { renderApp } from '../../test/render-app'
import { installIntersectionObserver } from '../../test/intersection-observer'
import { createTasksBackend, deferred, errorResponse, makeTask, makeTasks } from '../../test/tasks-backend'
import { clearSession, getAccessToken, setAccessToken } from '../auth/session'

vi.mock('../auth/navigation', () => ({ redirectTo: vi.fn() }))

const UNAVAILABLE = 'El servicio de tareas no está disponible. Inténtalo de nuevo en unos minutos.'
const UNCONFIRMED = 'No pudimos confirmar si el cambio se guardó. Revisa tu lista antes de repetirlo.'
const GENERIC = 'No se pudo completar la operación. Inténtalo de nuevo.'

const three = () => [makeTask({ id: 'a', title: 'Alfa' }), makeTask({ id: 'b', title: 'Beta' }), makeTask({ id: 'c', title: 'Gamma' })]

async function setup(initial = three()) {
  const backend = createTasksBackend(initial)
  server.use(contractResponse('getMe'), ...backend.handlers)
  renderApp({ path: '/' })
  await screen.findByRole('list', { name: 'Tareas' })
  return { backend, user: userEvent.setup() }
}


/** 45 tareas en un servicio que pagina (20 por página); se carga la segunda página con el centinela. */
async function setupPaged() {
  const backend = createTasksBackend(makeTasks(45))
  server.use(contractResponse('getMe'), ...backend.handlers)
  const io = installIntersectionObserver()
  renderApp({ path: '/' })
  await screen.findByRole('list', { name: 'Tareas' })
  io.trigger(true)
  await screen.findByText('Tarea t40')
  return { backend, io, user: userEvent.setup() }
}
const positionOf = (title: string) =>
  within(screen.getByRole('list', { name: 'Tareas' }))
    .getAllByRole('listitem')
    .findIndex((item) => item.textContent?.includes(title))

const deleteButton = (title: string) => screen.getByRole('button', { name: `Eliminar tarea: ${title}` })
const titles = () => within(screen.getByRole('list', { name: 'Tareas' })).getAllByRole('listitem').map((item) => /Alfa|Beta|Gamma/.exec(item.textContent ?? '')?.[0])

async function confirmDelete(user: ReturnType<typeof userEvent.setup>, title: string) {
  await user.click(deleteButton(title))
  await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Eliminar' }))
}

describe('eliminar tarea (task-edit-delete.md)', () => {
  beforeEach(() => {
    clearSession()
    setAccessToken('aaa.bbb.ccc', 900)
  })

  describe('confirmación', () => {
    it('AC-17: "Eliminar" abre un alertdialog con el título y el aviso, sin llamar a deleteTask, con el foco en "Cancelar" y atrapado', async () => {
      const { backend, user } = await setup()

      await user.click(deleteButton('Beta'))

      const dialog = await screen.findByRole('alertdialog')
      expect(dialog).toHaveAccessibleName('¿Eliminar "Beta"?')
      expect(dialog).toHaveAccessibleDescription('Esta acción no se puede deshacer')
      expect(within(dialog).getByRole('button', { name: 'Cancelar' })).toHaveFocus()
      await user.tab()
      expect(within(dialog).getByRole('button', { name: 'Eliminar' })).toHaveFocus()
      await user.tab()
      expect(dialog.contains(document.activeElement)).toBe(true)
      expect(backend.of('deleteTask')).toHaveLength(0)
    })

    it.each([
      ['Cancelar', async (user: ReturnType<typeof userEvent.setup>) => user.click(screen.getByRole('button', { name: 'Cancelar' }))],
      ['Escape', async (user: ReturnType<typeof userEvent.setup>) => user.keyboard('{Escape}')],
      ['click fuera', async (user: ReturnType<typeof userEvent.setup>) => user.click(screen.getByRole('alertdialog').parentElement!)],
    ])('AC-18: %s cierra el diálogo sin llamar a deleteTask y devuelve el foco a "Eliminar"', async (_name, dismiss) => {
      const { backend, user } = await setup()
      await user.click(deleteButton('Beta'))
      await screen.findByRole('alertdialog')

      await dismiss(user)

      await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
      expect(deleteButton('Beta')).toHaveFocus()
      expect(backend.of('deleteTask')).toHaveLength(0)
      expect(screen.getByText('Beta')).toBeInTheDocument()
    })
  })

  describe('eliminación optimista', () => {
    it('AC-19: al confirmar, con una sola petición DELETE con Bearer, cierra el diálogo y quita la tarea antes de la respuesta', async () => {
      const { backend, user } = await setup()
      const gate = deferred()
      backend.intercept('deleteTask', async () => {
        await gate.promise
        return undefined
      })

      await confirmDelete(user, 'Beta')

      await waitFor(() => expect(screen.queryByText('Beta')).not.toBeInTheDocument())
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
      expect(titles()).toEqual(['Alfa', 'Gamma'])
      expect(backend.of('deleteTask')).toHaveLength(1)
      expect(backend.of('deleteTask')[0]).toMatchObject({ method: 'DELETE', id: 'b', authorization: 'Bearer aaa.bbb.ccc' })
      gate.resolve()
    })

    it('AC-20: el foco pasa al "Eliminar" de la tarea siguiente', async () => {
      const { user } = await setup()

      await confirmDelete(user, 'Alfa')

      await waitFor(() => expect(deleteButton('Beta')).toHaveFocus())
    })

    it('AC-20: si era la última, al "Eliminar" de la anterior', async () => {
      const { user } = await setup()

      await confirmDelete(user, 'Gamma')

      await waitFor(() => expect(deleteButton('Beta')).toHaveFocus())
    })

    it('AC-20: si la lista queda vacía, al campo "Título" del formulario, nunca al body', async () => {
      const { user } = await setup([makeTask({ id: 'a', title: 'Alfa' })])

      await confirmDelete(user, 'Alfa')

      await waitFor(() => expect(screen.getByRole('textbox', { name: 'Título' })).toHaveFocus())
      expect(document.body).not.toBe(document.activeElement)
    })

    it('AC-20: el foco salta la tarea vecina que aún se está guardando', async () => {
      const { backend, user } = await setup()
      const gate = deferred()
      backend.intercept('updateTask', async () => {
        await gate.promise
        return undefined
      })
      await user.click(screen.getByText('Beta')) // Beta queda en vuelo

      await confirmDelete(user, 'Alfa')

      await waitFor(() => expect(deleteButton('Gamma')).toHaveFocus())
      gate.resolve()
    })

    it('AC-21: con el 204 la tarea sigue eliminada y se reconcilia con listTasks', async () => {
      const { backend, user } = await setup()

      await confirmDelete(user, 'Beta')

      await waitFor(() => expect(backend.of('listTasks')).toHaveLength(2))
      expect(titles()).toEqual(['Alfa', 'Gamma'])
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    })

    it('AC-22: un 404 mantiene la tarea fuera, informa "La tarea ya no existe." (no es una alerta) y no revierte', async () => {
      const { backend, user } = await setup()
      backend.intercept('deleteTask', () => {
        backend.setItems(backend.items.filter((item) => item.id !== 'b')) // otro dispositivo ya la eliminó
        return errorResponse('deleteTask', 404)
      })

      await confirmDelete(user, 'Beta')

      expect(await screen.findByText('La tarea ya no existe.')).toBeInTheDocument()
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
      await new Promise((resolve) => setTimeout(resolve, 100))
      expect(screen.queryByText('Beta')).not.toBeInTheDocument()
    })
  })

  describe('errores', () => {
    it.each([
      ['400', () => errorResponse('deleteTask', 400), GENERIC],
      ['500', () => errorResponse('deleteTask', 500), GENERIC],
      ['red', () => Response.error(), GENERIC],
      ['502', () => errorResponse('deleteTask', 502), UNAVAILABLE],
    ])('AC-23: %s devuelve la tarea a su posición original y muestra el mensaje del mapa', async (_name, respond, message) => {
      const { backend, user } = await setup()
      backend.intercept('deleteTask', respond)

      await confirmDelete(user, 'Beta')

      expect(await screen.findByRole('alert')).toHaveTextContent(message)
      expect(titles()).toEqual(['Alfa', 'Beta', 'Gamma'])
    })

    it('AC-24: un 504 devuelve la tarea, avisa que no se pudo confirmar y vuelve a pedir listTasks', async () => {
      const { backend, user } = await setup()
      backend.intercept('deleteTask', () => errorResponse('deleteTask', 504))

      await confirmDelete(user, 'Beta')

      expect(await screen.findByRole('alert')).toHaveTextContent(UNCONFIRMED)
      expect(titles()).toEqual(['Alfa', 'Beta', 'Gamma'])
      await waitFor(() => expect(backend.of('listTasks')).toHaveLength(2))
    })

    it('AC-25: no reintenta deleteTask de forma automática', async () => {
      const { backend, user } = await setup()
      backend.intercept('deleteTask', () => errorResponse('deleteTask', 502))

      await confirmDelete(user, 'Beta')
      await screen.findByRole('alert')
      await new Promise((resolve) => setTimeout(resolve, 300))

      expect(backend.of('deleteTask')).toHaveLength(1)
    })

    it('AC-27: un 401 deja el estado a la política ante 401 y no reenvía la operación', async () => {
      const { backend, user } = await setup()
      backend.intercept('deleteTask', () => errorResponse('deleteTask', 401))

      await confirmDelete(user, 'Beta')

      await waitFor(() => expect(getAccessToken()).toBeNull())
      await new Promise((resolve) => setTimeout(resolve, 200))
      expect(backend.of('deleteTask')).toHaveLength(1)
      expect(screen.queryByText(GENERIC)).not.toBeInTheDocument()
    })

    it('AC-30: un fallo al eliminar no altera otras tareas ni otras operaciones en curso', async () => {
      const { backend, user } = await setup()
      const gate = deferred()
      backend.intercept('updateTask', async () => {
        await gate.promise
        return undefined
      })
      backend.intercept('deleteTask', () => errorResponse('deleteTask', 500))
      await user.click(screen.getByText('Alfa')) // alternar Alfa queda en vuelo

      await confirmDelete(user, 'Gamma')
      await screen.findByRole('alert')

      expect(titles()).toEqual(['Alfa', 'Beta', 'Gamma'])
      expect(within(screen.getByText('Alfa').closest('li')!).getByRole('checkbox')).toHaveAttribute('aria-checked', 'true')
      expect(within(screen.getByText('Beta').closest('li')!).getByRole('checkbox')).toHaveAttribute('aria-checked', 'false')
      gate.resolve()
    })
  })
  describe('con varias páginas cargadas', () => {
    it('AC-31: eliminar una tarea de la segunda página la quita en su sitio y, si falla, la devuelve a su posición', async () => {
      const { backend, user } = await setupPaged()
      backend.intercept('deleteTask', () => errorResponse('deleteTask', 500))
      const before = positionOf('Tarea t25')

      await confirmDelete(user, 'Tarea t25')

      await screen.findByRole('alert')
      await waitFor(() => expect(positionOf('Tarea t25')).toBe(before))
      expect(positionOf('Tarea t26')).toBe(before + 1)
      expect(within(screen.getByRole('list', { name: 'Tareas' })).getAllByRole('listitem')).toHaveLength(40)
    })

    it('AC-31: al confirmar el borrado de una tarea de la segunda página desaparece al instante y sin pedir páginas nuevas por ello', async () => {
      const { backend, user } = await setupPaged()
      const gate = deferred()
      backend.intercept('deleteTask', async () => {
        await gate.promise
        return undefined
      })
      const listRequests = backend.of('listTasks').length

      await confirmDelete(user, 'Tarea t25')

      await waitFor(() => expect(screen.queryByText('Tarea t25')).not.toBeInTheDocument())
      expect(within(screen.getByRole('list', { name: 'Tareas' })).getAllByRole('listitem')).toHaveLength(39)
      expect(backend.of('listTasks')).toHaveLength(listRequests)
      gate.resolve()
    })

    it('AC-32: eliminar una tarea no invalida el cursor: la página siguiente llega sin duplicados ni huecos', async () => {
      const backend = createTasksBackend(makeTasks(45))
      server.use(contractResponse('getMe'), ...backend.handlers)
      const io = installIntersectionObserver()
      renderApp({ path: '/' })
      await screen.findByRole('list', { name: 'Tareas' })
      const user = userEvent.setup()

      await confirmDelete(user, 'Tarea t05')
      await waitFor(() => expect(backend.of('deleteTask')).toHaveLength(1))
      await waitFor(() => expect(backend.of('listTasks')).toHaveLength(2))
      await waitFor(() => expect(screen.queryByRole('status', { name: 'Cargando más tareas' })).not.toBeInTheDocument())
      io.trigger(true)
      await screen.findByText('Tarea t40')
      io.trigger(true)
      await screen.findByText('Tarea t45')

      const shown = within(screen.getByRole('list', { name: 'Tareas' }))
        .getAllByRole('listitem')
        .map((item) => /Tarea t\d{2}/.exec(item.textContent ?? '')?.[0])
      expect(shown).toEqual(makeTasks(45).filter((task) => task.id !== 't05').map((task) => task.title))
    })
  })

})
