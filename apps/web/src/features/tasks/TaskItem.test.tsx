import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { contractResponse } from '../../test/msw/contract-handlers'
import { server } from '../../test/msw/server'
import { renderApp } from '../../test/render-app'
import { createTasksBackend, deferred, makeTask } from '../../test/tasks-backend'
import { clearSession, setAccessToken } from '../auth/session'

vi.mock('../auth/navigation', () => ({ redirectTo: vi.fn() }))

const originalTz = process.env.TZ
const XSS = '<img src=x onerror=alert(1)>'
// Construido por partes: la regla `no-script-url` no distingue un dato de prueba de una URL real.
const JS_URL = ['javascript', 'alert(1)'].join(':')

async function renderTask(overrides: Parameters<typeof makeTask>[0] = {}, extra: Parameters<typeof makeTask>[0][] = []) {
  const backend = createTasksBackend([makeTask(overrides), ...extra.map((task) => makeTask(task))])
  server.use(contractResponse('getMe'), ...backend.handlers)
  renderApp({ path: '/' })
  const list = await screen.findByRole('list', { name: 'Tareas' })
  return { backend, list, item: within(list).getAllByRole('listitem')[0]! }
}

describe('elemento de tarea (tasks-list.md, task-toggle.md, task-edit-delete.md)', () => {
  beforeEach(() => {
    clearSession()
    setAccessToken('aaa.bbb.ccc', 900)
    process.env.TZ = 'UTC'
  })
  afterEach(() => {
    if (originalTz === undefined) delete process.env.TZ
    else process.env.TZ = originalTz
  })

  it('AC-05 (lista): una tarea sin descripción muestra solo el título, sin contenedor de descripción', async () => {
    const { item } = await renderTask({ title: 'Solo título' })

    expect(within(item).getByText('Solo título')).toBeInTheDocument()
    expect(item.querySelectorAll('p')).toHaveLength(2) // título y fecha
  })

  it('AC-05 (lista): con descripción la muestra como texto secundario', async () => {
    const { item } = await renderTask({ title: 'Con detalle', description: 'Entera, 2 litros' })

    expect(within(item).getByText('Entera, 2 litros')).toBeInTheDocument()
  })

  it('S-4: una descripción vacía se muestra igual que ninguna', async () => {
    const { item } = await renderTask({ title: 'Vacía', description: '' })

    expect(item.querySelectorAll('p')).toHaveLength(2)
  })

  it('AC-06 (lista): muestra la fecha de creación como dd-mmm-yy y hh:mm', async () => {
    const { item } = await renderTask({ createdAt: '2026-12-16T09:00:00Z' })

    const time = item.querySelector('time')
    expect(time).toHaveTextContent('16-dic-26 09:00')
    expect(time).toHaveAttribute('datetime', '2026-12-16T09:00:00Z')
  })

  it('AC-08 (lista): con completedAt omitido o null se muestra igual, sin "Invalid Date"', async () => {
    const { item } = await renderTask({ completed: false, completedAt: null })

    expect(within(item).getByRole('checkbox', { name: 'Comprar leche' })).toHaveAttribute('aria-checked', 'false')
    expect(item).not.toHaveTextContent(/Invalid Date/)
  })

  describe('datos de usuario como texto (RNF-05)', () => {
    it('AC-09 (lista): el HTML del título y de la descripción se muestra literal, sin crear elementos ni ejecutar nada', async () => {
      const alert = vi.spyOn(window, 'alert').mockImplementation(() => {})
      const { item, list } = await renderTask({ title: XSS, description: `desc ${XSS}` })

      expect(within(item).getByText(XSS)).toBeInTheDocument()
      expect(within(item).getByText(`desc ${XSS}`)).toBeInTheDocument()
      expect(list.querySelector('img')).toBeNull()
      expect(alert).not.toHaveBeenCalled()
    })

    it('AC-10 (lista): una URL o javascript: se muestra como texto plano, sin enlaces', async () => {
      const { item, list } = await renderTask({
        title: JS_URL,
        description: `https://example.com/ y ${JS_URL}`,
      })

      expect(within(item).getByText(JS_URL)).toBeInTheDocument()
      expect(within(item).getByText(`https://example.com/ y ${JS_URL}`)).toBeInTheDocument()
      expect(list.querySelector('a')).toBeNull()
    })

    it('AC-28 (editar) y AC-18 (alternar): el payload también es texto en los nombres accesibles de los botones y del control', async () => {
      const { item } = await renderTask({ title: XSS, completed: true })

      expect(within(item).getByRole('checkbox', { name: XSS })).toHaveAttribute('aria-checked', 'true')
      expect(within(item).getByRole('button', { name: `Editar tarea: ${XSS}` })).toBeInTheDocument()
      expect(within(item).getByRole('button', { name: `Eliminar tarea: ${XSS}` })).toBeInTheDocument()
      expect(item.querySelector('img')).toBeNull()
    })
  })

  describe('identificador visible (AC-23)', () => {
    it('AC-23: una tarea guardada muestra "ID: <id>" como texto, junto a la fecha, con título accesible', async () => {
      const { item } = await renderTask({ id: 'abc-123' })

      const id = within(item).getByText('ID: abc-123')
      expect(id).toHaveAttribute('title', 'Identificador de la tarea')
      expect(id.closest('p')).toContainElement(item.querySelector('time'))
    })

    it('AC-23: cada tarea de la lista muestra su propio id', async () => {
      const { list } = await renderTask({ id: 'primera' }, [{ id: 'segunda', title: 'Otra' }])

      const items = within(list).getAllByRole('listitem')
      expect(within(items[0]!).getByText('ID: primera')).toBeInTheDocument()
      expect(within(items[1]!).getByText('ID: segunda')).toBeInTheDocument()
    })

    it('AC-23 y AC-09: un id con HTML se muestra literal, sin crear elementos ni ejecutar nada', async () => {
      const alert = vi.spyOn(window, 'alert').mockImplementation(() => {})
      const { item, list } = await renderTask({ id: XSS })

      expect(within(item).getByText(`ID: ${XSS}`)).toBeInTheDocument()
      expect(list.querySelector('img')).toBeNull()
      expect(alert).not.toHaveBeenCalled()
    })

    it('AC-23: la tarea optimista sin id ("Guardando…") no muestra el identificador, y lo muestra al confirmarse', async () => {
      const user = userEvent.setup()
      const backend = createTasksBackend([makeTask({ id: 'old', title: 'Tarea existente' })])
      const gate = deferred()
      backend.intercept('createTask', async () => {
        await gate.promise
        return undefined
      })
      server.use(contractResponse('getMe'), ...backend.handlers)
      renderApp({ path: '/' })
      const list = await screen.findByRole('list', { name: 'Tareas' })

      await user.type(screen.getByRole('textbox', { name: 'Título' }), 'Nueva')
      await user.click(screen.getByRole('button', { name: 'Agregar tarea' }))

      const [pending, saved] = within(list).getAllByRole('listitem')
      expect(pending).toHaveTextContent('Guardando…')
      expect(pending).not.toHaveTextContent(/ID:/)
      expect(within(saved!).getByText('ID: old')).toBeInTheDocument()

      gate.resolve()
      await waitFor(() => expect(screen.queryByText('Guardando…')).not.toBeInTheDocument())
      expect(within(list).getAllByText(/^ID: /)).toHaveLength(2)
    })
  })

  describe('indicador de completada (task-toggle.md AC-06, AC-22)', () => {
    it('AC-06: pendiente es un círculo vacío, título normal y aria-checked="false", sin icono de check', async () => {
      const { item } = await renderTask({ completed: false })

      const control = within(item).getByRole('checkbox', { name: 'Comprar leche' })
      expect(control).toHaveAttribute('aria-checked', 'false')
      expect(control.querySelector('svg')).toBeNull()
      expect(within(item).getByText('Comprar leche')).not.toHaveClass('line-through')
    })

    it('AC-06: completada expresa el estado con tachado, icono de check y aria-checked, no solo con color', async () => {
      const { item } = await renderTask({ completed: true, completedAt: '2026-12-16T15:04:05Z' })

      const control = within(item).getByRole('checkbox', { name: 'Comprar leche' })
      expect(control).toHaveAttribute('aria-checked', 'true')
      expect(control.querySelector('svg')).not.toBeNull()
      expect(within(item).getByText('Comprar leche')).toHaveClass('line-through')
    })

    it('AC-22: el estado se anuncia por aria-checked del control, sin alertas', async () => {
      const { item } = await renderTask({ completed: true })

      expect(within(item).getByRole('checkbox')).toHaveAttribute('aria-checked', 'true')
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    })
  })

  describe('botones Editar y Eliminar', () => {
    it('AC-01 (editar): "Editar tarea: <título>" es un botón con icono decorativo operable con teclado', async () => {
      const user = userEvent.setup()
      const { item } = await renderTask({ title: 'Pagar la luz' })

      const edit = within(item).getByRole('button', { name: 'Editar tarea: Pagar la luz' })
      const icon = edit.querySelector('svg')
      expect(icon).toHaveAttribute('aria-hidden', 'true')
      edit.focus()
      await user.keyboard('{Enter}')
      expect(within(item).getByRole('textbox', { name: 'Título' })).toBeInTheDocument()
    })

    it('AC-16 (eliminar): "Eliminar tarea: <título>" es un botón con icono decorativo operable con teclado', async () => {
      const user = userEvent.setup()
      const { item } = await renderTask({ title: 'Pagar la luz' })

      const remove = within(item).getByRole('button', { name: 'Eliminar tarea: Pagar la luz' })
      expect(remove.querySelector('svg')).toHaveAttribute('aria-hidden', 'true')
      remove.focus()
      await user.keyboard('{Enter}')
      expect(await screen.findByRole('alertdialog')).toBeInTheDocument()
    })

    it('AC-26 (editar) y AC-02 (alternar): Editar y Eliminar no alternan la tarea', async () => {
      const user = userEvent.setup()
      const { backend, item } = await renderTask()

      await user.click(within(item).getByRole('button', { name: /Editar tarea/ }))
      await user.click(within(item).getByRole('button', { name: 'Cancelar' }))
      await user.click(within(item).getByRole('button', { name: /Eliminar tarea/ }))
      await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Cancelar' }))

      expect(backend.of('updateTask')).toHaveLength(0)
      expect(within(item).getByRole('checkbox')).toHaveAttribute('aria-checked', 'false')
    })
  })
})
