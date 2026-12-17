import { useMutationState } from '@tanstack/react-query'
import { useMemo } from 'react'
import { CREATE_KEY, DELETE_KEY, UPDATE_KEY, useTasksQuery } from './tasks-api'
import type { CreateVars, DeleteVars, DisplayTask, Task, UpdateVars } from './types'

function fromServer(task: Task, patch: UpdateVars['patch'] | undefined): DisplayTask {
  const title = patch?.title ?? task.title
  const description = patch && 'description' in patch ? (patch.description ?? undefined) : task.description
  return {
    key: task.id,
    id: task.id,
    title,
    ...(description ? { description } : {}),
    completed: patch?.completed ?? task.completed,
    createdAt: task.createdAt,
    status: patch ? 'updating' : 'idle',
  }
}

/**
 * Lista que se pinta: la caché del servidor más las escrituras en vuelo (actualización optimista).
 * Las operaciones pendientes se leen de TanStack Query y se aplican encima; al terminar, bien o mal,
 * dejan de aplicarse solas, de modo que un fallo revierte únicamente su propia tarea.
 */
export function useDisplayTasks() {
  const query = useTasksQuery()
  const creating = useMutationState({
    filters: { mutationKey: CREATE_KEY, status: 'pending' },
    select: (mutation) => mutation.state.variables as CreateVars,
  })
  const updating = useMutationState({
    filters: { mutationKey: UPDATE_KEY, status: 'pending' },
    select: (mutation) => mutation.state.variables as UpdateVars,
  })
  const deleting = useMutationState({
    filters: { mutationKey: DELETE_KEY, status: 'pending' },
    select: (mutation) => mutation.state.variables as DeleteVars,
  })

  const tasks = useMemo<DisplayTask[]>(() => {
    const removed = new Set(deleting.map(({ id }) => id))
    const patches = new Map(updating.map(({ id, patch }) => [id, patch]))
    // Una tarea que aparece en dos páginas (mismo id) se muestra una sola vez, en su primera posición.
    const seen = new Set<string>()
    const confirmed = (query.data?.pages ?? [])
      .flatMap((page) => page.items)
      .filter((task) => !removed.has(task.id) && !seen.has(task.id) && seen.add(task.id))
      .map((task) => fromServer(task, patches.get(task.id)))
    // Las creaciones en vuelo van arriba, la más reciente primero (como las ordena el servidor).
    const optimistic = creating
      .map(
        ({ tempId, title, description }): DisplayTask => ({
          key: tempId,
          id: null,
          title,
          ...(description ? { description } : {}),
          completed: false,
          createdAt: null,
          status: 'creating',
        }),
      )
      .reverse()
    return [...optimistic, ...confirmed]
  }, [query.data, creating, updating, deleting])

  return { query, tasks }
}
