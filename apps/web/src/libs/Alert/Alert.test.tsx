import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { Alert } from '@libs'

describe('Alert', () => {
  it('el error se anuncia con role="alert"', () => {
    render(<Alert variant="error">Algo falló</Alert>)

    expect(screen.getByRole('alert')).toHaveTextContent('Algo falló')
  })

  it('el aviso informativo se anuncia con role="status", sin alerta', () => {
    render(<Alert variant="info">La tarea ya no existe.</Alert>)

    expect(screen.getByRole('status')).toHaveTextContent('La tarea ya no existe.')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('sin onClose no muestra el botón de cierre', () => {
    render(<Alert variant="error">Algo falló</Alert>)

    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it('con onClose muestra el botón con la etiqueta dada y lo llama al pulsarlo', async () => {
    const onClose = vi.fn()
    render(
      <Alert variant="error" onClose={onClose} closeLabel="Cerrar aviso">
        Algo falló
      </Alert>,
    )

    await userEvent.click(screen.getByRole('button', { name: 'Cerrar aviso' }))

    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('el botón de cierre usa "Cerrar" si no se da etiqueta', () => {
    render(
      <Alert variant="info" onClose={() => {}}>
        Hola
      </Alert>,
    )

    expect(screen.getByRole('button', { name: 'Cerrar' })).toBeInTheDocument()
  })

  it('el contenido con HTML se renderiza como texto (anti-XSS)', () => {
    const payload = '<img src=x onerror=alert(1)>'
    const { container } = render(<Alert variant="error">{payload}</Alert>)

    expect(screen.getByText(payload)).toBeInTheDocument()
    expect(container.querySelector('img')).toBeNull()
  })
})
