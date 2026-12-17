import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { contractResponse } from '../../test/msw/contract-handlers'
import { server } from '../../test/msw/server'
import { renderApp } from '../../test/render-app'
import { createTasksBackend, deferred, errorResponse, makeTask } from '../../test/tasks-backend'
import { clearSession, getAccessToken, setAccessToken } from '../auth/session'

vi.mock('../auth/navigation', () => ({ redirectTo: vi.fn() }))

const JWT = 'aaa.bbb.ccc'
const UNAVAILABLE = 'El servicio de tareas no está disponible. Inténtalo de nuevo en unos minutos.'
const READ_FAILED = 'No se pudieron cargar tus tareas.'

function setup(items = [makeTask({ id: 'a', title: 'Primera' }), makeTask({ id: 'b', title: 'Segunda' })]) {
  const backend = createTasksBackend(items)
  server.use(contractResponse('getMe'), ...backend.handlers)
  return backend
}

describe('listado de tareas (tasks-list.md)', () => {
  beforeEach(() => {
    clearSession()
    setAccessToken(JWT, 900)
  })

  describe('carga y petición', () => {
    it('AC-01: una sola petición GET /tasks?limit=20 con Bearer, sin otros parámetros y sin credentials: include', async () => {
      const backend = setup()
      renderApp({ path: '/' })

      await screen.findByRole('list', { name: 'Tareas' })

      expect(backend.of('listTasks')).toHaveLength(1)
      const [request] = backend.of('listTasks')
      expect(request).toMatchObject({ method: 'GET', authorization: `Bearer ${JWT}`, search: '?limit=20' })
      expect(request!.credentials).not.toBe('include')
      expect(request!.body).toBeUndefined()
    })

    it('AC-02: mientras carga muestra el Spinner "Cargando tareas" y ni el vacío, ni la lista, ni el error', async () => {
      const backend = setup()
      const gate = deferred()
      backend.intercept('listTasks', async () => {
        await gate.promise
        return undefined
      })
      renderApp({ path: '/' })

      expect(await screen.findByRole('status', { name: 'Cargando tareas' })).toBeInTheDocument()
      expect(screen.queryByText('Aún no tienes tareas. Crea la primera.')).not.toBeInTheDocument()
      expect(screen.queryByRole('list', { name: 'Tareas' })).not.toBeInTheDocument()
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()

      gate.resolve()
      await screen.findByRole('list', { name: 'Tareas' })
      expect(screen.queryByRole('status', { name: 'Cargando tareas' })).not.toBeInTheDocument()
    })
  })

  describe('estado vacío y lista', () => {
    it('AC-03: con items vacíos muestra el mensaje (sin role="alert") y deja disponible el formulario', async () => {
      setup([])
      renderApp({ path: '/' })

      expect(await screen.findByText('Aún no tienes tareas. Crea la primera.')).toBeInTheDocument()
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
      expect(screen.queryByRole('list', { name: 'Tareas' })).not.toBeInTheDocument()
      expect(screen.getByRole('textbox', { name: 'Título' })).toBeInTheDocument()
    })

    it('AC-04: un <li> por tarea dentro de un <ul> "Tareas", en el orden de la API', async () => {
      setup([makeTask({ id: 'z', title: 'Zeta' }), makeTask({ id: 'a', title: 'Alfa' }), makeTask({ id: 'm', title: 'Medio' })])
      renderApp({ path: '/' })

      const list = await screen.findByRole('list', { name: 'Tareas' })

      expect(list.tagName).toBe('UL')
      const items = within(list).getAllByRole('listitem')
      expect(items.map((item) => /Zeta|Alfa|Medio/.exec(item.textContent ?? '')?.[0])).toEqual(['Zeta', 'Alfa', 'Medio'])
    })
  })

  describe('errores y reintento', () => {
    it('AC-11: un error 500 muestra el mensaje genérico con role="alert" y "Reintentar", sin el message del servidor', async () => {
      const backend = setup()
      backend.intercept('listTasks', () => errorResponse('listTasks', 500, { message: 'stack trace secreto del servidor' }))
      renderApp({ path: '/' })

      const alert = await screen.findByRole('alert')

      expect(alert).toHaveTextContent(READ_FAILED)
      expect(screen.queryByText(/stack trace/)).not.toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Reintentar' })).toBeInTheDocument()
      expect(screen.queryByRole('list', { name: 'Tareas' })).not.toBeInTheDocument()
    })

    it('AC-11: un fallo de red muestra el mensaje genérico', async () => {
      const backend = setup()
      backend.intercept('listTasks', () => Response.error())
      renderApp({ path: '/' })

      expect(await screen.findByRole('alert')).toHaveTextContent(READ_FAILED)
    })

    it.each([
      [502, 'upstream_unavailable'],
      [504, 'upstream_timeout'],
    ])('AC-12: %i %s muestra "El servicio de tareas no está disponible…"', async (status) => {
      const backend = setup()
      backend.intercept('listTasks', () => errorResponse('listTasks', status))
      renderApp({ path: '/' })

      expect(await screen.findByRole('alert')).toHaveTextContent(UNAVAILABLE)
    })

    it('AC-13: un 400 no declarado en el contrato se trata como error genérico sin romper la pantalla', async () => {
      const backend = setup()
      backend.intercept('listTasks', () => Response.json({ code: 'invalid_request', message: 'query desconocida' }, { status: 400 }))
      renderApp({ path: '/' })

      expect(await screen.findByRole('alert')).toHaveTextContent(READ_FAILED)
      expect(screen.getByRole('banner')).toBeInTheDocument()
    })

    it.each([[{}], [{ items: 'no soy un arreglo' }], [{ items: null }], [{ items: [null] }], [{ items: [{ title: 'sin id' }] }]])(
      'AC-14: un 200 sin items como arreglo (%j) es un error genérico y no pinta tareas',
      async (body) => {
        const backend = setup()
        backend.intercept('listTasks', () => Response.json(body))
        renderApp({ path: '/' })

        expect(await screen.findByRole('alert')).toHaveTextContent(READ_FAILED)
        expect(screen.queryByRole('list', { name: 'Tareas' })).not.toBeInTheDocument()
      },
    )

    it('si un refresco posterior falla con la lista ya cargada, se siguen mostrando las tareas', async () => {
      const backend = setup()
      const { queryClient } = renderApp({ path: '/' })
      await screen.findByRole('list', { name: 'Tareas' })
      backend.intercept('listTasks', () => errorResponse('listTasks', 502))

      await queryClient.invalidateQueries({ queryKey: ['tasks'] })

      await waitFor(() => expect(backend.of('listTasks')).toHaveLength(2))
      expect(screen.getByRole('list', { name: 'Tareas' })).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Reintentar' })).not.toBeInTheDocument()
    })

    it('AC-15: "Reintentar" vuelve a pedir GET /tasks y muestra el estado de carga', async () => {
      const user = userEvent.setup()
      const backend = setup()
      backend.intercept('listTasks', ({ count }) => (count === 1 ? errorResponse('listTasks', 500) : undefined))
      renderApp({ path: '/' })
      await screen.findByRole('alert')
      const gate = deferred()
      backend.intercept('listTasks', async () => {
        await gate.promise
        return undefined
      })

      await user.click(screen.getByRole('button', { name: 'Reintentar' }))

      expect(await screen.findByRole('status', { name: 'Cargando tareas' })).toBeInTheDocument()
      gate.resolve()
      expect(await screen.findByRole('list', { name: 'Tareas' })).toBeInTheDocument()
      expect(backend.of('listTasks')).toHaveLength(2)
    })

    it('AC-16: no reintenta de forma automática tras un error', async () => {
      const backend = setup()
      backend.intercept('listTasks', () => errorResponse('listTasks', 502))
      renderApp({ path: '/' })
      await screen.findByRole('alert')

      await new Promise((resolve) => setTimeout(resolve, 300))

      expect(backend.of('listTasks')).toHaveLength(1)
    })

    it('AC-17: con el error de la lista el formulario y el header siguen operativos', async () => {
      const backend = setup()
      backend.intercept('listTasks', () => errorResponse('listTasks', 500))
      renderApp({ path: '/' })
      await screen.findByRole('alert')

      expect(screen.getByRole('textbox', { name: 'Título' })).toBeEnabled()
      expect(screen.getByRole('button', { name: 'Agregar tarea' })).toBeEnabled()
      expect(screen.getByRole('button', { name: 'Cerrar sesión' })).toBeEnabled()
    })
  })

  describe('sesión', () => {
    it('AC-18: un 401 delega en la política ante 401 (descarta el JWT) sin mostrar el error de la lista', async () => {
      const backend = setup()
      backend.intercept('listTasks', () => errorResponse('listTasks', 401))
      renderApp({ path: '/' })

      await waitFor(() => expect(getAccessToken()).toBeNull())

      expect(screen.queryByText(READ_FAILED)).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Reintentar' })).not.toBeInTheDocument()
    })

    it('AC-19: sin JWT en memoria no llama a listTasks ni renderiza tareas', async () => {
      clearSession()
      const backend = setup()
      renderApp({ path: '/' })

      await new Promise((resolve) => setTimeout(resolve, 200))

      expect(backend.of('listTasks')).toHaveLength(0)
      expect(screen.queryByRole('list', { name: 'Tareas' })).not.toBeInTheDocument()
    })

    it('AC-20: al cerrar sesión no queda ninguna tarea en la caché ni en pantalla, y una respuesta tardía no vuelve', async () => {
      const user = userEvent.setup()
      const backend = setup()
      const gate = deferred()
      backend.intercept('listTasks', async () => {
        await gate.promise
        return undefined
      })
      const { queryClient } = renderApp({ path: '/' })
      await screen.findByRole('status', { name: 'Cargando tareas' })

      await user.click(screen.getByRole('button', { name: 'Cerrar sesión' }))
      await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Cerrar sesión' }))
      gate.resolve()
      await new Promise((resolve) => setTimeout(resolve, 200))

      expect(queryClient.getQueryData(['tasks'])).toBeUndefined()
      expect(screen.queryByText('Primera')).not.toBeInTheDocument()
      expect(screen.queryByRole('list', { name: 'Tareas' })).not.toBeInTheDocument()
    })

    it('AC-20: cerrar sesión con la lista cargada vacía la caché', async () => {
      const user = userEvent.setup()
      setup()
      const { queryClient } = renderApp({ path: '/' })
      await screen.findByRole('list', { name: 'Tareas' })
      expect(queryClient.getQueryData(['tasks'])).toBeDefined()

      await user.click(screen.getByRole('button', { name: 'Cerrar sesión' }))
      await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Cerrar sesión' }))

      expect(queryClient.getQueryData(['tasks'])).toBeUndefined()
      expect(screen.queryByText('Primera')).not.toBeInTheDocument()
    })
  })

  describe('accesibilidad', () => {
    it('AC-22: la carga se anuncia con role="status", el error con role="alert" y el vacío no es una alerta', async () => {
      const backend = setup([])
      const gate = deferred()
      backend.intercept('listTasks', async () => {
        await gate.promise
        return undefined
      })
      renderApp({ path: '/' })
      expect(await screen.findByRole('status', { name: 'Cargando tareas' })).toBeInTheDocument()
      gate.resolve()

      const empty = await screen.findByText('Aún no tienes tareas. Crea la primera.')

      expect(empty.closest('[role="alert"]')).toBeNull()
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    })
  })
})
