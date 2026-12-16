import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { afterAll, afterEach, beforeAll, beforeEach, vi } from 'vitest'
import { CONTRACT_BASE_URL } from './msw/contract-handlers'
import { server } from './msw/server'

// El origen del gateway en las pruebas sale del contrato (servers[0]), no del código de producción.
// Se repone antes de cada prueba: algunas lo sustituyen para comprobar que la base sale de la variable.
beforeEach(() => {
  vi.stubEnv('VITE_GATEWAY_URL', CONTRACT_BASE_URL)
})

// Los tests con `// @vitest-environment node` no tienen `window`.
const hasDom = typeof window !== 'undefined'

if (hasDom) {
  // jsdom no implementa scrollTo; TanStack Router lo invoca al navegar.
  window.scrollTo = () => {}
}

beforeAll(() => server.listen({ onUnhandledFrame: 'error' }))
afterEach(() => {
  server.resetHandlers()
  if (hasDom) {
    cleanup()
    window.sessionStorage.clear()
    window.localStorage.clear()
  }
})
afterAll(() => server.close())
