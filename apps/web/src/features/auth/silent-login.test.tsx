import { screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { readPkce, markLoggedOut } from '../../security/browser-storage'
import { renderApp } from '../../test/render-app'
import { deriveCodeChallenge } from './pkce'
import { clearSession } from './session'
import { redirectTo } from './navigation'

vi.mock('./navigation', () => ({ redirectTo: vi.fn() }))

describe('re-login silencioso al arrancar (login.md AC-01, AC-02)', () => {
  beforeEach(() => {
    clearSession()
    vi.mocked(redirectTo).mockReset()
  })

  it('AC-01: sin JWT y sin marca de logout muestra "Restaurando sesión" y navega una sola vez a /auth/google con prompt=none', async () => {
    renderApp({ path: '/' })

    expect(await screen.findByText('Comprobando tu sesión…')).toBeInTheDocument()
    await waitFor(() => expect(redirectTo).toHaveBeenCalledTimes(1))
    const url = new URL(vi.mocked(redirectTo).mock.calls[0]![0])
    expect(url.origin + url.pathname).toBe('http://localhost:3000/auth/google')
    expect(url.searchParams.get('prompt')).toBe('none')
    expect(url.searchParams.get('code_challenge_method')).toBe('S256')
    expect(url.searchParams.get('code_challenge')).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(url.searchParams.get('state')).toMatch(/^[A-Za-z0-9_-]{22,}-n0$/)
  })

  it('AC-01: el code_challenge enviado deriva del code_verifier guardado y el state guardado es el enviado', async () => {
    renderApp({ path: '/' })

    await waitFor(() => expect(redirectTo).toHaveBeenCalledTimes(1))
    const url = new URL(vi.mocked(redirectTo).mock.calls[0]![0])
    const saved = readPkce()
    expect(saved?.state).toBe(url.searchParams.get('state'))
    expect(await deriveCodeChallenge(saved!.codeVerifier)).toBe(url.searchParams.get('code_challenge'))
  })

  it('AC-01: con StrictMode (efectos dobles) sigue navegando una sola vez', async () => {
    renderApp({ path: '/', strict: true })

    await waitFor(() => expect(redirectTo).toHaveBeenCalled())
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(redirectTo).toHaveBeenCalledTimes(1)
  })

  it('AC-02: con la marca de logout muestra /login sin navegar a /auth/google', async () => {
    markLoggedOut()
    const { history } = renderApp({ path: '/' })

    expect(await screen.findByRole('button', { name: 'Iniciar sesión con Google' })).toBeInTheDocument()
    expect(history.location.pathname).toBe('/login')
    expect(redirectTo).not.toHaveBeenCalled()
  })
})
