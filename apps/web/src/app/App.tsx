import { QueryClientProvider, type QueryClient } from '@tanstack/react-query'
import type { RouterHistory } from '@tanstack/react-router'
import { useState } from 'react'
import { createQueryClient } from './queryClient'
import { RouterProvider, createAppRouter } from './router'

export function App({ history, queryClient: providedClient }: { history?: RouterHistory; queryClient?: QueryClient }) {
  const [queryClient] = useState(() => providedClient ?? createQueryClient())
  const [router] = useState(() => createAppRouter(history))

  return (
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
}
