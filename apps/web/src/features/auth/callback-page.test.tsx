import { screen, waitFor } from '@testing-library/react'
import { HttpResponse, http } from 'msw'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { STORAGE_KEYS, isLoggedOut, markLoggedOut, readPkce, savePkce } from '../../security/browser-storage'
import { CONTRACT_BASE_URL, contractHandlers, contractResponse } from '../../test/msw/contract-handlers'
import { server } from '../../test/msw/server'
import { renderApp } from '../../test/render-app'
import { redirectTo } from './navigation'
import { generateCodeVerifier, generateState } from './pkce'
import { clearSession, discardAccessToken, getAccessToken, getSilentAttempts } from './session'

vi.mock('./navigation', () => ({ redirectTo: vi.fn() }))

const SERVICE = 'No pudimos iniciar sesión por un problema del servicio. Inténtalo de nuevo en unos minutos.'
const INVALID = 'No se pudo completar el inicio de sesión. Inténtalo de nuevo.'
const DENIED = 'Google no autorizó el acceso. Puedes intentarlo de nuevo.'
const CODE = 'c1.9fQ2mXa7PzRtLw3KbN1cHq2m.Tg5sD8vQe1YtN6uOa2f'

/** Lo que dejó el botón (o el re-login silencioso) antes de salir hacia Google. */
function savedLogin(attempt = 0) {
  const pkce = { state: generateState(attempt), codeVerifier: generateCodeVerifier() }
  savePkce(pkce)
  return pkce
}

function tokenSpy(response: () => Response | Promise<Response> = () => HttpResponse.json(tokenBody)) {
  const bodies: unknown[] = []
  server.use(
    http.post(`${CONTRACT_BASE_URL}/auth/token`, async ({ request }) => {
      bodies.push(await request.json())
      return response()
    }),
  )
  return bodies
}

const tokenBody = { access_token: 'aaa.bbb.ccc', token_type: 'Bearer', expires_in: 900 }

describe('callback /auth/callback (login.md AC-09..AC-18, AC-29)', () => {
  beforeEach(() => {
    clearSession()
    vi.mocked(redirectTo).mockReset()
    server.use(...contractHandlers())
  })

  it('AC-09: elimina el fragmento de la URL antes de cualquier operación asíncrona (antes de emitir el canje)', async () => {
    const { state } = savedLogin()
    const hashSeenByGateway: string[] = []
    tokenSpy(() => {
      hashSeenByGateway.push(window.location.hash)
      return HttpResponse.json(tokenBody)
    })

    renderApp({ path: '/auth/callback', hash: `#code=${CODE}&state=${state}` })

    await waitFor(() => expect(getAccessToken()).toBe('aaa.bbb.ccc'))
    expect(hashSeenByGateway).toEqual([''])
    expect(window.location.pathname).toBe('/auth/callback')
    expect(window.location.href).not.toContain(CODE)
  })

  it('AC-09: el fragmento se limpia también cuando trae un error', async () => {
    const { state } = savedLogin()

    renderApp({ path: '/auth/callback', hash: `#error=access_denied&state=${state}` })

    await waitFor(() => expect(window.location.hash).toBe(''))
    expect(await screen.findByRole('alert')).toBeInTheDocument()
  })

  it('AC-10: lee y borra state y code_verifier tras un canje correcto', async () => {
    const { state } = savedLogin()

    renderApp({ path: '/auth/callback', hash: `#code=${CODE}&state=${state}` })

    await waitFor(() => expect(getAccessToken()).not.toBeNull())
    expect(readPkce()).toBeNull()
    expect(window.sessionStorage.getItem(STORAGE_KEYS.pkceState)).toBeNull()
    expect(window.sessionStorage.getItem(STORAGE_KEYS.pkceVerifier)).toBeNull()
  })

  it.each([
    ['access_denied', (s: string) => `#error=access_denied&state=${s}`],
    ['login_required', (s: string) => `#error=login_required&state=${s}`],
    ['state no coincide', () => `#code=${CODE}&state=${'x'.repeat(30)}-n0`],
    ['sin fragmento', () => ''],
  ])('AC-10: borra state y code_verifier también en error (%s)', async (_name, fragment) => {
    const { state } = savedLogin()

    renderApp({ path: '/auth/callback', hash: fragment(state) })

    await screen.findByRole('button', { name: 'Iniciar sesión con Google' })
    expect(readPkce()).toBeNull()
    expect(window.sessionStorage.length).toBe(0)
  })

  it('AC-10: borra state y code_verifier también cuando el canje falla', async () => {
    const { state } = savedLogin()
    tokenSpy(() => HttpResponse.json({ code: 'invalid_grant', message: 'x' }, { status: 400 }))

    renderApp({ path: '/auth/callback', hash: `#code=${CODE}&state=${state}` })

    await screen.findByRole('alert')
    expect(window.sessionStorage.length).toBe(0)
  })

  it.each([
    ['state distinto del guardado', (s: string) => `#code=${CODE}&state=${s.slice(0, -2)}zz`],
    ['state ausente en el fragmento', () => `#code=${CODE}`],
  ])('AC-11: %s aborta sin llamar a exchangeToken y muestra el mensaje de "no se pudo completar"', async (_name, fragment) => {
    const { state } = savedLogin()
    const bodies = tokenSpy()

    renderApp({ path: '/auth/callback', hash: fragment(state) })

    expect(await screen.findByRole('alert')).toHaveTextContent(INVALID)
    expect(bodies).toEqual([])
    expect(getAccessToken()).toBeNull()
  })

  it('AC-11: sin state guardado aborta sin llamar a exchangeToken', async () => {
    const bodies = tokenSpy()

    renderApp({ path: '/auth/callback', hash: `#code=${CODE}&state=${generateState(0)}` })

    expect(await screen.findByRole('alert')).toHaveTextContent(INVALID)
    expect(bodies).toEqual([])
  })

  it('AC-11: un fragmento con state válido pero sin code ni error también se rechaza', async () => {
    const { state } = savedLogin()
    const bodies = tokenSpy()

    renderApp({ path: '/auth/callback', hash: `#state=${state}` })

    expect(await screen.findByRole('alert')).toHaveTextContent(INVALID)
    expect(bodies).toEqual([])
  })

  it('AC-12: acceso directo sin fragmento muestra el login sin llamar a exchangeToken', async () => {
    const bodies = tokenSpy()

    const { history } = renderApp({ path: '/auth/callback' })

    expect(await screen.findByRole('button', { name: 'Iniciar sesión con Google' })).toBeInTheDocument()
    expect(history.location.pathname).toBe('/login')
    expect(bodies).toEqual([])
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('AC-13: canjea con exactamente { code, code_verifier } y muestra "Iniciando sesión…" mientras dura', async () => {
    const { state, codeVerifier } = savedLogin()
    let release!: () => void
    const gate = new Promise<void>((resolve) => (release = resolve))
    const bodies = tokenSpy(async () => {
      await gate
      return HttpResponse.json(tokenBody)
    })

    renderApp({ path: '/auth/callback', hash: `#code=${CODE}&state=${state}` })

    expect(await screen.findByText('Iniciando sesión…')).toBeInTheDocument()
    await waitFor(() => expect(bodies).toHaveLength(1))
    expect(bodies[0]).toEqual({ code: CODE, code_verifier: codeVerifier })
    expect(Object.keys(bodies[0] as object).sort()).toEqual(['code', 'code_verifier'])
    release()
    await waitFor(() => expect(getAccessToken()).not.toBeNull())
  })

  it('AC-14: con 200 guarda el JWT en memoria, borra la marca de logout y navega a / sin dejar el callback en el historial', async () => {
    const { state } = savedLogin()
    markLoggedOut()
    tokenSpy()

    const { history } = renderApp({ path: '/auth/callback', hash: `#code=${CODE}&state=${state}` })

    await waitFor(() => expect(getAccessToken()).toBe('aaa.bbb.ccc'))
    expect(isLoggedOut()).toBe(false)
    await waitFor(() => expect(history.location.pathname).toBe('/'))
    expect(history.length).toBe(1)
  })

  it('AC-14: registra la hora de recepción y expires_in (vigente a los 899 s)', async () => {
    const { state } = savedLogin()
    tokenSpy()
    const base = Date.now()
    const { unmount } = renderApp({ path: '/auth/callback', hash: `#code=${CODE}&state=${state}` })
    await waitFor(() => expect(getAccessToken()).not.toBeNull())
    unmount()

    // La recepción ocurrió pocos ms después de `base`: 899 s más tarde sigue vigente.
    vi.spyOn(Date, 'now').mockReturnValue(base + 899_000)

    expect(discardAccessToken().expired).toBe(false)
    vi.restoreAllMocks()
  })

  it('AC-14: pasado expires_in el JWT descartado cuenta como expirado', async () => {
    const { state } = savedLogin()
    tokenSpy()
    const { unmount } = renderApp({ path: '/auth/callback', hash: `#code=${CODE}&state=${state}` })
    await waitFor(() => expect(getAccessToken()).not.toBeNull())
    unmount()
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 901_000)

    expect(discardAccessToken().expired).toBe(true)
    vi.restoreAllMocks()
  })

  it('AC-15: 400 invalid_grant muestra el login con el mensaje de error, sin reintento silencioso', async () => {
    const { state } = savedLogin()
    server.use(contractResponse('exchangeToken', { status: 400, example: 'codigoInvalido' }))

    renderApp({ path: '/auth/callback', hash: `#code=${CODE}&state=${state}` })

    expect(await screen.findByRole('alert')).toHaveTextContent(INVALID)
    expect(screen.getByRole('button', { name: 'Iniciar sesión con Google' })).toBeEnabled()
    expect(redirectTo).not.toHaveBeenCalled()
    expect(getAccessToken()).toBeNull()
  })

  it('AC-16: #error=login_required con state válido muestra el login sin mensaje y sin nuevo intento', async () => {
    const { state } = savedLogin()

    renderApp({ path: '/auth/callback', hash: `#error=login_required&state=${state}` })

    expect(await screen.findByRole('button', { name: 'Iniciar sesión con Google' })).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(redirectTo).not.toHaveBeenCalled()
  })

  it('AC-17: access_denied muestra el mensaje de acceso denegado', async () => {
    const { state } = savedLogin()

    renderApp({ path: '/auth/callback', hash: `#error=access_denied&state=${state}` })

    expect(await screen.findByRole('alert')).toHaveTextContent(DENIED)
  })

  it.each(['server_error', 'algo_desconocido'])('AC-17: %s muestra el mensaje genérico de servicio', async (error) => {
    const { state } = savedLogin()

    renderApp({ path: '/auth/callback', hash: `#error=${error}&state=${state}` })

    expect(await screen.findByRole('alert')).toHaveTextContent(SERVICE)
  })

  it.each([
    ['5xx', () => HttpResponse.json({ code: 'internal_error', message: 'error interno' }, { status: 500 })],
    ['502 upstream', () => HttpResponse.json({ code: 'upstream_unavailable', message: 'x' }, { status: 502 })],
    ['fallo de red', () => HttpResponse.error()],
    ['cuerpo que no es JSON', () => new HttpResponse('<html>caído</html>', { status: 503 })],
  ])('AC-18: el canje falla (%s): una sola petición, login con mensaje genérico y botón, sin reintento', async (_name, response) => {
    const { state } = savedLogin()
    const bodies = tokenSpy(response)

    renderApp({ path: '/auth/callback', hash: `#code=${CODE}&state=${state}` })

    expect(await screen.findByRole('alert')).toHaveTextContent(SERVICE)
    expect(screen.getByRole('button', { name: 'Iniciar sesión con Google' })).toBeEnabled()
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(bodies).toHaveLength(1)
    expect(screen.queryByRole('button', { name: /reintentar/i })).not.toBeInTheDocument()
  })

  it('AC-18: con StrictMode (efectos dobles) el canje se emite una sola vez', async () => {
    const { state } = savedLogin()
    const bodies = tokenSpy()

    renderApp({ path: '/auth/callback', hash: `#code=${CODE}&state=${state}`, strict: true })

    await waitFor(() => expect(getAccessToken()).not.toBeNull())
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(bodies).toHaveLength(1)
  })

  it('AC-18: tras un fallo, el botón inicia un flujo nuevo con state y code_verifier nuevos', async () => {
    const first = savedLogin()
    tokenSpy(() => HttpResponse.json({ code: 'invalid_grant', message: 'x' }, { status: 400 }))
    const { default: userEvent } = await import('@testing-library/user-event')
    renderApp({ path: '/auth/callback', hash: `#code=${CODE}&state=${first.state}` })

    await userEvent.click(await screen.findByRole('button', { name: 'Iniciar sesión con Google' }))

    await waitFor(() => expect(redirectTo).toHaveBeenCalledTimes(1))
    const next = readPkce()
    expect(next?.state).not.toBe(first.state)
    expect(next?.codeVerifier).not.toBe(first.codeVerifier)
  })

  it('AC-29: con state válido toma el contador del sufijo -n<k> y no escribe ninguna clave nueva en sessionStorage', async () => {
    const { state } = savedLogin(1)
    tokenSpy()
    // El contador se conserva en memoria hasta que una operación autenticada responda 2xx (AC-27).
    // Ni /me ni el listado de tareas (que la pantalla principal pide al llegar) responden.
    server.use(http.get(`${CONTRACT_BASE_URL}/me`, () => new Promise(() => {})), http.get(`${CONTRACT_BASE_URL}/tasks`, () => new Promise(() => {})))

    renderApp({ path: '/auth/callback', hash: `#code=${CODE}&state=${state}` })

    await waitFor(() => expect(getAccessToken()).not.toBeNull())
    expect(getSilentAttempts()).toBe(1)
    expect(window.sessionStorage.length).toBe(0)
  })

  it('AC-29: con #error=login_required también toma el contador del state verificado', async () => {
    const { state } = savedLogin(2)

    renderApp({ path: '/auth/callback', hash: `#error=login_required&state=${state}` })

    await screen.findByRole('button', { name: 'Iniciar sesión con Google' })
    expect(getSilentAttempts()).toBe(2)
  })

  it('AC-29: con un state que no coincide no toma ningún contador', async () => {
    savedLogin()

    renderApp({ path: '/auth/callback', hash: `#code=${CODE}&state=${'y'.repeat(30)}-n2` })

    await screen.findByRole('alert')
    expect(getSilentAttempts()).toBe(0)
  })

  it('AC-25: el message del servidor nunca se muestra; el texto sale del code y es texto, no HTML', async () => {
    const { state } = savedLogin()
    tokenSpy(() => HttpResponse.json({ code: 'invalid_grant', message: '<img src=x onerror=alert(1)>' }, { status: 400 }))

    const { container } = renderApp({ path: '/auth/callback', hash: `#code=${CODE}&state=${state}` })

    expect(await screen.findByRole('alert')).toHaveTextContent(INVALID)
    expect(container.querySelector('img')).toBeNull()
    expect(container).not.toHaveTextContent('onerror')
  })

  it('no hay claves de almacenamiento extra: solo state, code_verifier y la marca de logout están permitidos', () => {
    expect(Object.values(STORAGE_KEYS).sort()).toEqual(['auth.logged_out', 'pkce.code_verifier', 'pkce.state'])
  })
})
