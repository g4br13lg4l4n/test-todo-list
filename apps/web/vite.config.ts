import { fileURLToPath } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

// `@libs` apunta solo al barrel: no existe `@libs/<ruta profunda>` (apps/web/AGENTS.md).
const libsBarrel = fileURLToPath(new URL('./src/libs/index.ts', import.meta.url))

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: [{ find: /^@libs$/, replacement: libsBarrel }],
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    include: ['src/**/*.test.{ts,tsx}', 'scripts/**/*.test.{ts,tsx}'],
    coverage: {
      provider: 'v8',
      // RNF-03: `libs` con cobertura alta. El umbral solo cubre libs (sin lógica de negocio).
      include: ['src/libs/**'],
      exclude: ['src/libs/**/*.test.{ts,tsx}'],
      reporter: ['text-summary'],
      thresholds: { lines: 90, functions: 90, branches: 85, statements: 90 },
    },
  },
})
