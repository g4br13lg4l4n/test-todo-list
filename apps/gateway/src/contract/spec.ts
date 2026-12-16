import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parse } from 'yaml'

export type JsonObject = Record<string, unknown>

export interface OpenApiDocument extends JsonObject {
  paths: Record<string, JsonObject>
  components?: JsonObject
}

export type ContractFile = 'gateway.yaml' | 'tasks.yaml'

/**
 * Ruta del contrato. Por defecto `contracts/openapi/` del monorepo, que se resuelve igual desde `src/` y
 * desde `dist/` (ambos cuelgan de `apps/gateway`). La imagen de despliegue debe incluir esa carpeta o
 * apuntarla con OPENAPI_GATEWAY_PATH / OPENAPI_TASKS_PATH.
 */
export function contractPath(file: ContractFile, override?: string): string {
  return override ?? fileURLToPath(new URL(`../../../../contracts/openapi/${file}`, import.meta.url))
}

export function loadOpenApi(path: string): OpenApiDocument {
  const doc: unknown = parse(readFileSync(path, 'utf8'))
  if (!doc || typeof doc !== 'object' || !('paths' in doc)) {
    throw new Error(`El contrato ${path} no es un documento OpenAPI válido`)
  }
  return doc as OpenApiDocument
}
