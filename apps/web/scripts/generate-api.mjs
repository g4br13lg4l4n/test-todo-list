// Genera src/api/schema.d.ts desde contracts/openapi/gateway.yaml con openapi-typescript.
//   pnpm --filter @todo/web gen:api     escribe el archivo
//   pnpm --filter @todo/web check:api   falla si el archivo no está al día (también lo cubre un test)
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import openapiTS, { astToString } from 'openapi-typescript'

export const CONTRACT_PATH = fileURLToPath(new URL('../../../contracts/openapi/gateway.yaml', import.meta.url))
export const OUTPUT_PATH = fileURLToPath(new URL('../src/api/schema.d.ts', import.meta.url))

const HEADER = `/**
 * Generado por \`pnpm --filter @todo/web gen:api\` desde contracts/openapi/gateway.yaml.
 * No editar a mano: el contrato es la fuente de verdad (RNF-04).
 */

`

export async function generateApiTypes() {
  const ast = await openapiTS(pathToFileURL(CONTRACT_PATH))
  return HEADER + astToString(ast).replace(/\r\n/g, '\n')
}

async function main() {
  const generated = await generateApiTypes()
  if (process.argv.includes('--check')) {
    let current = ''
    try {
      current = readFileSync(OUTPUT_PATH, 'utf8').replace(/\r\n/g, '\n')
    } catch {
      // archivo ausente: se trata como desactualizado
    }
    if (current !== generated) {
      console.error('src/api/schema.d.ts no está al día con gateway.yaml. Ejecuta: pnpm --filter @todo/web gen:api')
      process.exit(1)
    }
    return
  }
  mkdirSync(dirname(OUTPUT_PATH), { recursive: true })
  writeFileSync(OUTPUT_PATH, generated)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main()
}
