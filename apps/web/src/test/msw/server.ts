import { setupServer } from 'msw/node'

// Sin handlers por defecto: cada test declara los suyos (ver `contract-handlers.ts`).
export const server = setupServer()
