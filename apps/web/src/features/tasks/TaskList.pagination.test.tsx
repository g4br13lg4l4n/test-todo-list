import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { HttpResponse } from 'msw'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { installIntersectionObserver } from '../../test/intersection-observer'
import { contractResponse } from '../../test/msw/contract-handlers'
import { server } from '../../test/msw/server'
import { renderApp } from '../../test/render-app'
import { createTasksBackend, deferred, errorResponse, makeTask, makeTasks, type TasksBackend } from '../../test/tasks-backend'
import { clearSession, getAccessToken, setAccessToken } from '../auth/session'

vi.mock('../auth/navigation', () => ({ redirectTo: vi.fn() }))

const READ_FAILED = 'No se pudieron cargar tus tareas.'
const UNAVAILABLE = 'El servicio de tareas no está disponible. Inténtalo de nuevo en unos minutos.'

const page = (items: ReturnType<typeof makeTasks>, nextCursor?: unknown) =>
  HttpResponse.json({ items, ...(nextCursor !== undefined ? { nextCursor } : {}) })

const rows = () => within(screen.getByRole('list', { name: 'Tareas' })).getAllByRole('listitem')
const titlesShown = () => rows().map((row) => /Tarea [a-z]\d{2}/.exec(row.textContent ?? '')?.[0])
const cursorOf = (search: string) => new URLSearchParams(search).get('cursor')

/** Monta la pantalla con `count` tareas en un servicio que pagina de verdad (20 por página). */
async function setup(count: number, waitForList = true) {
  const backend = createTasksBackend(makeTasks(count))
  server.use(contractResponse('getMe'), ...backend.handlers)
  const io = installIntersectionObserver()
  const utils = renderApp({ path: '/' })
  if (waitForList) await screen.findByRole('list', { name: 'Tareas' })
  return { backend, io, user: userEvent.setup(), ...utils }
}

/** Retiene la respuesta de las peticiones de listTasks desde la número `from` hasta soltarla. */
function hold(backend: TasksBackend, from: number) {
  const gate = deferred()
  backend.intercept('listTasks', async ({ count }) => {
    if (count >= from) await gate.promise
    return undefined
  })
  return gate
}

describe('paginación del listado (tasks-list.md, AC-24 a AC-39)', () => {
  beforeEach(() => {
    clearSession()
    setAccessToken('aaa.bbb.ccc', 900)
  })
  afterEach(() => vi.unstubAllGlobals())

  describe('petición y scroll', () => {
    it('AC-24: pide la primera página con limit=20, y al ver el centinela la segunda con el nextCursor recibido, y concatena en orden', async () => {
      const { backend, io } = await setup(0, false)
      backend.intercept('listTasks', ({ count }) =>
        count === 1 ? page(makeTasks(20), 'c-uno_1') : count === 2 ? page(makeTasks(5, 'u')) : undefined,
      )
      await screen.findByRole('list', { name: 'Tareas' })
      expect(backend.of('listTasks').map((request) => request.search)).toEqual(['?limit=20'])
      expect(rows()).toHaveLength(20)

      io.trigger(true)

      expect(await screen.findByText('Tarea u05')).toBeInTheDocument()
      expect(backend.of('listTasks').map((request) => request.search)).toEqual(['?limit=20', '?limit=20&cursor=c-uno_1'])
      expect(rows()).toHaveLength(25)
      expect([titlesShown()[0], titlesShown()[19], titlesShown()[20], titlesShown()[24]]).toEqual(['Tarea t01', 'Tarea t20', 'Tarea u01', 'Tarea u05'])
    })

    it('AC-24: con un servicio que pagina de verdad concatena las tres páginas en orden y sin repetir', async () => {
      const { io, backend } = await setup(45)

      io.trigger(true)
      await screen.findByText('Tarea t40')
      io.trigger(true)
      await screen.findByText('Tarea t45')

      expect(titlesShown()).toEqual(makeTasks(45).map((task) => task.title))
      expect(backend.of('listTasks')).toHaveLength(3)
    })

    it('AC-25: el cursor se reenvía idéntico (sin decodificar ni recortar) y no queda en la URL ni en el almacenamiento', async () => {
      const cursor = 'Ab-_09zZ'.repeat(8)
      const { backend, io } = await setup(0, false)
      backend.intercept('listTasks', ({ count }) => (count === 1 ? page(makeTasks(20), cursor) : page(makeTasks(1, 'u'))))
      await screen.findByRole('list', { name: 'Tareas' })

      io.trigger(true)
      await screen.findByText('Tarea u01')

      expect(cursorOf(backend.of('listTasks')[1]!.search)).toBe(cursor)
      expect(window.location.href).not.toContain(cursor)
      expect(JSON.stringify({ ...window.localStorage, ...window.sessionStorage })).not.toContain(cursor)
    })

    it('AC-26: mientras la página siguiente está en vuelo, un centinela visible otra vez no pide otra', async () => {
      const { backend, io } = await setup(45)
      const gate = hold(backend, 2)

      io.trigger(true)
      await waitFor(() => expect(backend.of('listTasks')).toHaveLength(2))
      io.trigger(true)
      io.trigger(true)
      await new Promise((resolve) => setTimeout(resolve, 50))

      expect(backend.of('listTasks')).toHaveLength(2)
      expect(io.active()).toHaveLength(0)
      gate.resolve()
      await screen.findByText('Tarea t40')
      expect(backend.of('listTasks')).toHaveLength(2)
    })

    it('AC-26: mientras una reconciliación está en vuelo tampoco se pide otra página', async () => {
      const { backend, io, queryClient } = await setup(45)
      io.trigger(true)
      await screen.findByText('Tarea t40')
      const before = backend.of('listTasks').length
      const gate = hold(backend, before + 1)

      void queryClient.invalidateQueries({ queryKey: ['tasks'] })
      await waitFor(() => expect(backend.of('listTasks')).toHaveLength(before + 1))
      io.trigger(true)
      await new Promise((resolve) => setTimeout(resolve, 50))

      expect(backend.of('listTasks')).toHaveLength(before + 1)
      gate.resolve()
      await waitFor(() => expect(backend.of('listTasks')).toHaveLength(before + 2))
    })

    it('AC-26: durante la primera carga no hay centinela observado', async () => {
      const backend = createTasksBackend(makeTasks(45))
      server.use(contractResponse('getMe'), ...backend.handlers)
      const gate = hold(backend, 1)
      const io = installIntersectionObserver()
      renderApp({ path: '/' })

      await screen.findByRole('status', { name: 'Cargando tareas' })
      expect(io.active()).toHaveLength(0)
      gate.resolve()
      await screen.findByRole('list', { name: 'Tareas' })
      expect(io.active()).toHaveLength(1)
    })

    it('AC-27: mientras carga la página siguiente las tareas siguen visibles y se ve "Cargando más tareas"', async () => {
      const { backend, io } = await setup(45)
      const gate = hold(backend, 2)

      io.trigger(true)

      expect(await screen.findByRole('status', { name: 'Cargando más tareas' })).toBeInTheDocument()
      expect(rows()).toHaveLength(20)
      gate.resolve()
      await screen.findByText('Tarea t40')
      expect(screen.queryByRole('status', { name: 'Cargando más tareas' })).not.toBeInTheDocument()
    })
  })

  describe('fin de la lista', () => {
    it('AC-28: una última página sin nextCursor no pide más, aunque el centinela siga a la vista', async () => {
      const { backend, io } = await setup(25)
      io.trigger(true)
      await screen.findByText('Tarea t25')

      io.trigger(true)
      await new Promise((resolve) => setTimeout(resolve, 50))

      expect(backend.of('listTasks')).toHaveLength(2)
      expect(io.active()).toHaveLength(0)
    })

    it('AC-28: una página corta que sí trae nextCursor no es el fin', async () => {
      const { backend, io } = await setup(0, false)
      backend.intercept('listTasks', ({ count }) =>
        count === 1 ? page(makeTasks(3), 'sigue') : count === 2 ? page(makeTasks(1, 'u')) : undefined,
      )
      await screen.findByRole('list', { name: 'Tareas' })

      io.trigger(true)

      expect(await screen.findByText('Tarea u01')).toBeInTheDocument()
      expect(backend.of('listTasks')).toHaveLength(2)
    })

    it('AC-28: una página llena sin nextCursor es el fin', async () => {
      const { backend, io } = await setup(0, false)
      backend.intercept('listTasks', () => page(makeTasks(20)))
      await screen.findByRole('list', { name: 'Tareas' })

      io.trigger(true)
      await new Promise((resolve) => setTimeout(resolve, 50))

      expect(backend.of('listTasks')).toHaveLength(1)
      expect(io.active()).toHaveLength(0)
    })

    it('AC-29: con dos o más páginas y sin nextCursor muestra "No hay más tareas"; con una sola página no', async () => {
      const single = await setup(5)
      expect(screen.queryByText('No hay más tareas')).not.toBeInTheDocument()
      single.unmount()

      const { io } = await setup(25)
      expect(screen.queryByText('No hay más tareas')).not.toBeInTheDocument()
      io.trigger(true)

      const text = await screen.findByText('No hay más tareas')
      expect(text.closest('[role="alert"]')).toBeNull()
    })

    it('AC-35: con la primera página vacía y sin nextCursor se ve el vacío, sin centinela ni más peticiones', async () => {
      const { backend, io } = await setup(0, false)

      await screen.findByText('Aún no tienes tareas. Crea la primera.')

      expect(io.active()).toHaveLength(0)
      io.trigger(true)
      expect(backend.of('listTasks')).toHaveLength(1)
      expect(screen.queryByText('No hay más tareas')).not.toBeInTheDocument()
    })
  })

  describe('errores de la página siguiente', () => {
    it.each([
      ['500', () => errorResponse('listTasks', 500, { message: 'TEXTO INTERNO' }), READ_FAILED],
      ['502', () => errorResponse('listTasks', 502), UNAVAILABLE],
      ['504', () => errorResponse('listTasks', 504), UNAVAILABLE],
      ['422', () => errorResponse('listTasks', 422, { message: 'TEXTO INTERNO' }), READ_FAILED],
      ['red', () => Response.error(), READ_FAILED],
    ])('AC-30: un %s conserva lo cargado y muestra el error con "Reintentar", sin reintentar solo', async (_name, failure, message) => {
      const { backend, io } = await setup(45)
      backend.intercept('listTasks', ({ count }) => (count === 2 ? failure() : undefined))

      io.trigger(true)

      const alert = await screen.findByRole('alert')
      expect(alert).toHaveTextContent(message)
      expect(screen.queryByText('TEXTO INTERNO')).not.toBeInTheDocument()
      expect(within(alert).getByRole('button', { name: 'Reintentar' })).toBeInTheDocument()
      expect(rows()).toHaveLength(20)
      expect(screen.getByRole('list', { name: 'Tareas' })).toBeInTheDocument()
      // Ni el centinela ni un temporizador piden otra vez la página por su cuenta.
      expect(io.active()).toHaveLength(0)
      io.trigger(true)
      await new Promise((resolve) => setTimeout(resolve, 300))
      expect(backend.of('listTasks')).toHaveLength(2)
    })

    it('AC-31: "Reintentar" pide la misma página con el mismo cursor, quita el error mientras carga y continúa', async () => {
      const { backend, io, user } = await setup(45)
      backend.intercept('listTasks', ({ count }) => (count === 2 ? errorResponse('listTasks', 500) : undefined))
      io.trigger(true)
      await screen.findByRole('alert')
      const gate = hold(backend, 3)

      await user.click(screen.getByRole('button', { name: 'Reintentar' }))

      expect(await screen.findByRole('status', { name: 'Cargando más tareas' })).toBeInTheDocument()
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
      gate.resolve()
      await screen.findByText('Tarea t40')
      const [, failed, retried] = backend.of('listTasks')
      expect(cursorOf(retried!.search)).toBe(cursorOf(failed!.search))
      expect(rows()).toHaveLength(40)
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
      // Y sigue paginando con normalidad.
      io.trigger(true)
      expect(await screen.findByText('Tarea t45')).toBeInTheDocument()
    })

    it('AC-31: si el reintento vuelve a fallar, el error sigue ahí y lo cargado se conserva', async () => {
      const { backend, io, user } = await setup(45)
      backend.intercept('listTasks', ({ count }) => (count >= 2 ? errorResponse('listTasks', 502) : undefined))
      io.trigger(true)
      await screen.findByRole('alert')

      await user.click(screen.getByRole('button', { name: 'Reintentar' }))

      await waitFor(() => expect(backend.of('listTasks')).toHaveLength(3))
      expect(await screen.findByRole('alert')).toHaveTextContent(UNAVAILABLE)
      expect(rows()).toHaveLength(20)
    })

    it('AC-32: un 401 en la página siguiente delega en la política (descarta el JWT) sin mostrar el error de página', async () => {
      const { backend, io } = await setup(45)
      backend.intercept('listTasks', ({ count }) => (count === 2 ? errorResponse('listTasks', 401) : undefined))

      io.trigger(true)

      await waitFor(() => expect(getAccessToken()).toBeNull())
      expect(screen.queryByText(READ_FAILED)).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Reintentar' })).not.toBeInTheDocument()
    })
  })

  describe('datos recibidos', () => {
    it('AC-33: una tarea que aparece en dos páginas se muestra una sola vez, en su primera posición', async () => {
      const a = makeTask({ id: 'a', title: 'Tarea a01' })
      const b = makeTask({ id: 'b', title: 'Tarea b02' })
      const c = makeTask({ id: 'c', title: 'Tarea c03' })
      const { backend, io } = await setup(0, false)
      backend.intercept('listTasks', ({ count }) => (count === 1 ? page([a, b] as never, 'x') : page([b, c] as never)))
      await screen.findByRole('list', { name: 'Tareas' })

      io.trigger(true)
      await screen.findByText('Tarea c03')

      expect(titlesShown()).toEqual(['Tarea a01', 'Tarea b02', 'Tarea c03'])
    })

    it.each([[null], [''], [123], [{}]])('AC-34: un nextCursor %j es una respuesta malformada: error genérico y sin tareas parciales', async (nextCursor) => {
      const { backend } = await setup(0, false)
      backend.intercept('listTasks', () => page(makeTasks(3), nextCursor))

      expect(await screen.findByRole('alert')).toHaveTextContent(READ_FAILED)
      expect(screen.queryByRole('list', { name: 'Tareas' })).not.toBeInTheDocument()
    })

    it('AC-34: un nextCursor malformado en la página siguiente es un error de página y conserva lo cargado', async () => {
      const { backend, io } = await setup(45)
      backend.intercept('listTasks', ({ count }) => (count === 2 ? page(makeTasks(3, 'u'), '') : undefined))

      io.trigger(true)

      expect(await screen.findByRole('alert')).toHaveTextContent(READ_FAILED)
      expect(screen.queryByText('Tarea u01')).not.toBeInTheDocument()
      expect(rows()).toHaveLength(20)
    })
  })

  describe('accesibilidad y ciclo de vida', () => {
    it('AC-36: el centinela es aria-hidden, está fuera del <ul> y se desconecta al terminar', async () => {
      const { io } = await setup(25)
      const [observer] = io.active()
      const [sentinel] = [...observer!.observed]

      expect(sentinel).toHaveAttribute('aria-hidden', 'true')
      expect(screen.getByRole('list', { name: 'Tareas' }).contains(sentinel!)).toBe(false)
      expect(screen.getByRole('list', { name: 'Tareas' }).parentElement!.contains(sentinel!)).toBe(true)

      io.trigger(true)
      await screen.findByText('Tarea t25')

      expect(io.active()).toHaveLength(0)
      expect(io.all().every((candidate) => candidate.disconnected)).toBe(true)
    })

    it('AC-36: al desmontar la pantalla se desconecta el observador', async () => {
      const { io, unmount } = await setup(45)
      expect(io.active()).toHaveLength(1)

      unmount()

      expect(io.active()).toHaveLength(0)
    })

    it('AC-36: tras cargar una página con el centinela aún a la vista se observa de nuevo (el navegador vuelve a avisar)', async () => {
      const { io } = await setup(65)
      const before = io.all().length

      io.trigger(true)
      await screen.findByText('Tarea t40')

      expect(io.all().length).toBeGreaterThan(before)
      expect(io.active()).toHaveLength(1)
    })

    it('AC-37: la región aria-live existe antes del cambio y recibe "Cargando más tareas" y "No hay más tareas"', async () => {
      const { backend, io } = await setup(25)
      const region = document.querySelector('[aria-live="polite"]')
      expect(region).not.toBeNull()
      expect(region).not.toContainElement(screen.getByRole('list', { name: 'Tareas' }))
      const gate = hold(backend, 2)

      io.trigger(true)
      await waitFor(() => expect(within(region as HTMLElement).getByRole('status', { name: 'Cargando más tareas' })).toBeInTheDocument())
      gate.resolve()

      await waitFor(() => expect(region).toHaveTextContent('No hay más tareas'))
      expect(document.querySelector('[aria-live="polite"]')).toBe(region)
    })

    it('AC-37: el error de página se anuncia con role="alert"', async () => {
      const { backend, io } = await setup(45)
      backend.intercept('listTasks', ({ count }) => (count === 2 ? errorResponse('listTasks', 500) : undefined))

      io.trigger(true)

      expect(await screen.findByRole('alert')).toHaveTextContent(READ_FAILED)
    })
  })

  describe('sesión', () => {
    it('AC-38: al cerrar sesión se vacían todas las páginas y una página que llega tarde no vuelve', async () => {
      const { backend, io, user, queryClient } = await setup(45)
      io.trigger(true)
      await screen.findByText('Tarea t40')
      const gate = hold(backend, 3)
      io.trigger(true)
      await waitFor(() => expect(backend.of('listTasks')).toHaveLength(3))

      await user.click(screen.getByRole('button', { name: 'Cerrar sesión' }))
      await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Cerrar sesión' }))
      gate.resolve()
      await new Promise((resolve) => setTimeout(resolve, 200))

      expect(queryClient.getQueryData(['tasks'])).toBeUndefined()
      expect(screen.queryByText('Tarea t01')).not.toBeInTheDocument()
      expect(screen.queryByText('Tarea t45')).not.toBeInTheDocument()
    })
  })

  describe('reconciliación con varias páginas', () => {
    it('AC-39: tras escribir se vuelven a pedir las páginas cargadas, en orden y con el cursor de la anterior, y siguen siendo dos', async () => {
      const { backend, io, user, queryClient } = await setup(45)
      io.trigger(true)
      await screen.findByText('Tarea t40')
      expect(backend.of('listTasks')).toHaveLength(2)

      await user.type(screen.getByRole('textbox', { name: 'Título' }), 'Nueva')
      await user.click(screen.getByRole('button', { name: 'Agregar tarea' }))

      await waitFor(() => expect(backend.of('listTasks')).toHaveLength(4))
      const [, , first, second] = backend.of('listTasks')
      expect(first!.search).toBe('?limit=20')
      expect(cursorOf(second!.search)).not.toBeNull()
      await waitFor(() => expect(queryClient.isFetching({ queryKey: ['tasks'] })).toBe(0))
      const cached = queryClient.getQueryData<{ pages: unknown[] }>(['tasks'])
      expect(cached?.pages).toHaveLength(2)
      expect(rows()[0]).toHaveTextContent('Nueva')
      // Sin duplicados al seguir paginando después de la reconciliación.
      io.trigger(true)
      await screen.findByText('Tarea t45')
      const shown = titlesShown().filter((title) => title !== undefined)
      expect(new Set(shown).size).toBe(shown.length)
      expect(rows()).toHaveLength(46)
    })
  })
})
