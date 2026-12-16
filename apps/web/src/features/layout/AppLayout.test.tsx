import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { clearSession, setAccessToken } from '../auth/session'
import { contractHandlers } from '../../test/msw/contract-handlers'
import { server } from '../../test/msw/server'
import { renderApp } from '../../test/render-app'

vi.mock('../auth/navigation', () => ({ redirectTo: vi.fn() }))

describe('layout con header (layout-header.md AC-01, AC-15)', () => {
  beforeEach(() => {
    clearSession()
    server.use(...contractHandlers())
    setAccessToken('aaa.bbb.ccc', 900)
  })

  it('AC-01: con sesión muestra un header con el título "TO-DO List" y el botón "Cerrar sesión", y el contenido de la ruta debajo', async () => {
    renderApp({ path: '/' })

    const banner = await screen.findByRole('banner')
    expect(within(banner).getByRole('heading', { level: 1, name: 'TO-DO List' })).toBeInTheDocument()
    expect(within(banner).getByRole('button', { name: 'Cerrar sesión' })).toBeInTheDocument()
    const main = screen.getByRole('main')
    expect(banner.compareDocumentPosition(main) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('AC-01: el título es texto, no un enlace', async () => {
    renderApp({ path: '/' })

    const banner = await screen.findByRole('banner')
    expect(within(banner).queryByRole('link')).not.toBeInTheDocument()
  })

  it('AC-15: el botón "Cerrar sesión" se opera con teclado y su nombre accesible lo incluye', async () => {
    const user = userEvent.setup()
    renderApp({ path: '/' })
    const button = await screen.findByRole('button', { name: /Cerrar sesión/ })

    await user.tab()
    while (document.activeElement !== button && document.activeElement !== document.body) await user.tab()
    expect(button).toHaveFocus()
    await user.keyboard('{Enter}')

    expect(await screen.findByRole('dialog', { name: '¿Cerrar sesión?' })).toBeInTheDocument()
  })

  it('AC-15: el icono del botón es decorativo (aria-hidden) y no añade nombre', async () => {
    renderApp({ path: '/' })

    const button = await screen.findByRole('button', { name: 'Cerrar sesión' })
    const icon = button.querySelector('svg')
    expect(icon).not.toBeNull()
    expect(icon).toHaveAttribute('aria-hidden', 'true')
    expect(icon).not.toHaveAttribute('aria-label')
  })
})
