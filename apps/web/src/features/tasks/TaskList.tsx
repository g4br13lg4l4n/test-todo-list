import { useEffect, useRef } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Button, Spinner } from '@libs'
import { TITLE_FIELD_ID } from './TaskForm'
import { TaskItem } from './TaskItem'
import { taskErrorMessage } from './messages'
import { TASKS_KEY } from './tasks-api'
import { hasPendingOperation, isUnauthorized } from './task-mutations'
import { useDisplayTasks } from './use-display-tasks'
import { useInfiniteScroll } from './use-infinite-scroll'

/** Listado (RF-03): carga, vacío, error con reintento, la lista en el orden de la API y scroll infinito por páginas. */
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

  const { hasNextPage, isFetchNextPageError, fetchNextPage } = query
  // Un error de página se reintenta solo con el botón: el centinela no vuelve a pedirla.
  const canScroll = hasNextPage && !query.isFetching && !isFetchNextPageError
  const sentinelRef = useInfiniteScroll({
    enabled: canScroll,
    resetKey: query.data?.pages.length,
    onIntersect: () => {
      // Nunca dos peticiones de página a la vez: se lee la caché, no el último render.
      if (queryClient.isFetching({ queryKey: TASKS_KEY }) === 0) void fetchNextPage()
    },
  })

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

  if (tasks.length === 0 && !hasNextPage) return <p className="text-sm text-gray-600">Aún no tienes tareas. Crea la primera.</p>

  const pageError = isFetchNextPageError && !query.isFetching && !isUnauthorized(query.error)
  const pageCount = query.data?.pages.length ?? 0

  return (
    <div className="flex flex-col gap-2">
      {tasks.length > 0 && (
        <ul ref={listRef} aria-label="Tareas" className="flex flex-col gap-2">
          {tasks.map((task) => (
            <TaskItem key={task.key} task={task} onDeleting={onDeleting} />
          ))}
        </ul>
      )}
      {hasNextPage && !pageError && <div ref={sentinelRef} aria-hidden="true" className="h-px" />}
      <div aria-live="polite" className="flex flex-col items-start gap-2">
        {query.isFetchingNextPage && <Spinner label="Cargando más tareas" />}
        {pageError && (
          <div role="alert" className="flex flex-col items-start gap-3 rounded-md border border-red-300 bg-red-50 p-4 text-sm text-red-800">
            <p>{taskErrorMessage(query.error, 'read')}</p>
            <Button variant="secondary" onClick={() => void fetchNextPage()}>
              Reintentar
            </Button>
          </div>
        )}
        {!hasNextPage && pageCount > 1 && <p className="text-sm text-gray-500">No hay más tareas</p>}
      </div>
    </div>
  )
}
