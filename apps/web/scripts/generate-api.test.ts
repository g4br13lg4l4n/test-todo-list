// @vitest-environment node
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { OUTPUT_PATH, generateApiTypes } from './generate-api.mjs'

// Fuente única de los tipos: contracts/openapi/gateway.yaml (RNF-04). Nada de tipos a mano.
describe('cliente generado desde gateway.yaml', () => {
  it('src/api/schema.d.ts está al día con el contrato (ejecuta `pnpm --filter @todo/web gen:api`)', async () => {
    const committed = readFileSync(OUTPUT_PATH, 'utf8').replace(/\r\n/g, '\n')

    expect(committed).toBe(await generateApiTypes())
  })

  it('declara los operationId del contrato público que consume el SPA', async () => {
    const generated = await generateApiTypes()

    for (const id of ['startGoogleLogin', 'googleLoginCallback', 'exchangeToken', 'getMe', 'listTasks', 'createTask', 'updateTask', 'deleteTask']) {
      expect(generated).toContain(`${id}: {`)
    }
  })

  it('marca el archivo como generado', async () => {
    expect(await generateApiTypes()).toMatch(/^\/\*\*\n \* Generado/)
  })
})
