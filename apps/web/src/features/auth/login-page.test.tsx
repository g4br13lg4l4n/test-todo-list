import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { markLoggedOut, readPkce } from '../../security/browser-storage'
import { contractHandlers } from '../../test/msw/contract-handlers'
import { server } from '../../test/msw/server'
import { renderApp } from '../../test/render-app'
import { deriveCodeChallenge } from './pkce'
import { redirectTo } from './navigation'
import { clearSession, setAccessToken } from './session'

vi.mock('./navigation', () => ({ redirectTo: vi.fn() }))

describe('pantalla de login (login.md AC-04, AC-05, AC-07, AC-08, AC-28)', () => {
  beforeEach(() => {
    clearSession()
    vi.mocked(redirectTo).mockReset()
    markLoggedOut()
  })

  it('AC-04: un usuario con JWT en memoria que abre /login es redirigido a /', async () => {
    server.use(...contractHandlers())
    setAccessToken('aaa.bbb.ccc', 900)

    const { history } = renderApp({ path: '/login' })

    await waitFor(() => expect(history.location.pathname).toBe('/'))
    expect(screen.queryByRole('button', { name: 'Iniciar sesión con Google' })).not.toBeInTheDocument()
  })

  it('AC-05: sin sesión muestra únicamente el título y el botón (sin header ni lista de tareas)', async () => {
    renderApp({ path: '/login' })

    expect(await screen.findByRole('heading', { level: 1, name: 'TO-DO List' })).toBeInTheDocument()
    expect(screen.getAllByRole('button')).toHaveLength(1)
    expect(screen.getByRole('button', { name: 'Iniciar sesión con Google' })).toBeInTheDocument()
    expect(screen.queryByRole('banner')).not.toBeInTheDocument()
    expect(screen.queryByRole('list')).not.toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.queryByRole('img')).not.toBeInTheDocument()
  })

  it('AC-05: nunca dispara el re-login silencioso', async () => {
    renderApp({ path: '/login' })

    await screen.findByRole('button', { name: 'Iniciar sesión con Google' })
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(redirectTo).not.toHaveBeenCalled()
  })

  it('AC-07: el botón navega (no fetch) con code_challenge, S256 y state con sufijo -n0, sin prompt', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    renderApp({ path: '/login' })

    await userEvent.click(await screen.findByRole('button', { name: 'Iniciar sesión con Google' }))

    await waitFor(() => expect(redirectTo).toHaveBeenCalledTimes(1))
    const url = new URL(vi.mocked(redirectTo).mock.calls[0]![0])
    expect(url.origin + url.pathname).toBe('http://localhost:3000/auth/google')
    expect([...url.searchParams.keys()].sort()).toEqual(['code_challenge', 'code_challenge_method', 'state'])
    expect(url.searchParams.get('code_challenge_method')).toBe('S256')
    expect(url.searchParams.get('state')).toMatch(/^[A-Za-z0-9_-]{22,}-n0$/)
    const saved = readPkce()
    expect(saved?.state).toBe(url.searchParams.get('state'))
    expect(await deriveCodeChallenge(saved!.codeVerifier)).toBe(url.searchParams.get('code_challenge'))
    expect(fetchSpy).not.toHaveBeenCalled()
    fetchSpy.mockRestore()
  })

  it('AC-08: tras pulsar, el botón queda deshabilitado en estado loading', async () => {
    renderApp({ path: '/login' })

    await userEvent.click(await screen.findByRole('button', { name: 'Iniciar sesión con Google' }))

    const button = screen.getByRole('button', { name: /Iniciar sesión con Google/ })
    expect(button).toBeDisabled()
    expect(button).toHaveAttribute('aria-busy', 'true')
    await waitFor(() => expect(redirectTo).toHaveBeenCalledTimes(1))
  })

  it('AC-28: la base de la navegación sale solo de VITE_GATEWAY_URL', async () => {
    vi.stubEnv('VITE_GATEWAY_URL', 'https://gateway.otro.example:8443/ignorado')
    renderApp({ path: '/login' })

    await userEvent.click(await screen.findByRole('button', { name: 'Iniciar sesión con Google' }))

    await waitFor(() => expect(redirectTo).toHaveBeenCalledTimes(1))
    expect(vi.mocked(redirectTo).mock.calls[0]![0]).toMatch(/^https:\/\/gateway\.otro\.example:8443\/auth\/google\?/)
  })

  it('si no se puede iniciar la navegación, el botón se rehabilita y se avisa del problema', async () => {
    vi.mocked(redirectTo).mockImplementation(() => {
      throw new Error('navegación bloqueada')
    })
    renderApp({ path: '/login' })

    await userEvent.click(await screen.findByRole('button', { name: 'Iniciar sesión con Google' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'No pudimos iniciar sesión por un problema del servicio. Inténtalo de nuevo en unos minutos.',
    )
    expect(screen.getByRole('button', { name: 'Iniciar sesión con Google' })).toBeEnabled()
  })
})
