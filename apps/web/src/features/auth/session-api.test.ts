import { QueryClient } from '@tanstack/react-query'
import { HttpResponse, http } from 'msw'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CONTRACT_BASE_URL } from '../../test/msw/contract-handlers'
import { server } from '../../test/msw/server'
import { clearSession, getAccessToken, setAccessToken, setSilentAttempts, getSilentAttempts } from './session'
import { createSessionApi } from './session-api'

vi.mock('./navigation', () => ({ redirectTo: vi.fn() }))

describe('cliente de la API con la sesión (login.md AC-21, AC-22, AC-27, AC-28)', () => {
  beforeEach(() => clearSession())
  afterEach(() => vi.unstubAllEnvs())

  it('AC-21: envía Authorization: Bearer con el JWT en memoria, sin credentials: include y sin tocar cookies', async () => {
    let seen: Request | undefined
    server.use(
      http.get(`${CONTRACT_BASE_URL}/me`, ({ request }) => {
        seen = request
        return HttpResponse.json({ name: 'Ada', email: 'ada@example.com' })
      }),
    )
    setAccessToken('aaa.bbb.ccc', 900)

    await createSessionApi(new QueryClient()).GET('/me')

    expect(seen?.headers.get('authorization')).toBe('Bearer aaa.bbb.ccc')
    expect(seen?.credentials).not.toBe('include')
    expect(seen?.headers.has('cookie')).toBe(false)
    expect(document.cookie).toBe('')
  })

  it('AC-21: sin sesión no envía Authorization', async () => {
    let seen: Request | undefined
    server.use(
      http.get(`${CONTRACT_BASE_URL}/me`, ({ request }) => {
        seen = request
        return HttpResponse.json({ name: 'Ada', email: 'ada@example.com' })
      }),
    )

    await createSessionApi(new QueryClient()).GET('/me')

    expect(seen?.headers.has('authorization')).toBe(false)
  })

  it('AC-28: la base de las llamadas sale solo del origen de VITE_GATEWAY_URL', async () => {
    vi.stubEnv('VITE_GATEWAY_URL', 'https://gateway.otro.example:8443/ignorado')
    let url = ''
    server.use(
      http.get('https://gateway.otro.example:8443/me', ({ request }) => {
        url = request.url
        return HttpResponse.json({ name: 'Ada', email: 'ada@example.com' })
      }),
    )

    await createSessionApi(new QueryClient()).GET('/me')

    expect(url).toBe('https://gateway.otro.example:8443/me')
  })

  it('AC-27: una respuesta 2xx de una operación autenticada reinicia el contador de intentos silenciosos', async () => {
    server.use(http.get(`${CONTRACT_BASE_URL}/me`, () => HttpResponse.json({ name: 'Ada', email: 'ada@example.com' })))
    setAccessToken('aaa.bbb.ccc', 900)
    setSilentAttempts(2)

    await createSessionApi(new QueryClient()).GET('/me')

    expect(getSilentAttempts()).toBe(0)
  })

  it('AC-27: una 2xx sin JWT (no autenticada, p. ej. el canje) no reinicia el contador del state', async () => {
    server.use(
      http.post(`${CONTRACT_BASE_URL}/auth/token`, () =>
        HttpResponse.json({ access_token: 'a.b.c', token_type: 'Bearer', expires_in: 900 }),
      ),
    )
    setSilentAttempts(1)

    await createSessionApi(new QueryClient()).POST('/auth/token', { body: { code: 'c', code_verifier: 'v'.repeat(43) } })

    expect(getSilentAttempts()).toBe(1)
  })

  it('AC-22: un 401 con code unauthorized descarta el JWT y cancela las consultas en curso', async () => {
    server.use(
      http.get(`${CONTRACT_BASE_URL}/me`, () => HttpResponse.json({ code: 'unauthorized', message: 'x' }, { status: 401 })),
    )
    const queryClient = new QueryClient()
    const cancel = vi.spyOn(queryClient, 'cancelQueries')
    setAccessToken('aaa.bbb.ccc', 900)

    const { response } = await createSessionApi(queryClient).GET('/me')

    expect(response.status).toBe(401)
    expect(getAccessToken()).toBeNull()
    expect(cancel).toHaveBeenCalled()
  })

  it('AC-22: un 401 con otro code, o con un cuerpo que no es del contrato, no se trata como sesión caducada', async () => {
    server.use(http.get(`${CONTRACT_BASE_URL}/me`, () => new HttpResponse('no autorizado', { status: 401 })))
    setAccessToken('aaa.bbb.ccc', 900)

    await createSessionApi(new QueryClient()).GET('/me')

    expect(getAccessToken()).toBe('aaa.bbb.ccc')
  })

  it('AC-22: otros errores (500) no tocan la sesión', async () => {
    server.use(http.get(`${CONTRACT_BASE_URL}/me`, () => HttpResponse.json({ code: 'internal_error', message: 'x' }, { status: 500 })))
    setAccessToken('aaa.bbb.ccc', 900)

    await createSessionApi(new QueryClient()).GET('/me')

    expect(getAccessToken()).toBe('aaa.bbb.ccc')
  })
})
