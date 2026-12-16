import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { HttpResponse, http, type HttpHandler } from 'msw'
import { parse } from 'yaml'

// Handlers de MSW derivados de contracts/openapi/gateway.yaml (rutas, códigos y ejemplos).
// Nada se inventa aquí: lo que el contrato no documenta, no tiene handler.

type Json = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const HTTP_METHODS = ['get', 'put', 'post', 'delete', 'patch'] as const

const spec: Json = parse(
  readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../../../../../contracts/openapi/gateway.yaml'), 'utf8'),
)

const resolveRef = (node: Json | undefined): Json | undefined => {
  if (node && typeof node.$ref === 'string') {
    return node.$ref
      .replace(/^#\//, '')
      .split('/')
      .reduce((acc: Json, key: string) => acc[key], spec)
  }
  return node
}

export const CONTRACT_BASE_URL: string = spec.servers[0].url

export interface ContractOperation {
  operationId: string
  method: (typeof HTTP_METHODS)[number]
  /** Ruta con la sintaxis de MSW (`/tasks/:id`). */
  mswPath: string
  responses: Json
}

export const contractOperations: ContractOperation[] = Object.entries<Json>(spec.paths).flatMap(([path, item]) =>
  HTTP_METHODS.filter((method) => item[method]).map((method) => ({
    operationId: item[method].operationId as string,
    method,
    mswPath: path.replace(/\{(\w+)\}/g, ':$1'),
    responses: item[method].responses as Json,
  })),
)

const findOperation = (operationId: string): ContractOperation => {
  const operation = contractOperations.find((o) => o.operationId === operationId)
  if (!operation) throw new Error(`operationId "${operationId}" no existe en gateway.yaml`)
  return operation
}

export interface ContractResponseOptions {
  /** Código HTTP documentado; por defecto el primer éxito (2XX/3XX) de la operación. */
  status?: number
  /** Nombre del ejemplo en `examples`; por defecto el primero. */
  example?: string
}

function defaultStatus(operation: ContractOperation): number {
  const ok = Object.keys(operation.responses)
    .map(Number)
    .filter((code) => code < 400)
    .sort((a, b) => a - b)[0]
  if (ok === undefined) throw new Error(`${operation.operationId} no documenta una respuesta de éxito`)
  return ok
}

function pickExample(source: Json | undefined, name: string | undefined, where: string): unknown {
  if (!source) return undefined
  if (name) {
    const found = source.examples?.[name]
    if (!found) throw new Error(`${where}: el contrato no documenta el ejemplo "${name}"`)
    return found.value
  }
  if (source.examples) return Object.values<Json>(source.examples)[0]?.value
  return source.example
}

/** Handler de una operación del contrato con el código y ejemplo pedidos. */
export function contractResponse(operationId: string, options: ContractResponseOptions = {}): HttpHandler {
  const operation = findOperation(operationId)
  const status = options.status ?? defaultStatus(operation)
  const response = resolveRef(operation.responses[String(status)])
  if (!response) throw new Error(`${operationId}: el contrato no documenta la respuesta ${status}`)
  const where = `${operationId} ${status}`

  // Todo se resuelve al crear el handler: un ejemplo inexistente falla en el test, no en la petición.
  let build: () => Response
  if (status === 302) {
    const location = resolveRef(response.headers?.Location)
    const value = pickExample(location, options.example, where) as string | undefined
    build = () => new HttpResponse(null, { status, headers: value ? { Location: value } : {} })
  } else {
    const content = response.content?.["application/json"] as Json | undefined
    if (!content) {
      build = () => new HttpResponse(null, { status })
    } else {
      const body = pickExample(content, options.example, where) as Record<string, unknown>
      build = () => HttpResponse.json(body, { status })
    }
  }

  return http[operation.method](`${CONTRACT_BASE_URL}${operation.mswPath}`, build)
}

/** Un handler por operación del contrato, con su respuesta de éxito y su primer ejemplo. */
export function contractHandlers(): HttpHandler[] {
  return contractOperations.map((operation) => contractResponse(operation.operationId))
}

/** Estado y cuerpo JSON de una respuesta documentada en el contrato (para handlers con lógica propia en los tests). */
export function contractJson(operationId: string, options: ContractResponseOptions = {}): { status: number; body: unknown } {
  const operation = findOperation(operationId)
  const status = options.status ?? defaultStatus(operation)
  const response = resolveRef(operation.responses[String(status)])
  if (!response) throw new Error(`${operationId}: el contrato no documenta la respuesta ${status}`)
  const content = response.content?.['application/json'] as Json | undefined
  return { status, body: content ? pickExample(content, options.example, `${operationId} ${status}`) : undefined }
}

/** Una operación del contrato como handler con resolver propio (ruta y método salen del contrato). */
export function contractRoute(operationId: string, resolver: Parameters<typeof http.get>[1]): HttpHandler {
  const operation = findOperation(operationId)
  return http[operation.method](`${CONTRACT_BASE_URL}${operation.mswPath}`, resolver)
}
