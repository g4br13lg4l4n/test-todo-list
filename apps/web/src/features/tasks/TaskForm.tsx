import { useRef, useState, type ChangeEvent, type FormEvent } from 'react'
import { Button, Input, Textarea } from '@libs'
import { FIELD_ERRORS, type TaskField } from './messages'
import { fieldErrorsOf, useCreateTask } from './task-mutations'
import type { CreateVars } from './types'
import { validateDescription, validateTitle } from './validation'

export const TITLE_FIELD_ID = 'new-task-title'

type FieldErrors = Partial<Record<TaskField, string>>

let tempSequence = 0
const nextTempId = () => `temp-${(tempSequence += 1)}`

/** Formulario de alta (RF-04): siempre visible; la tarea aparece al instante y se revierte si el servidor la rechaza. */
export function TaskForm() {
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [errors, setErrors] = useState<FieldErrors>({})
  const [announcement, setAnnouncement] = useState({ count: 0, text: '' })
  const titleRef = useRef<HTMLInputElement>(null)
  const descriptionRef = useRef<HTMLTextAreaElement>(null)
  // Lo escrito en este instante, para no pisarlo al recuperar el envío fallido (lo lee una devolución de llamada, no el render).
  const current = useRef({ title: '', description: '' })

  const write = (next: { title: string; description: string }) => {
    current.current = next
    setTitle(next.title)
    setDescription(next.description)
  }

  const create = useCreateTask({
    // Un `key` nuevo por éxito: dos altas seguidas se vuelven a anunciar.
    onCreated: () => setAnnouncement(({ count }) => ({ count: count + 1, text: 'Tarea creada' })),
    onRejected: (vars: CreateVars, error) => {
      // Si el usuario ya escribió otra cosa, no se pisa (AC-19) y el fallo se explica en la región de avisos.
      if (current.current.title !== '' || current.current.description !== '') return false
      write({ title: vars.title, description: vars.description ?? '' })
      const fields = fieldErrorsOf(error)
      if (!fields) return false
      setErrors(Object.fromEntries(fields.map((field) => [field, FIELD_ERRORS[field]])))
      // El foco va al primer campo con error, tras pintar los valores recuperados.
      queueMicrotask(() => (fields.includes('title') ? titleRef.current : descriptionRef.current)?.focus())
      return true
    },
  })

  const onTitleChange = (event: ChangeEvent<HTMLInputElement>) => {
    const value = event.target.value
    write({ ...current.current, title: value })
    if (errors.title && validateTitle(value).ok) setErrors(({ title: _removed, ...rest }) => rest) // eslint-disable-line @typescript-eslint/no-unused-vars
  }

  const onDescriptionChange = (event: ChangeEvent<HTMLTextAreaElement>) => {
    const value = event.target.value
    write({ ...current.current, description: value })
    if (errors.description && validateDescription(value).ok) setErrors(({ description: _removed, ...rest }) => rest) // eslint-disable-line @typescript-eslint/no-unused-vars
  }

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
    setErrors({})
    setAnnouncement(({ count }) => ({ count, text: '' }))
    write({ title: '', description: '' })
    titleRef.current?.focus()
    create.mutate({
      tempId: nextTempId(),
      title: validTitle.value,
      ...(validDescription.value ? { description: validDescription.value } : {}),
    })
  }

  return (
    <form onSubmit={submit} noValidate className="mb-6 flex flex-col gap-3 rounded-lg border border-gray-200 bg-white p-4">
      <Input
        ref={titleRef}
        id={TITLE_FIELD_ID}
        label="Título"
        value={title}
        onChange={onTitleChange}
        {...(errors.title ? { error: errors.title } : {})}
      />
      <Textarea
        ref={descriptionRef}
        label="Descripción (opcional)"
        value={description}
        onChange={onDescriptionChange}
        {...(errors.description ? { error: errors.description } : {})}
      />
      <div>
        <Button type="submit">Agregar tarea</Button>
      </div>
      <p key={announcement.count} role="status" className="sr-only">
        {announcement.text}
      </p>
    </form>
  )
}
