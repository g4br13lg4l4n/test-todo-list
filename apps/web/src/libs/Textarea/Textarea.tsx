import { useId, type ComponentPropsWithRef } from 'react'

export interface TextareaProps extends ComponentPropsWithRef<'textarea'> {
  label: string
  /** Mensaje de validación; se muestra siempre como texto. */
  error?: string
}

export function Textarea({ label, error, id, rows = 3, className = '', ...rest }: TextareaProps) {
  const generatedId = useId()
  const fieldId = id ?? generatedId
  const errorId = `${fieldId}-error`

  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={fieldId} className="text-sm font-medium text-gray-900">
        {label}
      </label>
      <textarea
        {...rest}
        id={fieldId}
        rows={rows}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : undefined}
        className={`rounded-md border border-gray-300 px-3 py-2 text-sm ${className}`.trim()}
      />
      {error ? (
        <p id={errorId} role="alert" className="text-sm text-red-700">
          {error}
        </p>
      ) : null}
    </div>
  )
}
