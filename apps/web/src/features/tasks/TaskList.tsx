import { useEffect, useRef } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Button, Spinner } from '@libs'
import { TITLE_FIELD_ID } from './TaskForm'
import { TaskItem } from './TaskItem'
import { taskErrorMessage } from './messages'
import { hasPendingOperation, isUnauthorized } from './task-mutations'
import { useDisplayTasks } from './use-display-tasks'

/** Listado (RF-03): carga, vacío, error con reintento y la lista en el orden de la API. */
export function TaskList() {
  const { query, tasks } = useDisplayTasks()
  const queryClient = useQueryClient()
  const listRef = useRef<HTMLUListElement>(null)
  // Tarea que se está eliminando y vecina a la que irá el foco cuando salga de la lista.
  const removal = useRef<{ id: string; next: string | null } | null>(null)

  const onDeleting = (id: string) => {
    const index = tasks.findIndex((task) => task.id === id)
    if (index === -1) return
    const neighbours = [...tasks.slice(index + 1), ...tasks.slice(0, index).reverse()]
    removal.current = { id, next: neighbours.find((task) => task.id !== null && task.status === 'idle')?.id ?? null }
  }

  useEffect(() => {
    const pending = removal.current
    if (!pending) return
    if (tasks.some((task) => task.id === pending.id)) {
      // Sigue en la lista: o se está eliminando aún o el borrado falló y volvió; en ese caso se olvida.
      if (!hasPendingOperation(queryClient, pending.id)) removal.current = null
      return
    }
    removal.current = null
    // Se compara el atributo en vez de construir un selector con el id.
    const next = Array.from(listRef.current?.querySelectorAll<HTMLElement>('[data-delete-for]') ?? []).find(
      (button) => button.dataset.deleteFor === pending.next,
    )
    ;(next ?? document.getElementById(TITLE_FIELD_ID))?.focus()
  }, [tasks, queryClient])

  if (query.isPending) return <Spinner label="Cargando tareas" />

  // Si un refresco posterior falla pero ya hay tareas cargadas, se siguen mostrando: el error de la lista es solo el de la primera carga.
  if (query.isError && query.data === undefined) {
    // Un 401 lo trata la política de login.md: la lista no muestra error propio.
    if (isUnauthorized(query.error)) return null
    return (
      <div role="alert" className="flex flex-col items-start gap-3 rounded-md border border-red-300 bg-red-50 p-4 text-sm text-red-800">
        <p>{taskErrorMessage(query.error, 'read')}</p>
        <Button variant="secondary" onClick={() => void query.refetch()}>
          Reintentar
        </Button>
      </div>
    )
  }

  if (tasks.length === 0) return <p className="text-sm text-gray-600">Aún no tienes tareas. Crea la primera.</p>

  return (
    <ul ref={listRef} aria-label="Tareas" className="flex flex-col gap-2">
      {tasks.map((task) => (
        <TaskItem key={task.key} task={task} onDeleting={onDeleting} />
      ))}
    </ul>
  )
}
