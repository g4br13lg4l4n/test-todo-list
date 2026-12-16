import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { HttpResponse, http } from 'msw'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { clearSession, setAccessToken } from '../auth/session'
import { CONTRACT_BASE_URL, contractHandlers, contractResponse } from '../../test/msw/contract-handlers'
import { server } from '../../test/msw/server'
import { renderApp } from '../../test/render-app'
import { redirectTo } from '../auth/navigation'

vi.mock('../auth/navigation', () => ({ redirectTo: vi.fn() }))

const XSS = '<img src=x onerror=alert(1)>'

function meHandler(body: unknown, init?: ResponseInit) {
  const seen: Request[] = []
  server.use(
    http.get(`${CONTRACT_BASE_URL}/me`, ({ request }) => {
      seen.push(request)
      return HttpResponse.json(body as Record<string, unknown>, init)
    }),
  )
  return seen
}

describe('bloque de usuario del header (layout-header.md AC-02..AC-08)', () => {
  beforeEach(() => {
    clearSession()
    vi.mocked(redirectTo).mockReset()
    server.use(...contractHandlers())
    setAccessToken('aaa.bbb.ccc', 900)
  })

  it('AC-02: al montarse con sesión llama una vez a GET /me con Authorization: Bearer', async () => {
    const seen = meHandler({ name: 'Ada Lovelace', email: 'ada@example.com' })

    renderApp({ path: '/', strict: true })

    expect(await screen.findByText('Ada Lovelace')).toBeInTheDocument()
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(seen).toHaveLength(1)
    expect(seen[0]!.headers.get('authorization')).toBe('Bearer aaa.bbb.ccc')
    expect(seen[0]!.credentials).not.toBe('include')
  })

  it('AC-03: mientras getMe está en curso muestra un Spinner "Cargando usuario" y "Cerrar sesión" sigue operativo', async () => {
    server.use(http.get(`${CONTRACT_BASE_URL}/me`, () => new Promise(() => {})))

    renderApp({ path: '/' })

    const banner = await screen.findByRole('banner')
    expect(within(banner).getByRole('status', { name: 'Cargando usuario' })).toBeInTheDocument()
    expect(within(banner).getByRole('button', { name: 'Cerrar sesión' })).toBeEnabled()
    expect(within(banner).getByRole('heading', { name: 'TO-DO List' })).toBeInTheDocument()
  })

  it('AC-04: con 200 muestra "<name> | <email>" como texto en una sola línea, truncable con elipsis', async () => {
    meHandler({ name: 'Ada Lovelace', email: 'ada@example.com' })

    renderApp({ path: '/' })

    const line = await screen.findByText('Ada Lovelace')
    const block = line.closest('p') as HTMLElement
    expect(block).toHaveTextContent('Ada Lovelace | ada@example.com')
    expect(block.textContent?.replace(/\s+/g, ' ').trim()).toBe('Ada Lovelace | ada@example.com')
    expect(block).toHaveClass('truncate')
    expect(block).toHaveAttribute('title', 'Ada Lovelace | ada@example.com')
    expect(screen.queryByRole('status', { name: 'Cargando usuario' })).not.toBeInTheDocument()
  })

  it('AC-04: el separador "|" es decorativo (aria-hidden)', async () => {
    meHandler({ name: 'Ada Lovelace', email: 'ada@example.com' })

    renderApp({ path: '/' })

    const block = (await screen.findByText('Ada Lovelace')).closest('p') as HTMLElement
    const separator = within(block).getByText('|')
    expect(separator).toHaveAttribute('aria-hidden', 'true')
  })

  it('AC-05: name y email con marcado HTML se muestran literalmente como texto, sin crear elementos', async () => {
    meHandler({ name: XSS, email: XSS })

    const { container } = renderApp({ path: '/' })

    const block = (await screen.findAllByText(XSS))[0]!.closest('p') as HTMLElement
    expect(block).toHaveTextContent(`${XSS} | ${XSS}`)
    expect(container.querySelector('img')).toBeNull()
    expect(document.body.querySelector('img')).toBeNull()
    expect(block.querySelector('a')).toBeNull()
  })

  it('AC-06: no muestra imagen, avatar ni foto de perfil', async () => {
    meHandler({ name: 'Ada Lovelace', email: 'ada@example.com' })

    const { container } = renderApp({ path: '/' })

    await screen.findByText('Ada Lovelace')
    expect(container.querySelector('img')).toBeNull()
    expect(screen.queryByRole('img')).not.toBeInTheDocument()
    expect(within(screen.getByRole('banner')).queryByRole('link')).not.toBeInTheDocument()
  })

  it('AC-07: si getMe falla (5xx) muestra "No se pudo cargar tu perfil" con "Reintentar", sin el message del servidor, y "Cerrar sesión" operativo', async () => {
    meHandler({ code: 'internal_error', message: 'detalle interno secreto' }, { status: 500 })

    renderApp({ path: '/' })

    expect(await screen.findByText('No se pudo cargar tu perfil')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Reintentar' })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Cerrar sesión' })).toBeEnabled()
    expect(document.body).not.toHaveTextContent('detalle interno secreto')
  })

  it('AC-07: un fallo de red también muestra el error con "Reintentar"', async () => {
    server.use(http.get(`${CONTRACT_BASE_URL}/me`, () => HttpResponse.error()))

    renderApp({ path: '/' })

    expect(await screen.findByText('No se pudo cargar tu perfil')).toBeInTheDocument()
  })

  it.each([
    ['sin name', { email: 'ada@example.com' }],
    ['name vacío', { name: '', email: 'ada@example.com' }],
    ['email vacío', { name: 'Ada', email: '' }],
  ])('AC-07: una respuesta 200 incompleta (%s) se trata como error', async (_name, body) => {
    meHandler(body)

    renderApp({ path: '/' })

    expect(await screen.findByText('No se pudo cargar tu perfil')).toBeInTheDocument()
  })

  it('AC-08: "Reintentar" vuelve a llamar a GET /me y muestra el estado de carga', async () => {
    const user = userEvent.setup()
    let attempts = 0
    let release!: () => void
    const gate = new Promise<void>((resolve) => (release = resolve))
    server.use(
      http.get(`${CONTRACT_BASE_URL}/me`, async () => {
        attempts += 1
        if (attempts === 1) return HttpResponse.json({ code: 'internal_error', message: 'x' }, { status: 500 })
        await gate
        return HttpResponse.json({ name: 'Ada Lovelace', email: 'ada@example.com' })
      }),
    )
    renderApp({ path: '/' })

    await user.click(await screen.findByRole('button', { name: 'Reintentar' }))

    expect(await screen.findByRole('status', { name: 'Cargando usuario' })).toBeInTheDocument()
    expect(screen.queryByText('No se pudo cargar tu perfil')).not.toBeInTheDocument()
    expect(attempts).toBe(2)
    release()
    expect(await screen.findByText('Ada Lovelace')).toBeInTheDocument()
  })

  it('AC-09: un 401 delega en la política ante 401 (JWT vigente: login con aviso) sin mostrar el error del header', async () => {
    server.use(contractResponse('getMe', { status: 401 }))

    renderApp({ path: '/' })

    expect(await screen.findByRole('alert')).toHaveTextContent('Tu sesión no es válida. Inicia sesión de nuevo.')
    expect(screen.queryByText('No se pudo cargar tu perfil')).not.toBeInTheDocument()
    expect(screen.queryByRole('banner')).not.toBeInTheDocument()
  })

  it('AC-09: un 401 con el JWT caducado delega en el re-login silencioso, sin mostrar el error del header', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 901_000)
    server.use(contractResponse('getMe', { status: 401 }))

    renderApp({ path: '/' })

    await waitFor(() => expect(redirectTo).toHaveBeenCalledTimes(1))
    expect(new URL(vi.mocked(redirectTo).mock.calls[0]![0]).searchParams.get('prompt')).toBe('none')
    expect(screen.queryByText('No se pudo cargar tu perfil')).not.toBeInTheDocument()
    vi.restoreAllMocks()
  })

  it('el contrato (ejemplo "usuario") se muestra tal cual', async () => {
    server.use(contractResponse('getMe', { example: 'usuario' }))

    renderApp({ path: '/' })

    await waitFor(() => expect(screen.getByRole('banner')).toHaveTextContent('Ada Lovelace | ada@example.com'))
  })
})
