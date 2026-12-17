import { screen, waitFor, within } from '@testing-library/react'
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
const TITLE_ERROR = 'El título es obligatorio y admite hasta 200 caracteres'
const DESCRIPTION_ERROR = 'La descripción admite hasta 2000 caracteres'

async function setup(initial = [makeTask({ id: 'a', title: 'Comprar leche', description: 'Entera' }), makeTask({ id: 'b', title: 'Pagar la luz' })]) {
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
const editButton = (title: string) => within(itemOf(title)).getByRole('button', { name: `Editar tarea: ${title}` })

const editing = () => {
  const title = screen.getAllByRole('textbox', { name: 'Título' }).find((field) => field.closest('li'))!
  const li = title.closest('li')!
  return {
    li,
    title,
    description: within(li).getByRole('textbox', { name: 'Descripción (opcional)' }),
    save: within(li).getByRole('button', { name: 'Guardar' }),
    cancel: within(li).getByRole('button', { name: 'Cancelar' }),
  }
}

function hold(backend: TasksBackend, then: () => Response | undefined = () => undefined) {
  const gate = deferred()
  backend.intercept('updateTask', async () => {
    await gate.promise
    return then()
  })
  return gate
}

describe('editar tarea (task-edit-delete.md)', () => {
  beforeEach(() => {
    clearSession()
    setAccessToken('aaa.bbb.ccc', 900)
  })

  describe('abrir y cancelar', () => {
    it('AC-02: "Editar" muestra los campos con los valores actuales (descripción vacía si no hay) y el foco en "Título"', async () => {
      const { user } = await setup()

      await user.click(editButton('Comprar leche'))
      const first = editing()
      expect(first.title).toHaveValue('Comprar leche')
      expect(first.description).toHaveValue('Entera')
      expect(first.title).toHaveFocus()
      await user.click(first.cancel)

      await user.click(editButton('Pagar la luz'))
      expect(editing().title).toHaveValue('Pagar la luz')
      expect(editing().description).toHaveValue('')
    })

    it('AC-03: "Cancelar" cierra sin llamar a updateTask y devuelve el foco a "Editar"', async () => {
      const { backend, user } = await setup()
      await user.click(editButton('Comprar leche'))
      await user.type(editing().title, ' cambiado')

      await user.click(editing().cancel)

      expect(backend.of('updateTask')).toHaveLength(0)
      expect(screen.getByText('Comprar leche')).toBeInTheDocument()
      expect(editButton('Comprar leche')).toHaveFocus()
    })

    it('AC-03: Escape en modo edición cierra descartando los cambios y devuelve el foco a "Editar"', async () => {
      const { backend, user } = await setup()
      await user.click(editButton('Comprar leche'))
      await user.type(editing().title, ' cambiado')

      await user.keyboard('{Escape}')

      expect(backend.of('updateTask')).toHaveLength(0)
      expect(screen.getByText('Comprar leche')).toBeInTheDocument()
      expect(editButton('Comprar leche')).toHaveFocus()
    })

    it('S-2 / PA-3: se pueden abrir varias ediciones a la vez, cada una con su estado', async () => {
      const { user } = await setup()

      await user.click(editButton('Comprar leche'))
      await user.click(editButton('Pagar la luz'))

      expect(screen.getAllByRole('textbox', { name: 'Título' })).toHaveLength(3) // dos ediciones y el formulario de alta
    })
  })

  describe('validación y envío', () => {
    it('AC-04: título vacío, de más de 200 o descripción de más de 2000 no llaman a updateTask y marcan el campo', async () => {
      const { backend, user } = await setup()
      await user.click(editButton('Comprar leche'))
      const { title, description, save } = editing()

      await user.clear(title)
      await user.click(save)
      expect(await screen.findByText(TITLE_ERROR)).toBeInTheDocument()
      expect(title).toHaveFocus()

      await user.click(title)
      await user.paste('a'.repeat(201))
      await user.click(save)
      expect(screen.getByText(TITLE_ERROR)).toBeInTheDocument()

      await user.clear(title)
      await user.type(title, 'Bien')
      await user.click(description)
      await user.paste('a'.repeat(2001))
      await user.click(save)
      expect(await screen.findByText(DESCRIPTION_ERROR)).toBeInTheDocument()
      expect(description).toHaveFocus()
      expect(backend.of('updateTask')).toHaveLength(0)
    })

    it('AC-05: guardar sin cambios (comparados tras recortar) cierra la edición sin llamar a updateTask', async () => {
      const { backend, user } = await setup()
      await user.click(editButton('Comprar leche'))
      await user.type(editing().title, '   ')

      await user.click(editing().save)

      expect(backend.of('updateTask')).toHaveLength(0)
      expect(screen.queryByRole('button', { name: 'Guardar' })).not.toBeInTheDocument()
      expect(editButton('Comprar leche')).toHaveFocus()
    })

    it('AC-06: envía un PATCH con Bearer y solo los campos modificados', async () => {
      const { backend, user } = await setup()
      await user.click(editButton('Comprar leche'))
      await user.clear(editing().title)
      await user.type(editing().title, '  Comprar pan  ')

      await user.click(editing().save)

      await waitFor(() => expect(backend.of('updateTask')).toHaveLength(1))
      expect(backend.of('updateTask')[0]).toMatchObject({
        method: 'PATCH',
        id: 'a',
        authorization: 'Bearer aaa.bbb.ccc',
        body: { title: 'Comprar pan' },
      })
    })

    it('AC-06: cambiar solo la descripción envía solo description', async () => {
      const { backend, user } = await setup()
      await user.click(editButton('Comprar leche'))
      await user.clear(editing().description)
      await user.type(editing().description, 'Deslactosada')

      await user.click(editing().save)

      await waitFor(() => expect(backend.of('updateTask')).toHaveLength(1))
      expect(backend.of('updateTask')[0]!.body).toEqual({ description: 'Deslactosada' })
    })

    it('AC-07: dejar vacía la descripción que existía envía description: null', async () => {
      const { backend, user } = await setup()
      await user.click(editButton('Comprar leche'))
      await user.clear(editing().description)

      await user.click(editing().save)

      await waitFor(() => expect(backend.of('updateTask')).toHaveLength(1))
      expect(backend.of('updateTask')[0]!.body).toEqual({ description: null })
    })

    it('AC-07: si la tarea no tenía descripción y sigue vacía, no se envía description', async () => {
      const { backend, user } = await setup()
      await user.click(editButton('Pagar la luz'))
      await user.type(editing().title, ' hoy')

      await user.click(editing().save)

      await waitFor(() => expect(backend.of('updateTask')).toHaveLength(1))
      expect(backend.of('updateTask')[0]!.body).toEqual({ title: 'Pagar la luz hoy' })
    })

    it('AC-08: al vaciar la descripción, mientras se espera la respuesta ya no se ve, y si falla vuelve', async () => {
      const { backend, user } = await setup()
      const gate = hold(backend, () => errorResponse('updateTask', 500))
      await user.click(editButton('Comprar leche'))
      await user.clear(editing().description)

      await user.click(editing().save)

      expect(screen.queryByText('Entera')).not.toBeInTheDocument()
      gate.resolve()
      expect(await screen.findByText(GENERIC)).toBeInTheDocument()
      expect(editing().description).toHaveValue('')
      await user.click(editing().cancel)
      expect(screen.getByText('Entera')).toBeInTheDocument()
    })

    it('AC-08: al guardar, antes de la respuesta, se ven los valores nuevos en modo lectura con aria-busy y el foco en "Editar"', async () => {
      const { backend, user } = await setup()
      const gate = hold(backend)
      await user.click(editButton('Comprar leche'))
      await user.clear(editing().title)
      await user.type(editing().title, 'Comprar pan')

      await user.click(editing().save)

      const item = screen.getByText('Comprar pan').closest('li')!
      expect(item).toHaveAttribute('aria-busy', 'true')
      expect(within(item).queryByRole('textbox')).not.toBeInTheDocument()
      expect(within(item).getByRole('button', { name: 'Editar tarea: Comprar pan' })).toHaveFocus()
      gate.resolve()
      await waitFor(() => expect(item).not.toHaveAttribute('aria-busy'))
    })

    it('AC-10: con el 200 la tarea pasa a ser la del servidor y se reconcilia con listTasks, sin duplicados', async () => {
      const { backend, user } = await setup()
      await user.click(editButton('Comprar leche'))
      await user.clear(editing().title)
      await user.type(editing().title, 'Comprar pan')

      await user.click(editing().save)

      await waitFor(() => expect(backend.of('listTasks')).toHaveLength(2))
      await waitFor(() => expect(screen.getByText('Comprar pan').closest('li')).not.toHaveAttribute('aria-busy'))
      expect(screen.queryByText('Comprar leche')).not.toBeInTheDocument()
      expect(within(screen.getByRole('list', { name: 'Tareas' })).getAllByRole('listitem')).toHaveLength(2)
    })

    it('AC-25: no reintenta updateTask de forma automática', async () => {
      const { backend, user } = await setup()
      backend.intercept('updateTask', () => errorResponse('updateTask', 502))
      await user.click(editButton('Comprar leche'))
      await user.type(editing().title, ' x')
      await user.click(editing().save)
      await screen.findByRole('alert')

      await new Promise((resolve) => setTimeout(resolve, 300))

      expect(backend.of('updateTask')).toHaveLength(1)
    })
  })

  describe('errores y rollback', () => {
    async function failWith(respond: (backend: TasksBackend) => Response) {
      const { backend, user } = await setup()
      backend.intercept('updateTask', () => respond(backend))
      await user.click(editButton('Comprar leche'))
      await user.clear(editing().title)
      await user.type(editing().title, 'Escrito por el usuario')
      await user.click(editing().save)
      return { backend, user }
    }

    it('AC-11: un 422 restaura los valores, reabre la edición con lo escrito y marca los campos con texto de la UI', async () => {
      await failWith(() =>
        errorResponse('updateTask', 422, {
          message: SERVER_TEXT,
          details: [
            { field: 'title', message: SERVER_TEXT },
            { field: 'description', message: SERVER_TEXT },
          ],
        }),
      )

      expect(await screen.findByText(TITLE_ERROR)).toBeInTheDocument()
      expect(screen.getByText(DESCRIPTION_ERROR)).toBeInTheDocument()
      expect(screen.queryByText(SERVER_TEXT)).not.toBeInTheDocument()
      const { title, li } = editing()
      expect(title).toHaveValue('Escrito por el usuario')
      expect(title).toHaveFocus()
      expect(li).not.toHaveAttribute('aria-busy')
      expect(screen.queryByText(GENERIC)).not.toBeInTheDocument() // el error por campo sustituye al aviso genérico
    })

    it.each([
      ['400', () => errorResponse('updateTask', 400, { message: SERVER_TEXT })],
      ['413', () => errorResponse('updateTask', 413, { message: SERVER_TEXT })],
      ['500', () => errorResponse('updateTask', 500, { message: SERVER_TEXT })],
      ['red', () => Response.error()],
    ])('AC-12: %s restaura, reabre la edición con lo escrito y muestra el mensaje genérico', async (_name, respond) => {
      await failWith(respond)

      expect(await screen.findByText(GENERIC)).toBeInTheDocument()
      expect(screen.queryByText(SERVER_TEXT)).not.toBeInTheDocument()
      expect(editing().title).toHaveValue('Escrito por el usuario')
      expect(screen.queryByText('Escrito por el usuario', { selector: 'p' })).not.toBeInTheDocument()
    })

    it('AC-13: un 502 restaura, reabre la edición y muestra "El servicio de tareas no está disponible…"', async () => {
      await failWith(() => errorResponse('updateTask', 502))

      expect(await screen.findByRole('alert')).toHaveTextContent(UNAVAILABLE)
      expect(editing().title).toHaveValue('Escrito por el usuario')
    })

    it('AC-14: un 504 restaura, reabre la edición, avisa que no se pudo confirmar y vuelve a pedir listTasks', async () => {
      const { backend } = await failWith(() => errorResponse('updateTask', 504))

      expect(await screen.findByRole('alert')).toHaveTextContent(UNCONFIRMED)
      expect(editing().title).toHaveValue('Escrito por el usuario')
      await waitFor(() => expect(backend.of('listTasks')).toHaveLength(2))
    })

    it('AC-15: un 404 quita la tarea de la lista, informa "La tarea ya no existe." sin reabrir la edición y refresca', async () => {
      const { backend } = await failWith((server) => {
        server.setItems(server.items.filter((item) => item.id !== 'a')) // el servidor ya no la tiene
        return errorResponse('updateTask', 404)
      })

      expect(await screen.findByText('La tarea ya no existe.')).toBeInTheDocument()
      expect(screen.queryByText('Comprar leche')).not.toBeInTheDocument()
      expect(screen.queryByText('Escrito por el usuario')).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Guardar' })).not.toBeInTheDocument()
      await waitFor(() => expect(backend.of('listTasks')).toHaveLength(2))
    })

    it('AC-27: un 401 deja el estado final a la política ante 401 y no reenvía la operación', async () => {
      const { backend } = await failWith(() => errorResponse('updateTask', 401))

      await waitFor(() => expect(getAccessToken()).toBeNull())
      await new Promise((resolve) => setTimeout(resolve, 200))
      expect(backend.of('updateTask')).toHaveLength(1)
      expect(screen.queryByText(GENERIC)).not.toBeInTheDocument()
    })
  })
  describe('con varias páginas cargadas', () => {
    it('AC-31: editar una tarea de la segunda página la cambia en su sitio, sin moverla ni pedir páginas nuevas por ello', async () => {
      const { backend, user } = await setupPaged()
      const listRequests = backend.of('listTasks').length
      const before = positionOf('Tarea t25')
      await user.click(editButton('Tarea t25'))
      await user.clear(editing().title)
      await user.type(editing().title, 'Editada en página dos')

      await user.click(editing().save)

      expect(positionOf('Editada en página dos')).toBe(before)
      await waitFor(() => expect(backend.of('updateTask')).toHaveLength(1))
      expect(backend.of('updateTask')[0]).toMatchObject({ id: 't25', body: { title: 'Editada en página dos' } })
      await waitFor(() => expect(backend.of('listTasks')).toHaveLength(listRequests + 2))
      await waitFor(() => expect(screen.getByText('Editada en página dos').closest('li')).not.toHaveAttribute('aria-busy'))
      expect(positionOf('Editada en página dos')).toBe(before)
      expect(screen.queryByText('Tarea t25')).not.toBeInTheDocument()
    })

    it('AC-31: un error al editar revierte solo esa tarea de la segunda página', async () => {
      const { backend, user } = await setupPaged()
      backend.intercept('updateTask', () => errorResponse('updateTask', 500))
      const before = positionOf('Tarea t25')
      await user.click(editButton('Tarea t25'))
      await user.clear(editing().title)
      await user.type(editing().title, 'Fallida')
      await user.click(editing().save)

      await screen.findByText(GENERIC)
      expect(editing().title).toHaveValue('Fallida')
      await user.click(editing().cancel)

      expect(within(screen.getByRole('list', { name: 'Tareas' })).getAllByRole('listitem')).toHaveLength(40)
      expect(positionOf('Tarea t25')).toBe(before)
      expect(positionOf('Tarea t26')).toBe(before + 1)
    })
  })

})
