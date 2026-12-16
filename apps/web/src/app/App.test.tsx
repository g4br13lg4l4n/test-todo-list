import { render, screen } from '@testing-library/react'
import { createMemoryHistory } from '@tanstack/react-router'
import { describe, expect, it } from 'vitest'
import { App } from './App'

describe('App (base técnica, sin comportamiento de producto)', () => {
  it('monta el router y el proveedor de TanStack Query en "/"', async () => {
    render(<App history={createMemoryHistory({ initialEntries: ['/'] })} />)

    expect(await screen.findByRole('heading', { name: 'TO-DO List' })).toBeInTheDocument()
  })
})
