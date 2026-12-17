import { faCircleCheck, faPen, faTrash } from '@fortawesome/free-solid-svg-icons'
import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useId, useRef, useState, type MouseEvent } from 'react'
import { Button, Icon, Modal } from '@libs'
import { FIELD_ERRORS } from './messages'
import { TaskEditForm, type EditSeed, type EditSubmit } from './TaskEditForm'
import { fieldErrorsOf, hasPendingOperation, useDeleteTask, useUpdateTask } from './task-mutations'
import { formatCreatedAt } from './format-date'
import type { DisplayTask, UpdateTaskBody } from './types'

interface TaskItemProps {
  task: DisplayTask
  /** La lista lo avisa de que esta tarea se está eliminando (para mover el foco cuando salga). */
  onDeleting: (id: string) => void
}

const stop = (event: MouseEvent) => event.stopPropagation()

/** Una tarea de la lista: alternar con click (RF-07), editar en línea (RF-05) y eliminar con confirmación (RF-06). */
export function TaskItem({ task, onDeleting }: TaskItemProps) {
  const queryClient = useQueryClient()
  const titleId = useId()
  const [edit, setEdit] = useState<EditSeed | null>(null)
  const [confirming, setConfirming] = useState(false)
  const editButtonRef = useRef<HTMLButtonElement>(null)
  const cancelDeleteRef = useRef<HTMLButtonElement>(null)
  const refocusEdit = useRef(false)
  const lastEdit = useRef<EditSubmit['raw']>({ title: '', description: '' })
  const busy = task.status !== 'idle'

  const update = useUpdateTask((vars, error) => {
    // Solo la edición reabre el formulario con lo escrito; alternar no tiene nada que recuperar.
    if (vars.patch.completed !== undefined) return false
    const fields = fieldErrorsOf(error)
    setEdit({
      ...lastEdit.current,
      ...(fields ? { errors: Object.fromEntries(fields.map((field) => [field, FIELD_ERRORS[field]])) } : {}),
    })
    return fields !== null
  })
  const remove = useDeleteTask()

  useEffect(() => {
    if (edit === null && refocusEdit.current) {
      refocusEdit.current = false
      editButtonRef.current?.focus()
    }
  }, [edit])

  const toggle = () => {
    // El estado optimista aún puede no haberse pintado: la caché de mutaciones es la fuente de verdad.
    if (edit !== null || confirming || task.id === null || busy || hasPendingOperation(queryClient, task.id)) return
    update.mutate({ id: task.id, patch: { completed: !task.completed } })
  }

  const closeEdit = () => {
    refocusEdit.current = true
    setEdit(null)
  }

  const save = ({ raw, valid }: EditSubmit) => {
    if (task.id === null || busy || hasPendingOperation(queryClient, task.id)) return
    const patch: UpdateTaskBody = {}
    if (valid.title !== task.title.trim()) patch.title = valid.title
    if (valid.description !== (task.description ?? '').trim()) patch.description = valid.description === '' ? null : valid.description
    closeEdit()
    if (Object.keys(patch).length === 0) return
    lastEdit.current = raw
    update.mutate({ id: task.id, patch })
  }

  const openEdit = (event: MouseEvent) => {
    event.stopPropagation()
    if (task.id === null || busy || hasPendingOperation(queryClient, task.id)) return
    setEdit({ title: task.title, description: task.description ?? '' })
  }

  const openDelete = (event: MouseEvent) => {
    event.stopPropagation()
    if (task.id === null || busy || hasPendingOperation(queryClient, task.id)) return
    setConfirming(true)
  }

  const confirmDelete = () => {
    if (task.id === null) return
    setConfirming(false)
    onDeleting(task.id)
    remove.mutate({ id: task.id })
  }

  const created = task.createdAt ? formatCreatedAt(task.createdAt) : null

  return (
    <li
      aria-busy={busy || undefined}
      onClick={toggle}
      className={`flex items-start gap-3 rounded-lg border border-gray-200 bg-white px-4 py-3 ${
        edit ? '' : 'cursor-pointer hover:bg-gray-50'
      } ${busy ? 'opacity-70' : ''}`}
    >
      {edit ? (
        <TaskEditForm seed={edit} onSubmit={save} onCancel={closeEdit} />
      ) : (
        <>
          <button
            type="button"
            role="checkbox"
            aria-checked={task.completed}
            aria-labelledby={titleId}
            aria-disabled={task.id === null || busy || undefined}
            className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
          >
            {task.completed ? (
              <Icon icon={faCircleCheck} className="size-5 text-green-700" />
            ) : (
              <span aria-hidden="true" className="size-5 rounded-full border-2 border-gray-400" />
            )}
          </button>
          <div className="min-w-0 flex-1">
            <p id={titleId} className={`font-medium break-words ${task.completed ? 'text-gray-500 line-through' : 'text-gray-900'}`}>
              {task.title}
            </p>
            {task.description ? <p className="mt-1 text-sm break-words whitespace-pre-wrap text-gray-600">{task.description}</p> : null}
            {task.status === 'creating' ? (
              <p className="mt-1 text-xs text-gray-600">Guardando…</p>
            ) : created ? (
              <p className="mt-1 text-xs text-gray-600">
                <time dateTime={task.createdAt ?? undefined}>
                  {created.date} {created.time}
                </time>
                {task.id !== null ? (
                  <span title="Identificador de la tarea" className="ml-2 break-all select-text">
                    ID: {task.id}
                  </span>
                ) : null}
              </p>
            ) : null}
          </div>
          <div className="flex shrink-0 gap-2">
            <Button
              ref={editButtonRef}
              variant="secondary"
              aria-label={`Editar tarea: ${task.title}`}
              aria-disabled={busy || undefined}
              onClick={openEdit}
            >
              <Icon icon={faPen} />
            </Button>
            <Button
              variant="secondary"
              aria-label={`Eliminar tarea: ${task.title}`}
              aria-disabled={busy || undefined}
              data-delete-for={task.id ?? undefined}
              onClick={openDelete}
            >
              <Icon icon={faTrash} />
            </Button>
          </div>
        </>
      )}
      {/* El diálogo es un portal, pero sus eventos suben por el árbol de React hasta el <li>: aquí se frenan. */}
      <span className="contents" onClick={stop}>
        <Modal
          open={confirming}
          role="alertdialog"
          onClose={() => setConfirming(false)}
          title={`¿Eliminar "${task.title}"?`}
          description="Esta acción no se puede deshacer"
          initialFocusRef={cancelDeleteRef}
          actions={
            <>
              <Button ref={cancelDeleteRef} variant="secondary" onClick={() => setConfirming(false)}>
                Cancelar
              </Button>
              <Button onClick={confirmDelete}>Eliminar</Button>
            </>
          }
        />
      </span>
    </li>
  )
}
