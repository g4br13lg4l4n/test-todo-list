import { QueryClientProvider, type QueryClient } from '@tanstack/react-query'
import type { RouterHistory } from '@tanstack/react-router'
import { useState } from 'react'
import { ApiProvider } from '../features/auth/api-context'
import { createSessionApi } from '../features/auth/session-api'
import { createQueryClient } from './queryClient'
import { RouterProvider, createAppRouter } from './router'

export function App({ history, queryClient: providedClient }: { history?: RouterHistory; queryClient?: QueryClient }) {
  const [queryClient] = useState(() => providedClient ?? createQueryClient())
  const [api] = useState(() => createSessionApi(queryClient))
  const [router] = useState(() => createAppRouter(history))

  return (
    <QueryClientProvider client={queryClient}>
      <ApiProvider api={api}>
        <RouterProvider router={router} />
      </ApiProvider>
    </QueryClientProvider>
  )
}
