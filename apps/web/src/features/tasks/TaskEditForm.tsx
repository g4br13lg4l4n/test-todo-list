import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import { Button, Input, Textarea } from '@libs'
import { FIELD_ERRORS, type TaskField } from './messages'
import { validateDescription, validateTitle } from './validation'

type FieldErrors = Partial<Record<TaskField, string>>

export interface EditSeed {
  title: string
  description: string
  errors?: FieldErrors
}

export interface EditSubmit {
  /** Lo que el usuario escribió, sin recortar (para reabrir la edición si falla). */
  raw: { title: string; description: string }
  /** Valores válidos y recortados. */
  valid: { title: string; description: string }
}

interface TaskEditFormProps {
  seed: EditSeed
  onSubmit: (values: EditSubmit) => void
  onCancel: () => void
}

/** Edición en línea de título y descripción (RF-05). Todo evento queda dentro: no alterna la tarea. */
export function TaskEditForm({ seed, onSubmit, onCancel }: TaskEditFormProps) {
  const [title, setTitle] = useState(seed.title)
  const [description, setDescription] = useState(seed.description)
  const [errors, setErrors] = useState<FieldErrors>(seed.errors ?? {})
  const titleRef = useRef<HTMLInputElement>(null)
  const descriptionRef = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    // Foco en "Título", o en el primer campo con error si se reabre tras un fallo.
    ;(seed.errors?.description && !seed.errors.title ? descriptionRef.current : titleRef.current)?.focus()
  }, [seed])

  const submit = (event: FormEvent) => {
    event.preventDefault()
    const validTitle = validateTitle(title)
    const validDescription = validateDescription(description)
    if (!validTitle.ok || !validDescription.ok) {
      setErrors({
        ...(validTitle.ok ? {} : { title: FIELD_ERRORS.title }),
        ...(validDescription.ok ? {} : { description: FIELD_ERRORS.description }),
      })
      ;(validTitle.ok ? descriptionRef.current : titleRef.current)?.focus()
      return
    }
    onSubmit({ raw: { title, description }, valid: { title: validTitle.value, description: validDescription.value } })
  }

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Escape') return
    event.stopPropagation()
    onCancel()
  }

  return (
    <div onClick={(event) => event.stopPropagation()} onKeyDown={onKeyDown} className="w-full cursor-default">
      <form onSubmit={submit} noValidate className="flex flex-col gap-3">
        <Input
          ref={titleRef}
          label="Título"
          value={title}
          onChange={(event) => {
            setTitle(event.target.value)
            if (errors.title && validateTitle(event.target.value).ok) setErrors(({ title: _removed, ...rest }) => rest) // eslint-disable-line @typescript-eslint/no-unused-vars
          }}
          {...(errors.title ? { error: errors.title } : {})}
        />
        <Textarea
          ref={descriptionRef}
          label="Descripción (opcional)"
          value={description}
          onChange={(event) => {
            setDescription(event.target.value)
            if (errors.description && validateDescription(event.target.value).ok) {
              setErrors(({ description: _removed, ...rest }) => rest) // eslint-disable-line @typescript-eslint/no-unused-vars
            }
          }}
          {...(errors.description ? { error: errors.description } : {})}
        />
        <div className="flex gap-2">
          <Button type="submit">Guardar</Button>
          <Button type="button" variant="secondary" onClick={onCancel}>
            Cancelar
          </Button>
        </div>
      </form>
    </div>
  )
}
