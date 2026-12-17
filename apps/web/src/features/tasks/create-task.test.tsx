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
const XSS = '<img src=x onerror=alert(1)>'

const titleField = () => screen.getByRole('textbox', { name: 'Título' })
const descriptionField = () => screen.getByRole('textbox', { name: 'Descripción (opcional)' })
const submitButton = () => screen.getByRole('button', { name: 'Agregar tarea' })

async function setup(initial = [makeTask({ id: 'old', title: 'Tarea existente' })]) {
  const backend = createTasksBackend(initial)
  server.use(contractResponse('getMe'), ...backend.handlers)
  renderApp({ path: '/' })
  await screen.findByRole('list', { name: 'Tareas' })
  return { backend, user: userEvent.setup() }
}

async function fill(user: ReturnType<typeof userEvent.setup>, title: string, description = '') {
  await user.type(titleField(), title)
  if (description) await user.type(descriptionField(), description)
  await user.click(submitButton())
}

/** Retiene la respuesta de `createTask` hasta que el test la suelte. */
function holdCreate(backend: TasksBackend, then: () => Response | undefined = () => undefined) {
  const gate = deferred()
  backend.intercept('createTask', async () => {
    await gate.promise
    return then()
  })
  return gate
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

const itemsText = () => within(screen.getByRole('list', { name: 'Tareas' })).getAllByRole('listitem')

describe('crear tarea con actualización optimista (task-create.md)', () => {
  beforeEach(() => {
    clearSession()
    setAccessToken('aaa.bbb.ccc', 900)
  })

  describe('envío optimista', () => {
    it('AC-09: antes de la respuesta la tarea aparece arriba con "Guardando…", el formulario queda limpio y el foco vuelve a "Título"', async () => {
      const { backend, user } = await setup()
      const gate = holdCreate(backend)

      await fill(user, 'Comprar leche', 'Entera')

      const [first] = itemsText()
      expect(first).toHaveTextContent('Comprar leche')
      expect(first).toHaveTextContent('Entera')
      expect(first).toHaveTextContent('Guardando…')
      expect(first).toHaveAttribute('aria-busy', 'true')
      expect(titleField()).toHaveValue('')
      expect(descriptionField()).toHaveValue('')
      expect(titleField()).toHaveFocus()
      expect(itemsText()).toHaveLength(2)
      gate.resolve()
      await waitFor(() => expect(screen.queryByText('Guardando…')).not.toBeInTheDocument())
    })

    it('AC-10: la tarea en "Guardando…" no se puede completar, editar ni eliminar', async () => {
      const { backend, user } = await setup()
      const gate = holdCreate(backend)
      await fill(user, 'Pendiente de guardar')
      const [pending] = itemsText()

      await user.click(within(pending!).getByRole('button', { name: /Editar tarea/ }))
      await user.click(within(pending!).getByRole('button', { name: /Eliminar tarea/ }))
      await user.click(pending!)

      expect(within(pending!).getByRole('checkbox')).toHaveAttribute('aria-disabled', 'true')
      expect(within(pending!).queryByRole('textbox')).not.toBeInTheDocument()
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
      expect(backend.of('updateTask')).toHaveLength(0)
      expect(backend.of('deleteTask')).toHaveLength(0)
      gate.resolve()
    })

    it('AC-11: con el 201 la tarea optimista pasa a ser la real, sin duplicados, y se anuncia "Tarea creada"', async () => {
      const { backend, user } = await setup()

      await fill(user, 'Comprar leche')

      await waitFor(() => expect(screen.queryByText('Guardando…')).not.toBeInTheDocument())
      expect(screen.getAllByText('Comprar leche')).toHaveLength(1)
      expect(itemsText()).toHaveLength(2)
      expect(itemsText()[0]).toHaveTextContent('Comprar leche')
      expect(itemsText()[0]!.querySelector('time')).not.toBeNull()
      expect(screen.getByText('Tarea creada')).toBeInTheDocument()
      expect(backend.of('createTask')).toHaveLength(1)
    })

    it('AC-12: al terminar vuelve a pedir listTasks y el resultado coincide con el servidor, sin duplicados', async () => {
      const { backend, user } = await setup()

      await fill(user, 'Comprar leche')

      await waitFor(() => expect(backend.of('listTasks')).toHaveLength(2))
      await waitFor(() => expect(screen.queryByText('Guardando…')).not.toBeInTheDocument())
      expect(itemsText()).toHaveLength(2)
      expect(screen.getAllByText('Comprar leche')).toHaveLength(1)
    })

    it('AC-12: si la creación falla también reconcilia con listTasks', async () => {
      const { backend, user } = await setup()
      backend.intercept('createTask', () => errorResponse('createTask', 500))

      await fill(user, 'Fallida')

      await waitFor(() => expect(backend.of('listTasks')).toHaveLength(2))
    })

    it('AC-13: dos envíos seguidos muestran ambas tareas optimistas y cada una se confirma o revierte por separado', async () => {
      const { backend, user } = await setup()
      const first = deferred()
      const second = deferred()
      backend.intercept('createTask', async ({ count }) => {
        await (count === 1 ? first : second).promise
        return count === 1 ? errorResponse('createTask', 500) : undefined
      })

      await fill(user, 'Primera nueva')
      await fill(user, 'Segunda nueva')

      expect(itemsText().map((item) => /Primera nueva|Segunda nueva|Tarea existente/.exec(item.textContent ?? '')?.[0])).toEqual([
        'Segunda nueva',
        'Primera nueva',
        'Tarea existente',
      ])
      second.resolve()
      await waitFor(() => expect(screen.getByText('Tarea creada')).toBeInTheDocument())
      expect(screen.getByText('Segunda nueva')).toBeInTheDocument()
      expect(screen.getByText('Primera nueva')).toBeInTheDocument()
      first.resolve()
      await waitFor(() => expect(screen.queryByText('Primera nueva')).not.toBeInTheDocument())
      expect(screen.getByText('Segunda nueva')).toBeInTheDocument()
    })
  })

  describe('errores y rollback', () => {
    it('AC-14: un 422 quita la tarea optimista, recupera lo enviado y marca cada campo con texto de la UI, nunca el del servidor', async () => {
      const { backend, user } = await setup()
      backend.intercept('createTask', () =>
        errorResponse('createTask', 422, {
          message: SERVER_TEXT,
          details: [
            { field: 'title', message: SERVER_TEXT },
            { field: 'description', message: SERVER_TEXT },
          ],
        }),
      )

      await fill(user, 'Mi título', 'Mi descripción')

      expect(await screen.findByText('El título es obligatorio y admite hasta 200 caracteres')).toBeInTheDocument()
      expect(screen.getByText('La descripción admite hasta 2000 caracteres')).toBeInTheDocument()
      expect(screen.queryByText(SERVER_TEXT)).not.toBeInTheDocument()
      expect(titleField()).toHaveValue('Mi título')
      expect(descriptionField()).toHaveValue('Mi descripción')
      expect(screen.queryByText('Mi título', { selector: 'p' })).not.toBeInTheDocument()
      expect(itemsText()).toHaveLength(1)
      expect(titleField()).toHaveFocus()
    })

    it('AC-14: si el 422 solo señala la descripción, el foco va a ese campo y el título no queda marcado', async () => {
      const { backend, user } = await setup()
      backend.intercept('createTask', () => errorResponse('createTask', 422, { details: [{ field: 'description', message: SERVER_TEXT }] }))

      await fill(user, 'Mi título', 'Mi descripción')

      expect(await screen.findByText('La descripción admite hasta 2000 caracteres')).toBeInTheDocument()
      await waitFor(() => expect(descriptionField()).toHaveFocus())
      expect(titleField()).not.toHaveAttribute('aria-invalid')
    })

    it('AC-15: un 422 con un campo desconocido muestra el error genérico de escritura en la región de avisos', async () => {
      const { backend, user } = await setup()
      backend.intercept('createTask', () => errorResponse('createTask', 422, { details: [{ field: 'completed', message: SERVER_TEXT }] }))

      await fill(user, 'Mi título')

      expect(await screen.findByRole('alert')).toHaveTextContent(GENERIC)
      expect(screen.queryByText(SERVER_TEXT)).not.toBeInTheDocument()
      expect(titleField()).not.toHaveAttribute('aria-invalid')
      expect(itemsText()).toHaveLength(1)
    })

    it.each([
      ['400', () => errorResponse('createTask', 400, { message: SERVER_TEXT })],
      ['413', () => errorResponse('createTask', 413, { message: SERVER_TEXT })],
      ['500', () => errorResponse('createTask', 500, { message: SERVER_TEXT })],
      ['red', () => Response.error()],
    ])('AC-16: %s quita la tarea optimista, recupera el contenido y muestra el mensaje genérico, sin el message del servidor', async (_name, respond) => {
      const { backend, user } = await setup()
      backend.intercept('createTask', respond)

      await fill(user, 'Mi título', 'Mi descripción')

      expect(await screen.findByRole('alert')).toHaveTextContent(GENERIC)
      expect(screen.queryByText(SERVER_TEXT)).not.toBeInTheDocument()
      expect(titleField()).toHaveValue('Mi título')
      expect(descriptionField()).toHaveValue('Mi descripción')
      expect(itemsText()).toHaveLength(1)
    })

    it('AC-17: un 502 revierte y muestra "El servicio de tareas no está disponible…"', async () => {
      const { backend, user } = await setup()
      backend.intercept('createTask', () => errorResponse('createTask', 502))

      await fill(user, 'Mi título')

      expect(await screen.findByRole('alert')).toHaveTextContent(UNAVAILABLE)
      expect(titleField()).toHaveValue('Mi título')
      expect(itemsText()).toHaveLength(1)
    })

    it('AC-18: un 504 revierte, avisa que no se pudo confirmar y vuelve a pedir listTasks', async () => {
      const { backend, user } = await setup()
      backend.intercept('createTask', () => errorResponse('createTask', 504))

      await fill(user, 'Mi título')

      expect(await screen.findByRole('alert')).toHaveTextContent(UNCONFIRMED)
      expect(titleField()).toHaveValue('Mi título')
      await waitFor(() => expect(backend.of('listTasks')).toHaveLength(2))
    })

    it('AC-19: tras un error no se sobrescribe lo que el usuario escribió mientras tanto', async () => {
      const { backend, user } = await setup()
      const gate = holdCreate(backend, () => errorResponse('createTask', 500))
      await fill(user, 'Título enviado')
      await user.type(titleField(), 'Otro título')

      gate.resolve()

      expect(await screen.findByRole('alert')).toHaveTextContent(GENERIC)
      expect(titleField()).toHaveValue('Otro título')
      expect(descriptionField()).toHaveValue('')
    })

    it('AC-19: un 422 con el formulario ocupado no pisa lo escrito y lo explica en la región de avisos', async () => {
      const { backend, user } = await setup()
      const gate = holdCreate(backend, () => errorResponse('createTask', 422, { details: [{ field: 'title', message: SERVER_TEXT }] }))
      await fill(user, 'Título enviado')
      await user.type(descriptionField(), 'Escribiendo otra')

      gate.resolve()

      expect(await screen.findByRole('alert')).toHaveTextContent(GENERIC)
      expect(descriptionField()).toHaveValue('Escribiendo otra')
      expect(titleField()).toHaveValue('')
      expect(titleField()).not.toHaveAttribute('aria-invalid')
    })

    it('el aviso se cierra con "Cerrar aviso" y un aviso nuevo sustituye al anterior', async () => {
      const { backend, user } = await setup()
      backend.intercept('createTask', ({ count }) => errorResponse('createTask', count === 1 ? 502 : 504))

      await fill(user, 'Primera')
      expect(await screen.findByRole('alert')).toHaveTextContent(UNAVAILABLE)
      await user.click(screen.getByRole('button', { name: 'Cerrar aviso' }))
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()

      await fill(user, 'Segunda')
      expect(await screen.findByText(UNCONFIRMED)).toBeInTheDocument()
      await fill(user, 'Tercera')
      await waitFor(() => expect(backend.of('createTask')).toHaveLength(3))
      expect(await screen.findAllByRole('alert')).toHaveLength(1)
    })

    it('AC-20: no reintenta createTask de forma automática, ni con 502 ni con red', async () => {
      const { backend, user } = await setup()
      backend.intercept('createTask', () => errorResponse('createTask', 502))

      await fill(user, 'Mi título')
      await screen.findByRole('alert')
      await new Promise((resolve) => setTimeout(resolve, 300))

      expect(backend.of('createTask')).toHaveLength(1)
    })

    it('AC-21: revertir la tarea optimista no altera otras tareas ni otras operaciones en curso', async () => {
      const { backend, user } = await setup([makeTask({ id: 'a', title: 'Alfa' }), makeTask({ id: 'b', title: 'Beta' })])
      const gate = deferred()
      backend.intercept('updateTask', async () => {
        await gate.promise
        return undefined
      })
      backend.intercept('createTask', () => errorResponse('createTask', 500))
      await user.click(screen.getByText('Alfa')) // alternar Alfa queda en vuelo

      await fill(user, 'Fallida')
      await screen.findByRole('alert')

      expect(screen.getByText('Alfa')).toBeInTheDocument()
      expect(screen.getByText('Beta')).toBeInTheDocument()
      expect(screen.getAllByRole('checkbox')[0]).toHaveAttribute('aria-checked', 'true')
      expect(itemsText()).toHaveLength(2)
      gate.resolve()
    })
  })

  describe('sesión y seguridad (RNF-05)', () => {
    it('AC-22: un 401 descarta la tarea optimista y delega en la política, sin reenviar la creación', async () => {
      const { backend, user } = await setup()
      backend.intercept('createTask', () => errorResponse('createTask', 401))

      await fill(user, 'Mi título')

      await waitFor(() => expect(getAccessToken()).toBeNull())
      await new Promise((resolve) => setTimeout(resolve, 200))
      expect(backend.of('createTask')).toHaveLength(1)
      expect(screen.queryByText('Guardando…')).not.toBeInTheDocument()
      expect(screen.queryByText('Mi título', { selector: 'p' })).not.toBeInTheDocument()
      expect(screen.queryByText(GENERIC)).not.toBeInTheDocument()
      expect(backend.of('listTasks')).toHaveLength(1)
    })

    it('AC-23: un título y una descripción con HTML se envían sin modificar y se muestran como texto, optimista y confirmada', async () => {
      const alert = vi.spyOn(window, 'alert').mockImplementation(() => {})
      const { backend, user } = await setup()
      const gate = holdCreate(backend)

      await user.click(titleField())
      await user.paste(XSS)
      await user.click(descriptionField())
      await user.paste(`desc ${XSS}`)
      await user.click(submitButton())

      const [optimistic] = itemsText()
      expect(within(optimistic!).getByText(XSS)).toBeInTheDocument()
      expect(optimistic!.querySelector('img')).toBeNull()
      gate.resolve()
      await waitFor(() => expect(screen.queryByText('Guardando…')).not.toBeInTheDocument())

      expect(backend.of('createTask')[0]!.body).toEqual({ title: XSS, description: `desc ${XSS}` })
      expect(within(itemsText()[0]!).getByText(XSS)).toBeInTheDocument()
      expect(screen.getByRole('list', { name: 'Tareas' }).querySelector('img')).toBeNull()
      expect(alert).not.toHaveBeenCalled()
    })

    it('el id temporal de la tarea optimista nunca sale en una petición', async () => {
      const { backend, user } = await setup()

      await fill(user, 'Mi título')
      await waitFor(() => expect(backend.of('listTasks')).toHaveLength(2))

      expect(JSON.stringify(backend.requests)).not.toMatch(/temp-/)
    })
  })
  describe('con varias páginas cargadas', () => {
    it('AC-26: la tarea, optimista y confirmada, entra al principio de lo cargado sin pedir páginas nuevas por ello', async () => {
      const { backend, user } = await setupPaged()
      const gate = holdCreate(backend)
      const listRequests = backend.of('listTasks').length

      await fill(user, 'Recién creada')

      expect(positionOf('Recién creada')).toBe(0)
      expect(itemsText()).toHaveLength(41)
      gate.resolve()
      await waitFor(() => expect(itemsText()[0]).not.toHaveAttribute('aria-busy', 'true'))
      expect(positionOf('Recién creada')).toBe(0)
      expect(positionOf('Tarea t01')).toBe(1)
      // Solo la reconciliación de AC-12 vuelve a pedir las páginas ya cargadas (2), nunca una tercera.
      await waitFor(() => expect(backend.of('listTasks')).toHaveLength(listRequests + 2))
      expect(backend.of('listTasks').slice(listRequests).map((request) => request.search.includes('cursor='))).toEqual([false, true])
    })

    it('AC-27: si una página trae de nuevo la tarea recién creada (mismo id), se muestra una sola vez', async () => {
      const backend = createTasksBackend(makeTasks(45))
      server.use(contractResponse('getMe'), ...backend.handlers)
      const io = installIntersectionObserver()
      const duplicate = makeTask({ id: 'srv-1', title: 'Recién creada', createdAt: '2026-12-16T11:00:00Z' })
      // Tras crearla, la reconciliación trae `srv-1` arriba y, por el desplazamiento, otra vez al principio de la segunda página.
      backend.intercept('listTasks', ({ request, count }) =>
        request.search.includes('cursor=')
          ? Response.json({ items: [duplicate, ...makeTasks(2, 'u')] })
          : Response.json({ items: count > 2 ? [duplicate, ...makeTasks(19)] : makeTasks(20), nextCursor: 'x1' }),
      )
      renderApp({ path: '/' })
      await screen.findByRole('list', { name: 'Tareas' })
      io.trigger(true)
      await screen.findByText('Tarea u02')
      const user = userEvent.setup()

      await fill(user, 'Recién creada')

      await waitFor(() => expect(backend.of('createTask')).toHaveLength(1))
      await waitFor(() => expect(backend.of('listTasks').length).toBeGreaterThanOrEqual(4))
      expect(screen.getAllByText('Recién creada')).toHaveLength(1)
    })
  })

})
