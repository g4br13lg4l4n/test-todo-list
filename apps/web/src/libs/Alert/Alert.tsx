import type { ReactNode } from 'react'

export interface AlertProps {
  /** `error` se anuncia como alerta (`role="alert"`); `info` como estado (`role="status"`). */
  variant: 'error' | 'info'
  /** Contenido; siempre texto. */
  children: ReactNode
  /** Si se da, aparece un botón de cierre que la llama. */
  onClose?: () => void
  /** Nombre accesible del botón de cierre. */
  closeLabel?: string
}

const variants = {
  error: 'border-red-300 bg-red-50 text-red-800',
  info: 'border-blue-300 bg-blue-50 text-blue-900',
} as const

/** Aviso en línea, sin lógica de negocio: el llamador decide cuándo mostrarlo y cuándo cerrarlo. */
export function Alert({ variant, children, onClose, closeLabel = 'Cerrar' }: AlertProps) {
  return (
    <div
      role={variant === 'error' ? 'alert' : 'status'}
      className={`flex items-start justify-between gap-3 rounded-md border px-3 py-2 text-sm ${variants[variant]}`}
    >
      <p className="min-w-0 break-words">{children}</p>
      {onClose ? (
        <button
          type="button"
          onClick={onClose}
          className="shrink-0 rounded px-1 text-sm font-medium underline focus-visible:outline-2 focus-visible:outline-offset-2"
        >
          {closeLabel}
        </button>
      ) : null}
    </div>
  )
}
