import { QueryClient } from '@tanstack/react-query'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { HttpResponse, http } from 'msw'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { STORAGE_KEYS, markLoggedOut, readPkce } from '../../security/browser-storage'
import { CONTRACT_BASE_URL, contractHandlers, contractResponse } from '../../test/msw/contract-handlers'
import { server } from '../../test/msw/server'
import { renderApp } from '../../test/render-app'
import { redirectTo } from './navigation'
import { clearSession, getAccessToken, getSilentAttempts, setAccessToken, setSilentAttempts } from './session'
import { handleUnauthorized } from './unauthorized-policy'

vi.mock('./navigation', () => ({ redirectTo: vi.fn() }))

const T0 = 1_800_000_000_000
const JWT = 'aaa.bbb.ccc'
const NOT_VALID = 'Tu sesión no es válida. Inicia sesión de nuevo.'
let now = T0
const advance = (seconds: number) => {
  now += seconds * 1000
}

const redirectedUrls = () => vi.mocked(redirectTo).mock.calls.map(([url]) => new URL(url))

describe('política ante 401 (login.md AC-22..AC-24, AC-26, AC-27, AC-29)', () => {
  beforeEach(() => {
    now = T0
    vi.spyOn(Date, 'now').mockImplementation(() => now)
    clearSession()
    vi.mocked(redirectTo).mockReset()
    server.use(...contractHandlers())
    // La pantalla principal pide el listado al montarse; estas pruebas necesitan que ninguna operación autenticada responda 2xx.
    server.use(http.get(`${CONTRACT_BASE_URL}/tasks`, () => new Promise(() => {})))
  })
  afterEach(async () => {
    // Un `startLogin` lanzado por la prueba que acaba puede seguir esperando el SHA-256 del `code_challenge`.
    // Si termina ya en la prueba siguiente (cuyo `beforeEach` limpia la sesión y el mock), su `redirectTo`
    // se contaría como una navegación de esa prueba: se espera aquí a que acabe.
    await new Promise((resolve) => setTimeout(resolve, 50))
    vi.restoreAllMocks()
  })

  describe('qué hace con el 401', () => {
    it('AC-22: descarta el JWT, cancela las consultas en curso y vacía la caché', () => {
      const queryClient = new QueryClient()
      const cancel = vi.spyOn(queryClient, 'cancelQueries')
      queryClient.setQueryData(['tasks'], { pages: [{ items: [{ id: 't1' }] }], pageParams: [undefined] })
      setAccessToken(JWT, 900)

      handleUnauthorized(queryClient, JWT)

      expect(getAccessToken()).toBeNull()
      expect(cancel).toHaveBeenCalledTimes(1)
      expect(queryClient.getQueryData(['tasks'])).toBeUndefined()
      expect(queryClient.getQueryCache().getAll()).toHaveLength(0)
    })

    it('AC-23: sin marca de logout, con el JWT caducado según el reloj local y menos de 2 intentos, navega a prompt=none y cuenta un intento', async () => {
      setAccessToken(JWT, 900)
      advance(901)

      handleUnauthorized(new QueryClient(), JWT)

      await waitFor(() => expect(redirectTo).toHaveBeenCalledTimes(1))
      const url = redirectedUrls()[0]!
      expect(url.pathname).toBe('/auth/google')
      expect(url.searchParams.get('prompt')).toBe('none')
      expect(url.searchParams.get('code_challenge_method')).toBe('S256')
      expect(getSilentAttempts()).toBe(1)
    })

    it('AC-23: sin JWT (no había) también se intenta el re-login silencioso', async () => {
      handleUnauthorized(new QueryClient(), null)

      await waitFor(() => expect(redirectTo).toHaveBeenCalledTimes(1))
      expect(redirectedUrls()[0]!.searchParams.get('prompt')).toBe('none')
    })

    it('AC-24: un 401 con el JWT aún vigente según el reloj local muestra el login con "Tu sesión no es válida", sin reintento', async () => {
      setAccessToken(JWT, 900)
      advance(899)
      server.use(contractResponse('getMe', { status: 401 }))
      const { history } = renderApp({ path: '/' })

      expect(await screen.findByRole('alert')).toHaveTextContent(NOT_VALID)
      expect(history.location.pathname).toBe('/login')
      expect(getAccessToken()).toBeNull()
      await new Promise((resolve) => setTimeout(resolve, 50))
      expect(redirectTo).not.toHaveBeenCalled()
    })

    it('AC-24: con marca de logout tampoco hay reintento, aunque el JWT haya caducado', async () => {
      markLoggedOut()
      setAccessToken(JWT, 900)
      advance(2000)
      server.use(contractResponse('getMe', { status: 401 }))

      renderApp({ path: '/' })

      expect(await screen.findByRole('alert')).toHaveTextContent(NOT_VALID)
      await new Promise((resolve) => setTimeout(resolve, 50))
      expect(redirectTo).not.toHaveBeenCalled()
    })

    it('AC-23: un 401 de getMe con el JWT caducado lleva a "Comprobando tu sesión…" y navega a prompt=none', async () => {
      setAccessToken(JWT, 900)
      advance(901)
      server.use(contractResponse('getMe', { status: 401 }))

      renderApp({ path: '/' })

      await waitFor(() => expect(redirectTo).toHaveBeenCalledTimes(1))
      expect(await screen.findByText('Comprobando tu sesión…')).toBeInTheDocument()
      expect(redirectedUrls()[0]!.searchParams.get('prompt')).toBe('none')
    })

    it('varios 401 simultáneos (getMe y tareas) cuentan un solo intento y una sola navegación', async () => {
      setAccessToken(JWT, 900)
      advance(901)
      const queryClient = new QueryClient()

      handleUnauthorized(queryClient, JWT)
      handleUnauthorized(queryClient, JWT)
      handleUnauthorized(queryClient, null)

      await waitFor(() => expect(redirectTo).toHaveBeenCalledTimes(1))
      await new Promise((resolve) => setTimeout(resolve, 50))
      expect(redirectTo).toHaveBeenCalledTimes(1)
      expect(getSilentAttempts()).toBe(1)
    })

    it('un 401 de una petición hecha con un JWT que ya fue sustituido se ignora', () => {
      setAccessToken('nuevo.jwt.token', 900)

      handleUnauthorized(new QueryClient(), JWT)

      expect(getAccessToken()).toBe('nuevo.jwt.token')
      expect(redirectTo).not.toHaveBeenCalled()
    })

    it('si no se puede iniciar el re-login silencioso, se muestra el login con el aviso de servicio', async () => {
      vi.mocked(redirectTo).mockImplementation(() => {
        throw new Error('bloqueado')
      })
      server.use(contractResponse('getMe', { status: 401 }))
      setAccessToken(JWT, 900)
      advance(901)

      renderApp({ path: '/' })

      expect(await screen.findByRole('alert')).toHaveTextContent('No pudimos iniciar sesión por un problema del servicio.')
    })
  })

  describe('máximo de 2 intentos consecutivos, también entre recargas', () => {
    /** Simula la ida a Google y la vuelta: el gateway devuelve el control con `#code=…&state=<el mismo state>`. */
    async function returnFromGoogleWithCode() {
      // /me queda en espera para poder envejecer el JWT (reloj local) antes de que llegue el 401.
      let releaseMe!: () => void
      const meGate = new Promise<void>((resolve) => (releaseMe = resolve))
      server.use(
        http.get(`${CONTRACT_BASE_URL}/me`, async () => {
          await meGate
          return HttpResponse.json({ code: 'unauthorized', message: 'x' }, { status: 401 })
        }),
      )
      const saved = readPkce()
      expect(saved).not.toBeNull()
      clearSession() // la recarga pierde la memoria; sessionStorage sobrevive
      vi.mocked(redirectTo).mockClear()
      server.use(
        http.post(`${CONTRACT_BASE_URL}/auth/token`, () =>
          HttpResponse.json({ access_token: JWT, token_type: 'Bearer', expires_in: 900 }),
        ),
      )
      const app = renderApp({ path: '/auth/callback', hash: `#code=abc&state=${saved!.state}` })
      await waitFor(() => expect(getAccessToken()).toBe(JWT))
      await waitFor(() => expect(app.history.location.pathname).toBe('/'))
      return { ...app, releaseMe }
    }

    it('AC-26 y AC-29: el contador viaja en el sufijo del state (-n1, -n2) y a la tercera no hay navegación', async () => {
      server.use(contractResponse('getMe', { status: 401 }))
      setAccessToken(JWT, 900)
      advance(901)

      // Intento 1
      const first = renderApp({ path: '/' })
      await waitFor(() => expect(redirectTo).toHaveBeenCalledTimes(1))
      expect(redirectedUrls()[0]!.searchParams.get('state')).toMatch(/-n1$/)
      expect(redirectedUrls()[0]!.searchParams.get('state')).toBe(readPkce()?.state)
      first.unmount()

      // Vuelta de Google con sesión restaurada; ninguna operación autenticada llega a responder 2xx.
      let back = await returnFromGoogleWithCode()
      expect(getSilentAttempts()).toBe(1)
      advance(901)
      back.releaseMe()
      await waitFor(() => expect(redirectTo).toHaveBeenCalledTimes(1))
      expect(redirectedUrls()[0]!.searchParams.get('state')).toMatch(/-n2$/)
      back.unmount()

      // Intento 2 y vuelta.
      back = await returnFromGoogleWithCode()
      expect(getSilentAttempts()).toBe(2)
      advance(901)
      back.releaseMe()

      // Tercer 401: tope alcanzado aunque el JWT haya caducado y la página se haya recargado dos veces.
      expect(await screen.findByRole('alert')).toHaveTextContent(NOT_VALID)
      await new Promise((resolve) => setTimeout(resolve, 50))
      expect(redirectTo).not.toHaveBeenCalled()
      expect(getAccessToken()).toBeNull()
      back.unmount()
    })

    it('AC-29: el contador no escribe ninguna clave nueva en sessionStorage', async () => {
      server.use(contractResponse('getMe', { status: 401 }))
      setAccessToken(JWT, 900)
      advance(901)
      setSilentAttempts(1)

      renderApp({ path: '/' })

      await waitFor(() => expect(redirectTo).toHaveBeenCalledTimes(1))
      expect(redirectedUrls()[0]!.searchParams.get('state')).toMatch(/-n2$/)
      expect(Object.keys(window.sessionStorage).sort()).toEqual([STORAGE_KEYS.pkceVerifier, STORAGE_KEYS.pkceState].sort())
    })

    it('AC-26: con 2 intentos consecutivos y el JWT caducado no se inicia un tercero', async () => {
      server.use(contractResponse('getMe', { status: 401 }))
      setAccessToken(JWT, 900)
      advance(901)
      setSilentAttempts(2)

      renderApp({ path: '/' })

      expect(await screen.findByRole('alert')).toHaveTextContent(NOT_VALID)
      await new Promise((resolve) => setTimeout(resolve, 50))
      expect(redirectTo).not.toHaveBeenCalled()
    })
  })

  describe('reinicio del contador (AC-27)', () => {
    it('AC-27: una operación autenticada que responde 2xx lo reinicia', async () => {
      setAccessToken(JWT, 900)
      setSilentAttempts(2)

      renderApp({ path: '/' })

      expect(await screen.findByText('Ada Lovelace')).toBeInTheDocument()
      expect(getSilentAttempts()).toBe(0)
    })

    it('AC-27: iniciar sesión con el botón lo reinicia y el state sale con -n0', async () => {
      markLoggedOut()
      setSilentAttempts(2)
      renderApp({ path: '/login' })

      await userEvent.click(await screen.findByRole('button', { name: 'Iniciar sesión con Google' }))

      await waitFor(() => expect(redirectTo).toHaveBeenCalledTimes(1))
      expect(getSilentAttempts()).toBe(0)
      expect(redirectedUrls()[0]!.searchParams.get('state')).toMatch(/-n0$/)
    })

    it('AC-27: cerrar sesión lo reinicia', async () => {
      const user = userEvent.setup()
      setAccessToken(JWT, 900)
      setSilentAttempts(2)
      server.use(http.get(`${CONTRACT_BASE_URL}/me`, () => new Promise(() => {})))
      renderApp({ path: '/' })

      await user.click(await screen.findByRole('button', { name: 'Cerrar sesión' }))
      await user.click(
        (await screen.findAllByRole('button', { name: 'Cerrar sesión' })).find((button) => button.closest('[role="dialog"]'))!,
      )

      await waitFor(() => expect(getAccessToken()).toBeNull())
      expect(getSilentAttempts()).toBe(0)
    })
  })
})
