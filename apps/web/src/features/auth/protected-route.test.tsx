import { screen } from '@testing-library/react'
import { HttpResponse, http } from 'msw'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { markLoggedOut } from '../../security/browser-storage'
import { CONTRACT_BASE_URL } from '../../test/msw/contract-handlers'
import { server } from '../../test/msw/server'
import { renderApp } from '../../test/render-app'
import { clearSession } from './session'

vi.mock('./navigation', () => ({ redirectTo: vi.fn() }))

describe('rutas protegidas (login.md AC-03)', () => {
  beforeEach(() => clearSession())

  it('AC-03: sin JWT no hay contenido protegido ni llamadas a getMe ni a tareas', async () => {
    const calls: string[] = []
    server.use(
      http.get(`${CONTRACT_BASE_URL}/me`, () => {
        calls.push('/me')
        return HttpResponse.json({ name: 'Ada', email: 'ada@example.com' })
      }),
      http.get(`${CONTRACT_BASE_URL}/tasks`, () => {
        calls.push('/tasks')
        return HttpResponse.json({ items: [] })
      }),
    )
    markLoggedOut()

    renderApp({ path: '/' })

    expect(await screen.findByRole('button', { name: 'Iniciar sesión con Google' })).toBeInTheDocument()
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(calls).toEqual([])
    expect(screen.queryByRole('banner')).not.toBeInTheDocument()
    expect(screen.queryByRole('main')).not.toBeInTheDocument()
  })

  it('AC-03: durante la restauración de sesión tampoco hay contenido protegido ni llamadas', async () => {
    const calls: string[] = []
    server.use(
      http.get(`${CONTRACT_BASE_URL}/me`, () => {
        calls.push('/me')
        return HttpResponse.json({ name: 'Ada', email: 'ada@example.com' })
      }),
    )

    renderApp({ path: '/' })

    expect(await screen.findByText('Comprobando tu sesión…')).toBeInTheDocument()
    expect(screen.queryByRole('banner')).not.toBeInTheDocument()
    expect(calls).toEqual([])
  })
})
