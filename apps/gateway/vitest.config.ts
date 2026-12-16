import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
    // Las pruebas nunca llaman a Google ni a Go reales: solo servidores locales efímeros.
    testTimeout: 10_000,
  },
})
