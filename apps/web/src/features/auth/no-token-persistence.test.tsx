import { screen, waitFor } from '@testing-library/react'
import { HttpResponse, http } from 'msw'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { savePkce } from '../../security/browser-storage'
import { CONTRACT_BASE_URL, contractHandlers, contractResponse } from '../../test/msw/contract-handlers'
import { server } from '../../test/msw/server'
import { renderApp } from '../../test/render-app'
import { generateCodeVerifier, generateState } from './pkce'
import { clearSession, getAccessToken } from './session'

vi.mock('./navigation', () => ({ redirectTo: vi.fn() }))

const CODE = 'c1.9fQ2mXa7PzRtLw3KbN1cHq2m.Tg5sD8vQe1YtN6uOa2f'
// JWT con forma real: el test falla si aparece en cualquier almacenamiento, URL o historial.
const JWT =
  'eyJhbGciOiJFUzI1NiIsImtpZCI6InFhIiwidHlwIjoiSldUIn0.eyJzdWIiOiIxMjM0NTYiLCJuYW1lIjoiQWRhIiwiZW1haWwiOiJhZGFAZXhhbXBsZS5jb20ifQ.c2lnbmF0dXJhLWRlLXBydWViYQ'

function snapshotOfBrowser(history: { location: unknown }) {
  const dump = (storage: Storage) => JSON.stringify(Object.fromEntries(Object.keys(storage).map((key) => [key, storage.getItem(key)])))
  return {
    local: dump(window.localStorage),
    session: dump(window.sessionStorage),
    cookie: document.cookie,
    href: window.location.href,
    hash: window.location.hash,
    historyState: JSON.stringify(window.history.state),
    router: JSON.stringify(history.location),
  }
}

describe('el JWT no se persiste (login.md AC-19, AC-20)', () => {
  beforeEach(() => {
    clearSession()
    server.use(...contractHandlers())
  })

  async function loginOk() {
    const state = generateState(0)
    const verifier = generateCodeVerifier()
    savePkce({ state, codeVerifier: verifier })
    server.use(
      http.post(`${CONTRACT_BASE_URL}/auth/token`, () =>
        HttpResponse.json({ access_token: JWT, token_type: 'Bearer', expires_in: 900 }),
      ),
    )
    const app = renderApp({ path: '/auth/callback', hash: `#code=${CODE}&state=${state}` })
    await waitFor(() => expect(getAccessToken()).toBe(JWT))
    await waitFor(() => expect(app.history.location.pathname).toBe('/'))
    return { ...app, state, verifier }
  }

  it('AC-19: tras el login ninguna clave ni valor de localStorage, sessionStorage, cookies, URL ni historial contiene el JWT', async () => {
    const { history } = await loginOk()

    const seen = snapshotOfBrowser(history)
    for (const [where, value] of Object.entries(seen)) expect(value, where).not.toContain(JWT)
    for (const [where, value] of Object.entries(seen)) expect(value, where).not.toContain('eyJ')
    expect(Object.keys(window.localStorage)).toEqual([])
  })

  it('AC-19: no usa IndexedDB (no existe en el entorno y el código no la menciona)', async () => {
    await loginOk()

    expect('indexedDB' in window).toBe(false)
  })

  it('AC-20: tras el login con éxito no quedan state, code_verifier ni el code del callback en el almacenamiento', async () => {
    const { history, state, verifier } = await loginOk()

    const seen = JSON.stringify(snapshotOfBrowser(history))
    expect(seen).not.toContain(state)
    expect(seen).not.toContain(verifier)
    expect(seen).not.toContain(CODE)
    expect(window.sessionStorage.length).toBe(0)
  })

  it('AC-20: tras un error del login tampoco quedan state, code_verifier ni el code', async () => {
    const state = generateState(0)
    const verifier = generateCodeVerifier()
    savePkce({ state, codeVerifier: verifier })
    server.use(contractResponse('exchangeToken', { status: 400, example: 'codigoInvalido' }))
    const { history } = renderApp({ path: '/auth/callback', hash: `#code=${CODE}&state=${state}` })

    await screen.findByRole('alert')

    const seen = JSON.stringify(snapshotOfBrowser(history))
    expect(seen).not.toContain(state)
    expect(seen).not.toContain(verifier)
    expect(seen).not.toContain(CODE)
    expect(window.sessionStorage.length).toBe(0)
  })
})
