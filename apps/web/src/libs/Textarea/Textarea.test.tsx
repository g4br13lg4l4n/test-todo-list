import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createRef } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { Textarea } from '@libs'

describe('Textarea', () => {
  it('asocia la etiqueta con el área de texto', () => {
    render(<Textarea label="Descripción (opcional)" />)

    expect(screen.getByLabelText('Descripción (opcional)').tagName).toBe('TEXTAREA')
  })

  it('propaga lo escrito mediante onChange', async () => {
    const onChange = vi.fn()
    render(<Textarea label="Descripción" onChange={onChange} />)

    await userEvent.type(screen.getByLabelText('Descripción'), 'ab')

    expect(onChange).toHaveBeenCalledTimes(2)
  })

  it('muestra el error como texto asociado al campo (aria-invalid y aria-describedby)', () => {
    render(<Textarea label="Descripción" error="Es demasiado larga" />)

    const field = screen.getByLabelText('Descripción')
    expect(field).toHaveAttribute('aria-invalid', 'true')
    expect(field).toHaveAccessibleDescription('Es demasiado larga')
    expect(screen.getByText('Es demasiado larga')).toHaveAttribute('role', 'alert')
  })

  it('sin error no marca aria-invalid ni descripción', () => {
    render(<Textarea label="Descripción" />)

    const field = screen.getByLabelText('Descripción')
    expect(field).not.toHaveAttribute('aria-invalid')
    expect(field).not.toHaveAttribute('aria-describedby')
  })

  it('un error con HTML se renderiza como texto, no como marcado (anti-XSS)', () => {
    const payload = '<img src=x onerror=alert(1)>'
    const { container } = render(<Textarea label="Descripción" error={payload} />)

    expect(screen.getByText(payload)).toBeInTheDocument()
    expect(container.querySelector('img')).toBeNull()
  })

  it('respeta un id explícito, las filas y entrega la ref', () => {
    const ref = createRef<HTMLTextAreaElement>()
    render(<Textarea label="Descripción" id="descripcion" rows={5} ref={ref} />)

    const field = screen.getByLabelText('Descripción')
    expect(field).toHaveAttribute('id', 'descripcion')
    expect(field).toHaveAttribute('rows', '5')
    expect(ref.current).toBe(field)
  })

  it('por defecto tiene 3 filas', () => {
    render(<Textarea label="Descripción" />)

    expect(screen.getByLabelText('Descripción')).toHaveAttribute('rows', '3')
  })
})
