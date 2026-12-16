import { useEffect, useId, useRef, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'

export interface ModalProps {
  open: boolean
  /** Escape y el click en el fondo llaman a esta misma función. El modal no se cierra solo. */
  onClose: () => void
  /** Nombre accesible del diálogo. Siempre texto. */
  title: string
  /** Descripción asociada por `aria-describedby`. Siempre texto. */
  description?: string
  /** `alertdialog` para confirmaciones destructivas. */
  role?: 'dialog' | 'alertdialog'
  /** Elemento que recibe el foco al abrir; por defecto, el primer elemento enfocable. */
  initialFocusRef?: RefObject<HTMLElement | null>
  /** Botones u otros controles del pie. */
  actions?: ReactNode
}

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

/**
 * Diálogo modal accesible, sin lógica de negocio ni dependencias externas: foco inicial y atrapado,
 * fondo inerte, cierre con Escape o click fuera, devolución del foco y bloqueo del scroll.
 */
export function Modal({ open, onClose, title, description, role = 'dialog', initialFocusRef, actions }: ModalProps) {
  const titleId = useId()
  const descriptionId = useId()
  const backdropRef = useRef<HTMLDivElement>(null)
  const dialogRef = useRef<HTMLDivElement>(null)
  const onCloseRef = useRef(onClose)
  const initialFocusRefRef = useRef(initialFocusRef)
  const pressStartedOnBackdrop = useRef(false)

  useEffect(() => {
    onCloseRef.current = onClose
    initialFocusRefRef.current = initialFocusRef
  })

  useEffect(() => {
    const backdrop = backdropRef.current
    const dialog = dialogRef.current
    if (!open || !backdrop || !dialog) return

    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null

    // Fondo inerte: no operable por teclado ni visible para lectores de pantalla.
    const restoreBackground = Array.from(document.body.children)
      .filter((element) => element !== backdrop)
      .map((element) => {
        const previousAriaHidden = element.getAttribute('aria-hidden')
        const hadInert = element.hasAttribute('inert')
        element.setAttribute('inert', '')
        element.setAttribute('aria-hidden', 'true')
        return () => {
          if (!hadInert) element.removeAttribute('inert')
          if (previousAriaHidden === null) element.removeAttribute('aria-hidden')
          else element.setAttribute('aria-hidden', previousAriaHidden)
        }
      })

    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'

    const focusables = () => Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE))
    const initial = initialFocusRefRef.current?.current ?? focusables()[0] ?? dialog
    initial.focus()

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onCloseRef.current()
        return
      }
      if (event.key !== 'Tab') return
      const items = focusables()
      const first = items[0]
      const last = items[items.length - 1]
      if (!first || !last) {
        event.preventDefault()
        dialog.focus()
        return
      }
      const active = document.activeElement
      if (!dialog.contains(active)) {
        event.preventDefault()
        first.focus()
      } else if (event.shiftKey && (active === first || active === dialog)) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && active === last) {
        event.preventDefault()
        first.focus()
      }
    }
    document.addEventListener('keydown', onKeyDown)

    return () => {
      document.removeEventListener('keydown', onKeyDown)
      document.body.style.overflow = previousOverflow
      restoreBackground.forEach((restore) => restore())
      if (opener?.isConnected) opener.focus()
    }
  }, [open])

  if (!open) return null

  return createPortal(
    <div
      ref={backdropRef}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      onMouseDown={(event) => {
        pressStartedOnBackdrop.current = event.target === event.currentTarget
      }}
      onClick={(event) => {
        // Solo cuenta si el click empezó y terminó en el fondo (no un arrastre desde el diálogo).
        if (event.target === event.currentTarget && pressStartedOnBackdrop.current) onClose()
        pressStartedOnBackdrop.current = false
      }}
    >
      <div
        ref={dialogRef}
        role={role}
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descriptionId : undefined}
        tabIndex={-1}
        className="w-full max-w-md rounded-lg bg-white p-6 shadow-xl focus:outline-none"
      >
        <h2 id={titleId} className="text-lg font-semibold break-words text-gray-900">
          {title}
        </h2>
        {description ? (
          <p id={descriptionId} className="mt-2 text-sm break-words text-gray-600">
            {description}
          </p>
        ) : null}
        {actions ? <div className="mt-6 flex justify-end gap-3">{actions}</div> : null}
      </div>
    </div>,
    document.body,
  )
}
