import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { afterAll, afterEach, beforeAll } from 'vitest'
import { server } from './msw/server'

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
