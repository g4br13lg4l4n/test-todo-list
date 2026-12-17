import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { contractResponse } from '../../test/msw/contract-handlers'
import { server } from '../../test/msw/server'
import { renderApp } from '../../test/render-app'
import { installIntersectionObserver } from '../../test/intersection-observer'
import { createTasksBackend, deferred, errorResponse, makeTask, makeTasks, type TasksBackend } from '../../test/tasks-backend'
import { clearSession, getAccessToken, setAccessToken } from '../auth/session'

vi.mock('../auth/navigation', () => ({ redirectTo: vi.fn() }))

const UNAVAILABLE = 'El servicio de tareas no está disponible. Inténtalo de nuevo en unos minutos.'
const UNCONFIRMED = 'No pudimos confirmar si el cambio se guardó. Revisa tu lista antes de repetirlo.'
const GENERIC = 'No se pudo completar la operación. Inténtalo de nuevo.'
const SERVER_TEXT = 'TEXTO INTERNO DEL SERVIDOR'

const three = () => [
  makeTask({ id: 'a', title: 'Alfa', description: 'Primera letra' }),
  makeTask({ id: 'b', title: 'Beta' }),
  makeTask({ id: 'c', title: 'Gamma', completed: true, completedAt: '2026-12-16T15:04:05Z' }),
]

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

const itemOf = (title: string) => screen.getByText(title).closest('li')!
const checkbox = (title: string) => within(itemOf(title)).getByRole('checkbox', { name: title })
const order = () => within(screen.getByRole('list', { name: 'Tareas' })).getAllByRole('listitem').map((item) => /Alfa|Beta|Gamma/.exec(item.textContent ?? '')?.[0])

function hold(backend: TasksBackend, then: (count: number) => Response | undefined = () => undefined) {
  const gate = deferred()
  backend.intercept('updateTask', async ({ count }) => {
    await gate.promise
    return then(count)
  })
  return gate
}

describe('completar y descompletar una tarea (task-toggle.md)', () => {
  beforeEach(() => {
    clearSession()
    setAccessToken('aaa.bbb.ccc', 900)
  })

  describe('alternar con click', () => {
    it('AC-01: un click en cualquier parte de la tarea envía un PATCH con Bearer y solo completed, con el valor opuesto', async () => {
      const { backend, user } = await setup()

      await user.click(screen.getByText('Primera letra')) // la descripción
      await waitFor(() => expect(backend.of('updateTask')).toHaveLength(1))
      await user.click(itemOf('Gamma')) // el espacio de la fila
      await waitFor(() => expect(backend.of('updateTask')).toHaveLength(2))

      const [first, second] = backend.of('updateTask')
      expect(first).toMatchObject({ method: 'PATCH', id: 'a', authorization: 'Bearer aaa.bbb.ccc', body: { completed: true } })
      expect(second).toMatchObject({ id: 'c', body: { completed: false } })
    })

    it('AC-02: Editar y Eliminar no llaman a updateTask con completed', async () => {
      const { backend, user } = await setup()

      await user.click(within(itemOf('Alfa')).getByRole('button', { name: /Editar tarea/ }))
      await user.click(within(itemOf('Beta')).getByRole('button', { name: /Eliminar tarea/ }))
      await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Cancelar' }))

      expect(backend.of('updateTask')).toHaveLength(0)
    })

    it('AC-03: interactuar con los campos y botones de la edición o con el diálogo no alterna la tarea', async () => {
      const { backend, user } = await setup()
      await user.click(within(itemOf('Alfa')).getByRole('button', { name: /Editar tarea/ }))
      const li = screen.getAllByRole('textbox', { name: 'Título' }).find((field) => field.closest('li'))!.closest('li')!

      await user.click(within(li).getByRole('textbox', { name: 'Título' }))
      await user.click(within(li).getByRole('textbox', { name: 'Descripción (opcional)' }))
      await user.click(li.querySelector('form')!)
      await user.click(within(li).getByRole('button', { name: 'Cancelar' }))
      await user.click(within(itemOf('Beta')).getByRole('button', { name: /Eliminar tarea/ }))
      const dialog = await screen.findByRole('alertdialog')
      await user.click(within(dialog).getByText('Esta acción no se puede deshacer'))
      await user.click(within(dialog).getByRole('button', { name: 'Cancelar' }))

      expect(backend.of('updateTask')).toHaveLength(0)
    })

    it('AC-04: no envía userId, id, createdAt, updatedAt ni completedAt', async () => {
      const { backend, user } = await setup()

      await user.click(itemOf('Alfa'))

      await waitFor(() => expect(backend.of('updateTask')).toHaveLength(1))
      expect(Object.keys(backend.of('updateTask')[0]!.body as object)).toEqual(['completed'])
    })
  })

  describe('optimismo e indicador', () => {
    it('AC-05: antes de la respuesta se ve el estado nuevo (tachado, check y aria-checked), y al descompletar el normal', async () => {
      const { backend, user } = await setup()
      const gate = hold(backend)

      await user.click(itemOf('Alfa'))
      await user.click(itemOf('Gamma'))

      expect(checkbox('Alfa')).toHaveAttribute('aria-checked', 'true')
      expect(screen.getByText('Alfa')).toHaveClass('line-through')
      expect(checkbox('Alfa').querySelector('svg')).not.toBeNull()
      expect(checkbox('Gamma')).toHaveAttribute('aria-checked', 'false')
      expect(screen.getByText('Gamma')).not.toHaveClass('line-through')
      expect(checkbox('Gamma').querySelector('svg')).toBeNull()
      expect(itemOf('Alfa')).toHaveAttribute('aria-busy', 'true')
      gate.resolve()
      await waitFor(() => expect(itemOf('Alfa')).not.toHaveAttribute('aria-busy'))
    })

    it('AC-07: con el 200 se sustituye por la tarea del servidor, sin cambiar de posición, y se reconcilia con listTasks', async () => {
      const { backend, user } = await setup()

      await user.click(itemOf('Alfa'))

      await waitFor(() => expect(backend.of('listTasks')).toHaveLength(2))
      await waitFor(() => expect(itemOf('Alfa')).not.toHaveAttribute('aria-busy'))
      expect(order()).toEqual(['Alfa', 'Beta', 'Gamma'])
      expect(checkbox('Alfa')).toHaveAttribute('aria-checked', 'true')
    })

    it('AC-08: la tarea devuelta con completedAt omitido o null y completed: false se muestra igual', async () => {
      const { backend, user } = await setup()
      const returned = makeTask({ id: 'c', title: 'Gamma', completed: false, completedAt: null })
      backend.intercept('updateTask', () => {
        backend.setItems(backend.items.map((item) => (item.id === 'c' ? returned : item)))
        return Response.json(returned, { status: 200 })
      })

      await user.click(itemOf('Gamma'))

      await waitFor(() => expect(itemOf('Gamma')).not.toHaveAttribute('aria-busy'))
      expect(checkbox('Gamma')).toHaveAttribute('aria-checked', 'false')
      expect(itemOf('Gamma')).not.toHaveTextContent(/Invalid Date/)
    })

    it('AC-09: los clicks sobre una tarea con una operación pendiente se ignoran; las demás siguen operables', async () => {
      const { backend, user } = await setup()
      const gate = hold(backend)

      await user.click(itemOf('Alfa'))
      await user.click(itemOf('Alfa'))
      await user.click(itemOf('Alfa'))
      await user.click(itemOf('Beta'))

      await waitFor(() => expect(backend.of('updateTask')).toHaveLength(2))
      expect(backend.of('updateTask').map((request) => request.id)).toEqual(['a', 'b'])
      expect(checkbox('Alfa')).toHaveAttribute('aria-checked', 'true')
      gate.resolve()
    })

    it('AC-09: un doble click rápido cuenta como uno', async () => {
      const { backend, user } = await setup()
      const gate = hold(backend)

      await user.dblClick(itemOf('Alfa'))

      expect(backend.of('updateTask')).toHaveLength(1)
      gate.resolve()
    })

    it('AC-09: dos clicks en el mismo instante, antes de que se pinte el estado optimista, cuentan como uno', async () => {
      const { backend } = await setup()
      const gate = hold(backend)

      fireEvent.click(itemOf('Alfa'))
      fireEvent.click(itemOf('Alfa'))

      await waitFor(() => expect(backend.of('updateTask')).toHaveLength(1))
      await new Promise((resolve) => setTimeout(resolve, 100))
      expect(backend.of('updateTask')).toHaveLength(1)
      gate.resolve()
    })

    it('con la edición abierta, un click en el <li> fuera del formulario no alterna la tarea', async () => {
      const { backend, user } = await setup()
      await user.click(within(itemOf('Alfa')).getByRole('button', { name: /Editar tarea/ }))
      const li = screen.getAllByRole('textbox', { name: 'Título' }).find((field) => field.closest('li'))!.closest('li')!

      await user.click(li)

      expect(backend.of('updateTask')).toHaveLength(0)
    })

    it('AC-10: una tarea que aún se está creando no se puede alternar', async () => {
      const { backend, user } = await setup()
      const gate = deferred()
      backend.intercept('createTask', async () => {
        await gate.promise
        return undefined
      })
      await user.type(screen.getByRole('textbox', { name: 'Título' }), 'Recién creada{Enter}')

      await user.click(await screen.findByText('Recién creada'))

      expect(backend.of('updateTask')).toHaveLength(0)
      expect(within(itemOf('Recién creada')).getByRole('checkbox')).toHaveAttribute('aria-checked', 'false')
      gate.resolve()
    })
  })

  describe('errores y rollback', () => {
    it.each([
      ['400', () => errorResponse('updateTask', 400, { message: SERVER_TEXT })],
      ['413', () => errorResponse('updateTask', 413, { message: SERVER_TEXT })],
      ['422', () => errorResponse('updateTask', 422, { message: SERVER_TEXT })],
      ['500', () => errorResponse('updateTask', 500, { message: SERVER_TEXT })],
      ['red', () => Response.error()],
    ])('AC-11: %s devuelve la tarea a su estado anterior y muestra el mensaje genérico, sin el message del servidor', async (_name, respond) => {
      const { backend, user } = await setup()
      backend.intercept('updateTask', respond)

      await user.click(itemOf('Alfa'))

      expect(await screen.findByRole('alert')).toHaveTextContent(GENERIC)
      expect(screen.queryByText(SERVER_TEXT)).not.toBeInTheDocument()
      expect(checkbox('Alfa')).toHaveAttribute('aria-checked', 'false')
    })

    it('AC-12: un 502 revierte y muestra "El servicio de tareas no está disponible…"', async () => {
      const { backend, user } = await setup()
      backend.intercept('updateTask', () => errorResponse('updateTask', 502))

      await user.click(itemOf('Alfa'))

      expect(await screen.findByRole('alert')).toHaveTextContent(UNAVAILABLE)
      expect(checkbox('Alfa')).toHaveAttribute('aria-checked', 'false')
    })

    it('AC-13: un 504 revierte, avisa que no se pudo confirmar y vuelve a pedir listTasks', async () => {
      const { backend, user } = await setup()
      backend.intercept('updateTask', () => errorResponse('updateTask', 504))

      await user.click(itemOf('Alfa'))

      expect(await screen.findByRole('alert')).toHaveTextContent(UNCONFIRMED)
      expect(checkbox('Alfa')).toHaveAttribute('aria-checked', 'false')
      await waitFor(() => expect(backend.of('listTasks')).toHaveLength(2))
    })

    it('AC-14: un 404 quita la tarea, informa "La tarea ya no existe." y vuelve a pedir listTasks', async () => {
      const { backend, user } = await setup()
      backend.intercept('updateTask', () => {
        backend.setItems(backend.items.filter((item) => item.id !== 'a'))
        return errorResponse('updateTask', 404)
      })

      await user.click(itemOf('Alfa'))

      expect(await screen.findByText('La tarea ya no existe.')).toBeInTheDocument()
      expect(screen.queryByText('Alfa')).not.toBeInTheDocument()
      await waitFor(() => expect(backend.of('listTasks')).toHaveLength(2))
      expect(order()).toEqual(['Beta', 'Gamma'])
    })

    it('AC-15: no reintenta updateTask de forma automática', async () => {
      const { backend, user } = await setup()
      backend.intercept('updateTask', () => errorResponse('updateTask', 500))

      await user.click(itemOf('Alfa'))
      await screen.findByRole('alert')
      await new Promise((resolve) => setTimeout(resolve, 300))

      expect(backend.of('updateTask')).toHaveLength(1)
    })

    it('AC-16: el rollback solo restaura la tarea afectada y no toca otras tareas ni operaciones en curso', async () => {
      const { backend, user } = await setup()
      const gate = deferred()
      backend.intercept('updateTask', async ({ request }) => {
        if (request.id === 'a') return errorResponse('updateTask', 500)
        await gate.promise
        return undefined
      })

      await user.click(itemOf('Beta'))
      await user.click(itemOf('Alfa'))
      await screen.findByRole('alert')

      expect(checkbox('Alfa')).toHaveAttribute('aria-checked', 'false')
      expect(checkbox('Beta')).toHaveAttribute('aria-checked', 'true')
      expect(checkbox('Gamma')).toHaveAttribute('aria-checked', 'true')
      gate.resolve()
    })
  })

  describe('sesión', () => {
    it('AC-17: un 401 delega en la política ante 401 y no reenvía el cambio', async () => {
      const { backend, user } = await setup()
      backend.intercept('updateTask', () => errorResponse('updateTask', 401))

      await user.click(itemOf('Alfa'))

      await waitFor(() => expect(getAccessToken()).toBeNull())
      await new Promise((resolve) => setTimeout(resolve, 200))
      expect(backend.of('updateTask')).toHaveLength(1)
      expect(screen.queryByText(GENERIC)).not.toBeInTheDocument()
    })
  })

  describe('accesibilidad', () => {
    it('AC-20: con teclado, Espacio y Enter sobre el control provocan una sola petición cada uno', async () => {
      const { backend, user } = await setup()
      checkbox('Alfa').focus()

      await user.keyboard(' ')
      await waitFor(() => expect(backend.of('updateTask')).toHaveLength(1))
      await waitFor(() => expect(itemOf('Alfa')).not.toHaveAttribute('aria-busy'))
      await user.keyboard('{Enter}')
      await waitFor(() => expect(backend.of('updateTask')).toHaveLength(2))

      expect(backend.of('updateTask').map((request) => request.body)).toEqual([{ completed: true }, { completed: false }])
    })

    it('AC-20: el control es enfocable por tabulación', async () => {
      const { user } = await setup()
      const target = checkbox('Alfa')

      for (let attempts = 0; attempts < 30 && document.activeElement !== target; attempts += 1) await user.tab()

      expect(target).toHaveFocus()
    })

    it('AC-21: el foco se conserva en el control al alternar con teclado', async () => {
      const { backend, user } = await setup()
      checkbox('Alfa').focus()

      await user.keyboard(' ')
      await waitFor(() => expect(backend.of('listTasks')).toHaveLength(2))
      await waitFor(() => expect(itemOf('Alfa')).not.toHaveAttribute('aria-busy'))

      expect(checkbox('Alfa')).toHaveFocus()
    })

    it('AC-22: un éxito no usa alertas ni avisos: solo cambia aria-checked', async () => {
      const { backend, user } = await setup()

      await user.click(itemOf('Alfa'))
      await waitFor(() => expect(backend.of('listTasks')).toHaveLength(2))

      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
      expect(checkbox('Alfa')).toHaveAttribute('aria-checked', 'true')
    })
  })
  describe('con varias páginas cargadas', () => {
    it('AC-23: alternar una tarea de la segunda página cambia su estado en su sitio, sin moverla ni pedir páginas nuevas por ello', async () => {
      const { backend, user } = await setupPaged()
      const listRequests = backend.of('listTasks').length
      const before = positionOf('Tarea t25')

      await user.click(itemOf('Tarea t25'))

      expect(checkbox('Tarea t25')).toHaveAttribute('aria-checked', 'true')
      expect(positionOf('Tarea t25')).toBe(before)
      await waitFor(() => expect(backend.of('updateTask')).toHaveLength(1))
      expect(backend.of('updateTask')[0]).toMatchObject({ id: 't25', body: { completed: true } })
      await waitFor(() => expect(backend.of('listTasks')).toHaveLength(listRequests + 2))
      await waitFor(() => expect(itemOf('Tarea t25')).not.toHaveAttribute('aria-busy'))
      expect(checkbox('Tarea t25')).toHaveAttribute('aria-checked', 'true')
      expect(positionOf('Tarea t25')).toBe(before)
    })

    it('AC-23: un error al alternar revierte solo esa tarea de la segunda página', async () => {
      const { backend, user } = await setupPaged()
      backend.intercept('updateTask', () => errorResponse('updateTask', 500))
      await user.click(itemOf('Tarea t25'))

      await screen.findByRole('alert')

      await waitFor(() => expect(checkbox('Tarea t25')).toHaveAttribute('aria-checked', 'false'))
      expect(checkbox('Tarea t26')).toHaveAttribute('aria-checked', 'false')
      expect(checkbox('Tarea t01')).toHaveAttribute('aria-checked', 'false')
    })
  })

})
