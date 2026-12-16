import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { Button } from '@libs'

describe('Button', () => {
  it('muestra su contenido como texto y es type="button" por defecto', () => {
    render(<Button>Guardar</Button>)

    const button = screen.getByRole('button', { name: 'Guardar' })
    expect(button).toHaveAttribute('type', 'button')
  })

  it('permite type="submit"', () => {
    render(<Button type="submit">Enviar</Button>)

    expect(screen.getByRole('button', { name: 'Enviar' })).toHaveAttribute('type', 'submit')
  })

  it('llama a onClick al pulsar', async () => {
    const onClick = vi.fn()
    render(<Button onClick={onClick}>Pulsar</Button>)

    await userEvent.click(screen.getByRole('button', { name: 'Pulsar' }))

    expect(onClick).toHaveBeenCalledTimes(1)
  })

  it('deshabilitado no llama a onClick', async () => {
    const onClick = vi.fn()
    render(
      <Button disabled onClick={onClick}>
        Pulsar
      </Button>,
    )

    await userEvent.click(screen.getByRole('button', { name: 'Pulsar' }))

    expect(onClick).not.toHaveBeenCalled()
  })

  it('en carga queda deshabilitado, aria-busy y muestra un spinner accesible', () => {
    render(<Button loading>Entrar</Button>)

    const button = screen.getByRole('button', { name: /Entrar/ })
    expect(button).toBeDisabled()
    expect(button).toHaveAttribute('aria-busy', 'true')
    expect(screen.getByRole('status')).toBeInTheDocument()
  })

  it('aplica la variante secundaria sin perder la clase base', () => {
    render(<Button variant="secondary">Cancelar</Button>)

    const button = screen.getByRole('button', { name: 'Cancelar' })
    expect(button.className).toContain('border')
  })
})
