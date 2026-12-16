import { screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { renderApp } from '../test/render-app'

vi.mock('../features/auth/navigation', () => ({ redirectTo: vi.fn() }))

describe('App', () => {
  it('monta el router y el proveedor de TanStack Query: sin sesión, "/login" muestra el título', async () => {
    renderApp({ path: '/login' })

    expect(await screen.findByRole('heading', { name: 'TO-DO List' })).toBeInTheDocument()
  })
})
