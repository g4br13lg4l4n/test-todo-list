import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useRef, useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { Button, Modal } from '@libs'

// layout-header.md AC-16, AC-17, AC-18 y AC-20: el Modal es genérico y no conoce la sesión.

interface HarnessProps {
  role?: 'dialog' | 'alertdialog'
  onClose?: () => void
  withInitialFocus?: boolean
  initiallyOpen?: boolean
  title?: string
  description?: string
}

function Harness({ role, onClose, withInitialFocus = true, initiallyOpen = false, title, description }: HarnessProps) {
  const [open, setOpen] = useState(initiallyOpen)
  const cancelRef = useRef<HTMLButtonElement>(null)
  return (
    <div>
      <button type="button" onClick={() => setOpen(true)}>
        Abrir
      </button>
      <button type="button">Fondo</button>
      <Modal
        open={open}
        onClose={() => {
          onClose?.()
          setOpen(false)
        }}
        title={title ?? '¿Seguro?'}
        description={description ?? 'Esta acción no se puede deshacer.'}
        {...(role ? { role } : {})}
        {...(withInitialFocus ? { initialFocusRef: cancelRef } : {})}
        actions={
          <>
            <Button ref={cancelRef} variant="secondary" onClick={() => setOpen(false)}>
              Cancelar
            </Button>
            <Button>Aceptar</Button>
          </>
        }
      />
    </div>
  )
}

describe('Modal', () => {
  it('cerrado no renderiza nada', () => {
    render(<Harness />)

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('AC-16: abierto es un dialog modal con título como nombre accesible y descripción asociada', async () => {
    render(<Harness />)

    await userEvent.click(screen.getByRole('button', { name: 'Abrir' }))

    const dialog = screen.getByRole('dialog', { name: '¿Seguro?' })
    expect(dialog).toHaveAttribute('aria-modal', 'true')
    expect(dialog).toHaveAccessibleDescription('Esta acción no se puede deshacer.')
    expect(screen.getByRole('button', { name: 'Cancelar' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Aceptar' })).toBeInTheDocument()
  })

  it('admite role="alertdialog" por propiedad', async () => {
    render(<Harness role="alertdialog" />)

    await userEvent.click(screen.getByRole('button', { name: 'Abrir' }))

    expect(screen.getByRole('alertdialog', { name: '¿Seguro?' })).toHaveAttribute('aria-modal', 'true')
  })

  it('sin descripción no declara aria-describedby', () => {
    render(<Modal open onClose={() => {}} title="Solo título" />)

    expect(screen.getByRole('dialog')).not.toHaveAttribute('aria-describedby')
  })

  it('AC-17: el foco inicial va al elemento elegido por la propiedad', async () => {
    render(<Harness />)

    await userEvent.click(screen.getByRole('button', { name: 'Abrir' }))

    expect(screen.getByRole('button', { name: 'Cancelar' })).toHaveFocus()
  })

  it('AC-17: sin propiedad de foco inicial el foco va al primer elemento enfocable', async () => {
    render(<Harness withInitialFocus={false} />)

    await userEvent.click(screen.getByRole('button', { name: 'Abrir' }))

    expect(screen.getByRole('button', { name: 'Cancelar' })).toHaveFocus()
  })

  it('AC-17: sin elementos enfocables el foco va al propio diálogo', () => {
    render(<Modal open onClose={() => {}} title="Aviso" />)

    expect(screen.getByRole('dialog')).toHaveFocus()
  })

  it('AC-17: Tab y Shift+Tab mantienen el foco atrapado dentro del modal', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    await user.click(screen.getByRole('button', { name: 'Abrir' }))

    expect(screen.getByRole('button', { name: 'Cancelar' })).toHaveFocus()
    await user.tab()
    expect(screen.getByRole('button', { name: 'Aceptar' })).toHaveFocus()
    await user.tab()
    expect(screen.getByRole('button', { name: 'Cancelar' })).toHaveFocus()
    await user.tab({ shift: true })
    expect(screen.getByRole('button', { name: 'Aceptar' })).toHaveFocus()
  })

  it('AC-17: Tab con el foco en el diálogo (sin enfocables) no se escapa', async () => {
    const user = userEvent.setup()
    render(<Modal open onClose={() => {}} title="Aviso" />)

    await user.tab()

    expect(screen.getByRole('dialog')).toHaveFocus()
  })

  it('AC-17: el fondo queda inerte y oculto a lectores de pantalla mientras está abierto, y se restaura al cerrar', async () => {
    const user = userEvent.setup()
    const { container } = render(<Harness />)
    expect(container).not.toHaveAttribute('inert')

    await user.click(screen.getByRole('button', { name: 'Abrir' }))

    expect(container).toHaveAttribute('inert')
    expect(container).toHaveAttribute('aria-hidden', 'true')
    expect(screen.getByRole('dialog').closest('[inert]')).toBeNull()

    await user.click(screen.getByRole('button', { name: 'Cancelar' }))

    expect(container).not.toHaveAttribute('inert')
    expect(container).not.toHaveAttribute('aria-hidden')
  })

  it('restaura el valor previo de aria-hidden del fondo al cerrar', async () => {
    const user = userEvent.setup()
    const { container } = render(<Harness />)
    container.setAttribute('aria-hidden', 'false')

    await user.click(screen.getByRole('button', { name: 'Abrir' }))
    await user.click(screen.getByRole('button', { name: 'Cancelar' }))

    expect(container).toHaveAttribute('aria-hidden', 'false')
  })

  it('AC-18: Escape llama a onClose', async () => {
    const onClose = vi.fn()
    const user = userEvent.setup()
    render(<Harness onClose={onClose} />)
    await user.click(screen.getByRole('button', { name: 'Abrir' }))

    await user.keyboard('{Escape}')

    expect(onClose).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('otras teclas no cierran el modal', async () => {
    const onClose = vi.fn()
    const user = userEvent.setup()
    render(<Harness onClose={onClose} />)
    await user.click(screen.getByRole('button', { name: 'Abrir' }))

    await user.keyboard('a')

    expect(onClose).not.toHaveBeenCalled()
  })

  it('AC-18: click en el fondo llama a la misma función onClose', async () => {
    const onClose = vi.fn()
    const user = userEvent.setup()
    render(<Harness onClose={onClose} />)
    await user.click(screen.getByRole('button', { name: 'Abrir' }))

    await user.click(screen.getByRole('dialog').parentElement as HTMLElement)

    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('click dentro del diálogo no cierra el modal', async () => {
    const onClose = vi.fn()
    const user = userEvent.setup()
    render(<Harness onClose={onClose} />)
    await user.click(screen.getByRole('button', { name: 'Abrir' }))

    await user.click(screen.getByRole('dialog'))
    await user.click(screen.getByText('¿Seguro?'))

    expect(onClose).not.toHaveBeenCalled()
  })

  it('un arrastre que empieza dentro del diálogo y termina en el fondo no cierra el modal', async () => {
    const { fireEvent } = await import('@testing-library/react')
    const onClose = vi.fn()
    const user = userEvent.setup()
    render(<Harness onClose={onClose} />)
    await user.click(screen.getByRole('button', { name: 'Abrir' }))

    fireEvent.mouseDown(screen.getByRole('dialog'))
    fireEvent.click(screen.getByRole('dialog').parentElement as HTMLElement)

    expect(onClose).not.toHaveBeenCalled()
  })

  it('AC-18: al cerrar, el foco vuelve al elemento que abrió el modal', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    const opener = screen.getByRole('button', { name: 'Abrir' })
    await user.click(opener)
    expect(opener).not.toHaveFocus()

    await user.keyboard('{Escape}')

    expect(opener).toHaveFocus()
  })

  it('si el elemento que abrió el modal ya no existe, no falla al cerrar', async () => {
    const user = userEvent.setup()
    const { rerender } = render(<Modal open onClose={() => {}} title="Aviso" />)
    expect(screen.getByRole('dialog')).toBeInTheDocument()

    rerender(<Modal open={false} onClose={() => {}} title="Aviso" />)

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    await user.keyboard('{Escape}')
  })

  it('bloquea el desplazamiento del fondo mientras está abierto y lo restaura al cerrar', async () => {
    const user = userEvent.setup()
    document.body.style.overflow = 'scroll'
    render(<Harness />)

    await user.click(screen.getByRole('button', { name: 'Abrir' }))
    expect(document.body.style.overflow).toBe('hidden')

    await user.keyboard('{Escape}')
    expect(document.body.style.overflow).toBe('scroll')
    document.body.style.overflow = ''
  })

  it('se retira del DOM sin dejar rastro al desmontarse abierto', () => {
    const { unmount, container } = render(<Modal open onClose={() => {}} title="Aviso" />)
    expect(container).toHaveAttribute('inert')

    unmount()

    expect(document.body.style.overflow).toBe('')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('AC-20: título y descripción se muestran como texto, sin crear elementos', async () => {
    const payload = '<img src=x onerror=alert(1)>'
    render(<Harness initiallyOpen title={payload} description={payload} />)

    const dialog = screen.getByRole('dialog')
    expect(dialog.querySelector('img')).toBeNull()
    expect(dialog).toHaveTextContent(payload)
    expect(screen.getByRole('heading', { name: payload })).toBeInTheDocument()
  })

  it('AC-20: no depende de sesión, red ni almacenamiento (solo recibe props)', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    const user = userEvent.setup()
    render(<Harness />)

    await user.click(screen.getByRole('button', { name: 'Abrir' }))
    await user.keyboard('{Escape}')

    expect(fetchSpy).not.toHaveBeenCalled()
    expect(window.sessionStorage.length).toBe(0)
    fetchSpy.mockRestore()
  })
})
