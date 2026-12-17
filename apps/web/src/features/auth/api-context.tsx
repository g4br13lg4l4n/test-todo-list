import { createContext, use, type ReactNode } from 'react'
import type { ApiClient } from '../../api/client'

const ApiContext = createContext<ApiClient | null>(null)

/**
 * Patrón de diseño: Provider (Context API) — inyecta el cliente de la API en el árbol de componentes; `useApi` lo
 * recupera sin importarlo, y las pruebas pueden proveer otro cliente.
 */
export function ApiProvider({ api, children }: { api: ApiClient; children: ReactNode }) {
  return <ApiContext value={api}>{children}</ApiContext>
}

export function useApi(): ApiClient {
  const api = use(ApiContext)
  if (!api) throw new Error('useApi requiere un <ApiProvider>.')
  return api
}
