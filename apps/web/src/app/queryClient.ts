import { QueryClient } from '@tanstack/react-query'

export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      // Los reintentos por política de error (401, invalid_grant…) los fijan las specs aprobadas.
      queries: { retry: false, refetchOnWindowFocus: false },
    },
  })
}
