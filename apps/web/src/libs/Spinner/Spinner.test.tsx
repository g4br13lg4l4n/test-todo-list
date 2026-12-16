import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { Spinner } from '@libs'

describe('Spinner', () => {
  it('expone role="status" con etiqueta por defecto', () => {
    render(<Spinner />)

    expect(screen.getByRole('status', { name: 'Cargando' })).toBeInTheDocument()
  })

  it('admite una etiqueta propia', () => {
    render(<Spinner label="Iniciando sesión" />)

    expect(screen.getByRole('status', { name: 'Iniciando sesión' })).toBeInTheDocument()
  })
})
