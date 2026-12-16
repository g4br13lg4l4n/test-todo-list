import { createMemoryHistory } from '@tanstack/react-router'
import { QueryClient } from '@tanstack/react-query'
import { render } from '@testing-library/react'
import { StrictMode } from 'react'
import { App } from '../app/App'
import { createQueryClient } from '../app/queryClient'

export interface RenderAppOptions {
  /** Ruta inicial de la app (`/`, `/login`, `/auth/callback`). */
  path?: string
  /** Fragmento de la URL del navegador (`#code=…&state=…`), solo para `/auth/callback`. */
  hash?: string
  queryClient?: QueryClient
  /** Envuelve la app en StrictMode, como `main.tsx` (los efectos se ejecutan dos veces en desarrollo). */
  strict?: boolean
}

/** Monta la app con historial en memoria; la URL real del navegador (jsdom) refleja `path` y `hash`. */
export function renderApp({ path = '/', hash = '', queryClient = createQueryClient(), strict = false }: RenderAppOptions = {}) {
  window.history.replaceState(null, '', `${path}${hash}`)
  const history = createMemoryHistory({ initialEntries: [path] })
  const tree = <App history={history} queryClient={queryClient} />
  const result = render(strict ? <StrictMode>{tree}</StrictMode> : tree)
  return { ...result, history, queryClient }
}
