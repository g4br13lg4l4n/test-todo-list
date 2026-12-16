import { createContext, use, useCallback, useMemo, useState, type ReactNode } from 'react'
import { Alert } from '@libs'
import { ApiRequestError } from '../../api/errors'
import { taskErrorMessage } from './messages'

export interface Notice {
  /** Cambia con cada aviso: uno nuevo sustituye al anterior y se vuelve a anunciar. */
  id: number
  variant: 'error' | 'info'
  text: string
}

interface NoticeApi {
  notice: Notice | null
  /** Aviso del fallo de una escritura: informativo para "La tarea ya no existe.", error en el resto. */
  showWriteError: (error: unknown) => void
  dismiss: () => void
}

const NoticeContext = createContext<NoticeApi | null>(null)

/** Región de avisos común de las operaciones de escritura (tasks-list.md): un aviso a la vez, sobre la lista. */
export function NoticeProvider({ children }: { children: ReactNode }) {
  const [notice, setNotice] = useState<Notice | null>(null)
  const showWriteError = useCallback((error: unknown) => {
    const gone = error instanceof ApiRequestError && error.code === 'task_not_found'
    setNotice((previous) => ({
      id: (previous?.id ?? 0) + 1,
      variant: gone ? 'info' : 'error',
      text: taskErrorMessage(error, 'write'),
    }))
  }, [])
  const dismiss = useCallback(() => setNotice(null), [])
  const value = useMemo(() => ({ notice, showWriteError, dismiss }), [notice, showWriteError, dismiss])
  return <NoticeContext value={value}>{children}</NoticeContext>
}

export function useNotice(): NoticeApi {
  const api = use(NoticeContext)
  if (!api) throw new Error('useNotice requiere un <NoticeProvider>.')
  return api
}

export function NoticeRegion() {
  const { notice, dismiss } = useNotice()
  if (!notice) return null
  return (
    <div className="mb-4">
      <Alert key={notice.id} variant={notice.variant} onClose={dismiss} closeLabel="Cerrar aviso">
        {notice.text}
      </Alert>
    </div>
  )
}
