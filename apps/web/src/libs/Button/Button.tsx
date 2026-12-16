import type { ButtonHTMLAttributes } from 'react'
import { Spinner } from '../Spinner/Spinner'

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary'
  /** Deshabilita el botón y muestra un spinner mientras dura la operación. */
  loading?: boolean
}

const base =
  'inline-flex items-center justify-center gap-2 rounded-md px-4 py-2 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-60'
const variants = {
  primary: 'bg-blue-600 text-white hover:bg-blue-700 focus-visible:outline-blue-600',
  secondary: 'border border-gray-300 bg-white text-gray-900 hover:bg-gray-50 focus-visible:outline-gray-500',
} as const

export function Button({
  variant = 'primary',
  loading = false,
  type = 'button',
  disabled,
  className = '',
  children,
  ...rest
}: ButtonProps) {
  return (
    <button
      {...rest}
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={`${base} ${variants[variant]} ${className}`.trim()}
    >
      {loading ? <Spinner /> : null}
      {children}
    </button>
  )
}
