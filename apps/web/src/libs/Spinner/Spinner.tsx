export interface SpinnerProps {
  /** Texto accesible; por defecto "Cargando". */
  label?: string
  className?: string
}

export function Spinner({ label = 'Cargando', className = '' }: SpinnerProps) {
  return (
    <span role="status" aria-label={label} className={`inline-flex ${className}`.trim()}>
      <span
        aria-hidden="true"
        className="size-4 animate-spin rounded-full border-2 border-current border-t-transparent"
      />
    </span>
  )
}
