import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createRef } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { Input } from '@libs'

describe('Input', () => {
  it('asocia la etiqueta con el campo', () => {
    render(<Input label="Título" />)

    expect(screen.getByLabelText('Título')).toBeInTheDocument()
  })

  it('propaga lo escrito mediante onChange', async () => {
    const onChange = vi.fn()
    render(<Input label="Título" onChange={onChange} />)

    await userEvent.type(screen.getByLabelText('Título'), 'ab')

    expect(onChange).toHaveBeenCalledTimes(2)
  })

  it('muestra el error como texto y marca el campo como inválido', () => {
    render(<Input label="Título" error="Es obligatorio" />)

    const input = screen.getByLabelText('Título')
    expect(input).toHaveAttribute('aria-invalid', 'true')
    const message = screen.getByText('Es obligatorio')
    expect(input).toHaveAccessibleDescription('Es obligatorio')
    expect(message).toHaveAttribute('role', 'alert')
  })

  it('sin error no marca aria-invalid ni descripción', () => {
    render(<Input label="Título" />)

    const input = screen.getByLabelText('Título')
    expect(input).not.toHaveAttribute('aria-invalid')
    expect(input).not.toHaveAttribute('aria-describedby')
  })

  it('un error con HTML se renderiza como texto, no como marcado (anti-XSS)', () => {
    const payload = '<img src=x onerror=alert(1)>'
    const { container } = render(<Input label="Título" error={payload} />)

    expect(screen.getByText(payload)).toBeInTheDocument()
    expect(container.querySelector('img')).toBeNull()
  })

  it('respeta un id explícito', () => {
    render(<Input label="Título" id="titulo" />)

    expect(screen.getByLabelText('Título')).toHaveAttribute('id', 'titulo')
  })
})

describe('Input (ref)', () => {
  it('entrega la ref del elemento para poder enfocarlo', () => {
    const ref = createRef<HTMLInputElement>()
    render(<Input label="Título" ref={ref} />)

    expect(ref.current).toBe(screen.getByLabelText('Título'))
  })
})
