import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { contractResponse } from '../../test/msw/contract-handlers'
import { server } from '../../test/msw/server'
import { renderApp } from '../../test/render-app'
import { createTasksBackend, deferred } from '../../test/tasks-backend'
import { clearSession, setAccessToken } from '../auth/session'

vi.mock('../auth/navigation', () => ({ redirectTo: vi.fn() }))

const TITLE_ERROR = 'El título es obligatorio y admite hasta 200 caracteres'
const DESCRIPTION_ERROR = 'La descripción admite hasta 2000 caracteres'

const titleField = () => screen.getByRole('textbox', { name: 'Título' })
const descriptionField = () => screen.getByRole('textbox', { name: 'Descripción (opcional)' })

async function setup() {
  const backend = createTasksBackend([])
  server.use(contractResponse('getMe'), ...backend.handlers)
  renderApp({ path: '/' })
  await screen.findByText('Aún no tienes tareas. Crea la primera.')
  return backend
}

describe('formulario de alta (task-create.md)', () => {
  beforeEach(() => {
    clearSession()
    setAccessToken('aaa.bbb.ccc', 900)
  })

  it('AC-01: muestra "Título", "Descripción (opcional)" y "Agregar tarea" sin esperar a que cargue la lista', async () => {
    const backend = createTasksBackend([])
    const gate = deferred()
    backend.intercept('listTasks', async () => {
      await gate.promise
      return undefined
    })
    server.use(contractResponse('getMe'), ...backend.handlers)
    renderApp({ path: '/' })

    expect(await screen.findByRole('textbox', { name: 'Título' })).toBeInTheDocument()
    expect(descriptionField().tagName).toBe('TEXTAREA')
    expect(screen.getByRole('button', { name: 'Agregar tarea' })).toBeEnabled()
    expect(screen.getByRole('status', { name: 'Cargando tareas' })).toBeInTheDocument()
    gate.resolve()
  })

  it('AC-02: Enter en "Título" envía el formulario (envío nativo)', async () => {
    const user = userEvent.setup()
    const backend = await setup()

    await user.type(titleField(), 'Comprar leche{Enter}')

    expect(await screen.findByText('Comprar leche')).toBeInTheDocument()
    expect(backend.of('createTask')).toHaveLength(1)
  })

  it('AC-02: activar el botón con el teclado envía el formulario', async () => {
    const user = userEvent.setup()
    const backend = await setup()

    await user.type(titleField(), 'Pagar la luz')
    await user.tab() // descripción
    await user.tab() // botón
    expect(screen.getByRole('button', { name: 'Agregar tarea' })).toHaveFocus()
    await user.keyboard(' ')

    await screen.findByText('Pagar la luz')
    expect(backend.of('createTask')).toHaveLength(1)
  })

  it('AC-03: un título vacío o de solo espacios no llama a createTask, muestra el error y enfoca "Título"', async () => {
    const user = userEvent.setup()
    const backend = await setup()

    await user.type(titleField(), '   ')
    await user.click(screen.getByRole('button', { name: 'Agregar tarea' }))

    expect(await screen.findByText(TITLE_ERROR)).toBeInTheDocument()
    expect(titleField()).toHaveFocus()
    expect(backend.of('createTask')).toHaveLength(0)
  })

  it('AC-04: un título de más de 200 caracteres no llama a createTask y muestra el error del campo', async () => {
    const user = userEvent.setup()
    const backend = await setup()

    await user.click(titleField())
    await user.paste('a'.repeat(201))
    await user.click(screen.getByRole('button', { name: 'Agregar tarea' }))

    expect(await screen.findByText(TITLE_ERROR)).toBeInTheDocument()
    expect(backend.of('createTask')).toHaveLength(0)
  })

  it('AC-05: una descripción de más de 2000 caracteres no llama a createTask y muestra el error de "Descripción"', async () => {
    const user = userEvent.setup()
    const backend = await setup()

    await user.type(titleField(), 'Título válido')
    await user.click(descriptionField())
    await user.paste('a'.repeat(2001))
    await user.click(screen.getByRole('button', { name: 'Agregar tarea' }))

    expect(await screen.findByText(DESCRIPTION_ERROR)).toBeInTheDocument()
    expect(descriptionField()).toHaveFocus()
    expect(screen.queryByText(TITLE_ERROR)).not.toBeInTheDocument()
    expect(backend.of('createTask')).toHaveLength(0)
  })

  it('AC-06: 200 emojis son un título válido y se envía el título recortado', async () => {
    const user = userEvent.setup()
    const backend = await setup()
    const title = '😀'.repeat(200)

    await user.click(titleField())
    await user.paste(`  ${title}  `)
    await user.click(screen.getByRole('button', { name: 'Agregar tarea' }))

    await screen.findByRole('list', { name: 'Tareas' })
    expect(backend.of('createTask')[0]!.body).toEqual({ title })
  })

  it('AC-07: el error de un campo se retira cuando su valor pasa a ser válido, y solo el suyo', async () => {
    const user = userEvent.setup()
    await setup()
    await user.click(screen.getByRole('button', { name: 'Agregar tarea' }))
    expect(await screen.findByText(TITLE_ERROR)).toBeInTheDocument()

    await user.type(titleField(), 'a')

    expect(screen.queryByText(TITLE_ERROR)).not.toBeInTheDocument()
    expect(titleField()).not.toHaveAttribute('aria-invalid')
  })

  it('AC-08: el cuerpo lleva solo title y, si no está vacía tras recortar, description', async () => {
    const user = userEvent.setup()
    const backend = await setup()

    await user.type(titleField(), 'Solo título')
    await user.type(descriptionField(), '   ')
    await user.click(screen.getByRole('button', { name: 'Agregar tarea' }))
    await screen.findByText('Solo título')
    await user.type(titleField(), 'Con descripción')
    await user.type(descriptionField(), '  Entera, 2 litros  ')
    await user.click(screen.getByRole('button', { name: 'Agregar tarea' }))
    await screen.findByText('Con descripción')

    const [first, second] = backend.of('createTask')
    expect(first!.body).toEqual({ title: 'Solo título' })
    expect(second!.body).toEqual({ title: 'Con descripción', description: 'Entera, 2 litros' })
    expect(first).toMatchObject({ authorization: 'Bearer aaa.bbb.ccc', method: 'POST' })
  })

  it('AC-25: los errores se asocian a su campo (aria-invalid, aria-describedby) y todo el flujo se hace con teclado', async () => {
    const user = userEvent.setup()
    await setup()

    await user.click(titleField())
    await user.keyboard('{Enter}')

    const title = titleField()
    expect(title).toHaveAttribute('aria-invalid', 'true')
    expect(title).toHaveAccessibleDescription(TITLE_ERROR)
    expect(title).toHaveFocus()
    await user.keyboard('Corregido{Enter}')
    expect(await screen.findByText('Corregido')).toBeInTheDocument()
    expect(title).not.toHaveAttribute('aria-invalid')
  })
})
