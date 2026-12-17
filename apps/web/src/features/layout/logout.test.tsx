import { readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http } from 'msw'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { isLoggedOut, markLoggedOut } from '../../security/browser-storage'
import { clearSession, getAccessToken, setAccessToken } from '../auth/session'
import { redirectTo } from '../auth/navigation'
import { CONTRACT_BASE_URL, contractHandlers } from '../../test/msw/contract-handlers'
import { server } from '../../test/msw/server'
import { renderApp } from '../../test/render-app'

vi.mock('../auth/navigation', () => ({ redirectTo: vi.fn() }))

const JWT = 'aaa.bbb.ccc'

async function openModal() {
  const user = userEvent.setup()
  const app = renderApp({ path: '/' })
  await screen.findByText('Ada Lovelace')
  const opener = screen.getByRole('button', { name: 'Cerrar sesión' })
  await user.click(opener)
  const dialog = await screen.findByRole('dialog', { name: '¿Cerrar sesión?' })
  return { user, dialog, opener, ...app }
}

function requestsDuring() {
  const urls: string[] = []
  const listener = ({ request }: { request: Request }) => urls.push(`${request.method} ${new URL(request.url).pathname}`)
  server.events.on('request:start', listener)
  return { urls, stop: () => server.events.removeListener('request:start', listener) }
}

describe('cerrar sesión con confirmación (layout-header.md AC-10..AC-20)', () => {
  beforeEach(() => {
    clearSession()
    vi.mocked(redirectTo).mockReset()
    server.use(...contractHandlers())
    setAccessToken(JWT, 900)
  })

  it('AC-10: pulsar "Cerrar sesión" abre el modal sin cambiar la sesión ni emitir peticiones', async () => {
    const user = userEvent.setup()
    const { queryClient } = renderApp({ path: '/' })
    await screen.findByText('Ada Lovelace')
    const cachedBefore = queryClient.getQueryCache().getAll().length
    const requests = requestsDuring()

    await user.click(screen.getByRole('button', { name: 'Cerrar sesión' }))

    expect(await screen.findByRole('dialog')).toBeInTheDocument()
    expect(getAccessToken()).toBe(JWT)
    expect(isLoggedOut()).toBe(false)
    expect(queryClient.getQueryCache().getAll()).toHaveLength(cachedBefore)
    expect(requests.urls).toEqual([])
    requests.stop()
  })

  it('AC-16: el modal tiene role="dialog", aria-modal, título "¿Cerrar sesión?", descripción asociada y los botones "Cancelar" y "Cerrar sesión"', async () => {
    const { dialog } = await openModal()

    expect(dialog).toHaveAttribute('aria-modal', 'true')
    expect(dialog).toHaveAccessibleName('¿Cerrar sesión?')
    expect(dialog).toHaveAccessibleDescription(
      'Se cerrará tu sesión y tendrás que volver a iniciar sesión con Google para entrar de nuevo.',
    )
    expect(within(dialog).getByRole('button', { name: 'Cancelar' })).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Cerrar sesión' })).toBeInTheDocument()
  })

  it('AC-17: el foco inicial está en "Cancelar" y el contenido de fondo queda inerte', async () => {
    const { dialog } = await openModal()

    expect(within(dialog).getByRole('button', { name: 'Cancelar' })).toHaveFocus()
    expect(screen.getByRole('banner', { hidden: true }).closest('[inert]')).not.toBeNull()
  })

  it('AC-18: "Cancelar" cierra el modal sin cambiar nada y devuelve el foco al botón del header', async () => {
    const { user, dialog, opener, queryClient } = await openModal()
    const cached = queryClient.getQueryCache().getAll().length
    const requests = requestsDuring()

    await user.click(within(dialog).getByRole('button', { name: 'Cancelar' }))

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(opener).toHaveFocus()
    expect(getAccessToken()).toBe(JWT)
    expect(isLoggedOut()).toBe(false)
    expect(queryClient.getQueryCache().getAll()).toHaveLength(cached)
    expect(requests.urls).toEqual([])
    requests.stop()
  })

  it('AC-18: Escape cierra el modal sin cambiar nada y devuelve el foco al botón del header', async () => {
    const { user, opener } = await openModal()

    await user.keyboard('{Escape}')

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(opener).toHaveFocus()
    expect(getAccessToken()).toBe(JWT)
    expect(isLoggedOut()).toBe(false)
  })

  it('AC-18: un click fuera del modal lo cierra sin cambiar nada y devuelve el foco al botón del header', async () => {
    const { user, dialog, opener } = await openModal()

    await user.click(dialog.parentElement as HTMLElement)

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(opener).toHaveFocus()
    expect(getAccessToken()).toBe(JWT)
    expect(isLoggedOut()).toBe(false)
  })

  it('AC-19: confirmar descarta el JWT, marca el logout, cierra el modal y muestra /login', async () => {
    const { user, dialog, history } = await openModal()

    await user.click(within(dialog).getByRole('button', { name: 'Cerrar sesión' }))

    await waitFor(() => expect(history.location.pathname).toBe('/login'))
    expect(getAccessToken()).toBeNull()
    expect(isLoggedOut()).toBe(true)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(await screen.findByRole('button', { name: 'Iniciar sesión con Google' })).toBeInTheDocument()
    expect(screen.queryByRole('banner')).not.toBeInTheDocument()
    expect(redirectTo).not.toHaveBeenCalled()
  })

  it('AC-11: confirmar no emite ninguna petición de red', async () => {
    const { user, dialog } = await openModal()
    const requests = requestsDuring()

    await user.click(within(dialog).getByRole('button', { name: 'Cerrar sesión' }))
    await screen.findByRole('button', { name: 'Iniciar sesión con Google' })
    await new Promise((resolve) => setTimeout(resolve, 50))

    expect(requests.urls).toEqual([])
    requests.stop()
  })

  it('AC-12: confirmar cancela las consultas en curso y vacía la caché de TanStack Query', async () => {
    const user = userEvent.setup()
    server.use(http.get(`${CONTRACT_BASE_URL}/tasks`, () => new Promise(() => {})))
    const { queryClient } = renderApp({ path: '/' })
    await screen.findByText('Ada Lovelace')
    queryClient.setQueryData(['tasks'], {
      pages: [{ items: [{ id: 'x', title: 'privada', completed: false, createdAt: '2026-12-16T09:00:00Z', updatedAt: '2026-12-16T09:00:00Z' }] }],
      pageParams: [undefined],
    })
    void queryClient.fetchQuery({
      queryKey: ['en-curso'],
      queryFn: ({ signal }) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('cancelada')))),
    }).catch(() => {})
    // El listado de tareas de la pantalla principal sigue en vuelo, además de la consulta de la prueba.
    expect(queryClient.isFetching()).toBe(2)
    await user.click(screen.getByRole('button', { name: 'Cerrar sesión' }))

    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Cerrar sesión' }))

    await waitFor(() => expect(queryClient.getQueryCache().getAll()).toHaveLength(0))
    expect(queryClient.isFetching()).toBe(0)
    expect(queryClient.getQueryData(['tasks'])).toBeUndefined()
    expect(queryClient.getQueryData(['me'])).toBeUndefined()
  })

  it('AC-13: confirmar navega a /login sustituyendo la entrada del historial ("Atrás" no muestra contenido protegido)', async () => {
    const { user, dialog, history } = await openModal()

    await user.click(within(dialog).getByRole('button', { name: 'Cerrar sesión' }))

    await waitFor(() => expect(history.location.pathname).toBe('/login'))
    expect(history.length).toBe(1)
    expect(history.canGoBack()).toBe(false)
  })

  it('AC-14: tras cerrar sesión, recargar muestra el login sin intentar el re-login silencioso', async () => {
    const { user, dialog, unmount } = await openModal()
    await user.click(within(dialog).getByRole('button', { name: 'Cerrar sesión' }))
    await screen.findByRole('button', { name: 'Iniciar sesión con Google' })
    unmount()

    // Recarga: se pierde la memoria, `sessionStorage` (la marca de logout) sobrevive.
    clearSession()
    renderApp({ path: '/' })

    expect(await screen.findByRole('button', { name: 'Iniciar sesión con Google' })).toBeInTheDocument()
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(redirectTo).not.toHaveBeenCalled()
  })

  it('AC-14: la marca de logout previa también evita el re-login al arrancar', async () => {
    clearSession()
    markLoggedOut()

    renderApp({ path: '/' })

    expect(await screen.findByRole('button', { name: 'Iniciar sesión con Google' })).toBeInTheDocument()
    expect(redirectTo).not.toHaveBeenCalled()
  })

  it('AC-20: el modal se construye con el Modal de @libs y la lógica de sesión vive en src/features', () => {
    const here = dirname(fileURLToPath(import.meta.url))
    const control = readFileSync(join(here, 'LogoutControl.tsx'), 'utf8')
    expect(control).toMatch(/import\s*\{[^}]*\bModal\b[^}]*\}\s*from\s*'@libs'/)
    expect(control).not.toMatch(/role=["']a?l?e?r?t?dialog["']|aria-modal/)

    const libsModal = readFileSync(resolve(here, '../../libs/Modal/Modal.tsx'), 'utf8')
    expect(libsModal).not.toMatch(/features|session|browser-storage|fetch|localStorage|sessionStorage|markLoggedOut|queryClient/)

    const walk = (dir: string): string[] =>
      readdirSync(dir).flatMap((name) => (statSync(join(dir, name)).isDirectory() ? walk(join(dir, name)) : [join(dir, name)]))
    const libsFiles = walk(resolve(here, '../../libs')).filter((file) => /\.tsx?$/.test(file) && !/\.test\./.test(file))
    for (const file of libsFiles) expect(readFileSync(file, 'utf8'), file).not.toMatch(/browser-storage|features\/|markLoggedOut/)
  })
})
