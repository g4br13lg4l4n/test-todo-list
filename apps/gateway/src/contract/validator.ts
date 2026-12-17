import { Ajv2020, type ErrorObject, type ValidateFunction } from 'ajv/dist/2020.js'
import addFormatsModule from 'ajv-formats'
import type { JsonObject, OpenApiDocument } from './spec.js'

// ajv-formats es CommonJS: con NodeNext el import por defecto es el módulo entero.
const addFormats = addFormatsModule as unknown as typeof addFormatsModule.default

const HTTP_METHODS = ['get', 'put', 'post', 'delete', 'patch'] as const
const LENGTH_KEYWORDS = new Set(['minLength', 'maxLength'])
/** Errores de forma de la query: un parámetro que el contrato no declara (o falta uno obligatorio). */
const QUERY_SHAPE_KEYWORDS = new Set(['additionalProperties', 'required'])
/** Los parámetros de query llegan como texto; solo un entero decimal canónico se interpreta como número. */
const CANONICAL_INTEGER = /^(0|[1-9]\d*)$/

export interface RequestViolation {
  code: 'invalid_request' | 'validation_failed'
  message: string
  details?: { field: string; message: string }[]
}

export interface RequestInput {
  params?: Record<string, unknown>
  query?: Record<string, unknown>
  /** `undefined` = el cliente no envió cuerpo. */
  body?: unknown
}

export interface CompiledOperation {
  readonly operationId: string
  validateRequest(input: RequestInput): RequestViolation | undefined
  /** Devuelve los errores o `undefined` si la respuesta cumple el contrato. */
  validateResponse(status: number, body: unknown): string[] | undefined
  isDeclared(status: number): boolean
}

export interface ContractValidatorOptions {
  /** Operaciones cuya query admite parámetros no declarados (el callback recibe extras de Google). */
  lenientQuery?: string[]
}

const asObject = (value: unknown): JsonObject => (value && typeof value === 'object' ? (value as JsonObject) : {})

/** Reescribe `#/components/schemas/X` a `#/$defs/X` para compilar cada esquema con sus definiciones. */
function rewriteRefs(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(rewriteRefs)
  if (node && typeof node === 'object') {
    return Object.fromEntries(
      Object.entries(node).map(([key, value]) => [
        key,
        key === '$ref' && typeof value === 'string' ? value.replace('#/components/schemas/', '#/$defs/') : rewriteRefs(value),
      ]),
    )
  }
  return node
}

function safeName(value: unknown): string {
  return String(value).replace(/[^A-Za-z0-9_.-]/g, '').slice(0, 64)
}

function fieldOf(error: ErrorObject): string {
  const path = error.instancePath.replace(/^\//, '').replaceAll('/', '.')
  return path || '(cuerpo)'
}

function lengthMessage(error: ErrorObject): string {
  const limit = Number((error.params as { limit?: number }).limit)
  if (error.keyword === 'minLength') return limit <= 1 ? 'es obligatorio' : `debe tener al menos ${limit} caracteres`
  return `no puede superar ${limit} caracteres`
}

function queryMessage(name: string, schema: JsonObject | undefined): string {
  if (schema?.type === 'integer') {
    const { minimum, maximum } = schema
    return typeof minimum === 'number' && typeof maximum === 'number' ? `debe ser un entero entre ${minimum} y ${maximum}` : 'debe ser un entero'
  }
  return `${safeName(name)} inválido`
}

function shapeMessage(error: ErrorObject): string {
  const params = error.params as { additionalProperty?: string; missingProperty?: string }
  switch (error.keyword) {
    case 'additionalProperties':
      return `campo desconocido: ${safeName(params.additionalProperty)}`
    case 'required':
      return `falta el campo: ${safeName(params.missingProperty)}`
    case 'type':
      return `tipo inválido en ${safeName(fieldOf(error))}`
    default:
      return `valor inválido en ${safeName(fieldOf(error))}`
  }
}

export class ContractValidator {
  private readonly operations = new Map<string, CompiledOperation>()
  private readonly ajv = new Ajv2020({ allErrors: true, strict: true, allowUnionTypes: true })
  private readonly defs: JsonObject
  private readonly doc: OpenApiDocument

  constructor(doc: OpenApiDocument, options: ContractValidatorOptions = {}) {
    this.doc = doc
    addFormats(this.ajv, ['date-time', 'email'])
    // `example` es una anotación de OpenAPI que no existe en JSON Schema 2020-12.
    this.ajv.addKeyword({ keyword: 'example', schemaType: ['string', 'number', 'boolean', 'object', 'array', 'null'] })
    this.defs = rewriteRefs(asObject(asObject(doc.components).schemas)) as JsonObject

    for (const [path, item] of Object.entries(doc.paths)) {
      for (const method of HTTP_METHODS) {
        const operation = item[method]
        if (!operation) continue
        const operationId = String(asObject(operation).operationId)
        this.operations.set(operationId, this.compile(operationId, item, asObject(operation), options.lenientQuery?.includes(operationId) ?? false, path))
      }
    }
  }

  operationIds(): string[] {
    return [...this.operations.keys()]
  }

  operation(operationId: string): CompiledOperation {
    const operation = this.operations.get(operationId)
    if (!operation) throw new Error(`Operación desconocida en el contrato: ${operationId}`)
    return operation
  }

  private resolve(node: unknown): JsonObject {
    const object = asObject(node)
    if (typeof object.$ref !== 'string') return object
    const target = object.$ref
      .replace(/^#\//, '')
      .split('/')
      .reduce<unknown>((current, key) => asObject(current)[key], this.doc)
    return this.resolve(target)
  }

  private compileSchema(schema: unknown): ValidateFunction {
    return this.ajv.compile({ $defs: this.defs, ...asObject(rewriteRefs(schema)) })
  }

  private compile(operationId: string, pathItem: JsonObject, operation: JsonObject, lenientQuery: boolean, path: string): CompiledOperation {
    const parameters = [...((pathItem.parameters as unknown[]) ?? []), ...((operation.parameters as unknown[]) ?? [])].map((p) => this.resolve(p))
    const objectSchema = (location: 'path' | 'query', additionalProperties: boolean): ValidateFunction => {
      const selected = parameters.filter((p) => p.in === location)
      return this.compileSchema({
        type: 'object',
        additionalProperties,
        required: selected.filter((p) => p.required === true).map((p) => String(p.name)),
        properties: Object.fromEntries(selected.map((p) => [String(p.name), p.schema])),
      })
    }
    const validatePath = objectSchema('path', false)
    const validateQuery = objectSchema('query', lenientQuery)
    const queryParameters = new Map(parameters.filter((p) => p.in === 'query').map((p) => [String(p.name), this.resolve(p.schema)]))
    const integerQuery = [...queryParameters].filter(([, schema]) => schema.type === 'integer').map(([name]) => name)
    /** La query de Express trae solo texto: se convierte a número (sin tocar el original) lo que el contrato declara entero. */
    const coerceQuery = (query: Record<string, unknown>): Record<string, unknown> => {
      const coerced = { ...query }
      for (const name of integerQuery) {
        const value = coerced[name]
        if (typeof value === 'string' && CANONICAL_INTEGER.test(value)) coerced[name] = Number(value)
      }
      return coerced
    }

    const bodySchema = asObject(asObject(asObject(this.resolve(operation.requestBody).content)['application/json']).schema)
    const hasBody = Object.keys(bodySchema).length > 0
    const bodyRequired = this.resolve(operation.requestBody).required === true
    const validateBody = hasBody ? this.compileSchema(bodySchema) : undefined

    const responses = asObject(operation.responses)
    const responseValidators = new Map<string, ValidateFunction | null>()
    for (const [status, response] of Object.entries(responses)) {
      const schema = asObject(asObject(this.resolve(response).content)['application/json']).schema
      responseValidators.set(status, schema ? this.compileSchema(schema) : null)
    }
    const declares422 = '422' in responses

    const failure = (errors: ErrorObject[] | null | undefined): RequestViolation => {
      const list = errors ?? []
      const shapeErrors = list.filter((error) => !LENGTH_KEYWORDS.has(error.keyword))
      if (shapeErrors.length > 0 || !declares422) {
        return { code: 'invalid_request', message: shapeMessage((shapeErrors[0] ?? list[0]) as ErrorObject) }
      }
      return {
        code: 'validation_failed',
        message: 'datos inválidos',
        details: list.map((error) => ({ field: fieldOf(error), message: lengthMessage(error) })),
      }
    }

    /**
     * Query: un parámetro no declarado es `invalid_request`. Si la operación declara 422, un parámetro declarado con valor
     * inválido (tipo, rango, longitud o patrón, también repetido) es `validation_failed` con `details` por parámetro.
     * Los mensajes no repiten el valor recibido.
     */
    const queryFailure = (errors: ErrorObject[] | null | undefined): RequestViolation => {
      const list = errors ?? []
      const shapeError = list.find((error) => QUERY_SHAPE_KEYWORDS.has(error.keyword))
      if (shapeError || !declares422) return { code: 'invalid_request', message: shapeMessage((shapeError ?? list[0]) as ErrorObject) }
      const details = new Map<string, string>()
      for (const error of list) {
        const field = fieldOf(error)
        if (!details.has(field)) details.set(field, queryMessage(field, queryParameters.get(field)))
      }
      return { code: 'validation_failed', message: 'datos inválidos', details: [...details].map(([field, message]) => ({ field, message })) }
    }

    return {
      operationId,
      isDeclared: (status) => responseValidators.has(String(status)),
      validateRequest: ({ params = {}, query = {}, body }) => {
        if (!validatePath(params)) return { code: 'invalid_request', message: shapeMessage(validatePath.errors?.[0] as ErrorObject) }
        if (!validateQuery(coerceQuery(query))) return queryFailure(validateQuery.errors)
        if (!validateBody) return undefined
        if (body === undefined) {
          return bodyRequired ? { code: 'invalid_request', message: 'falta el cuerpo de la petición' } : undefined
        }
        return validateBody(body) ? undefined : failure(validateBody.errors)
      },
      validateResponse: (status, body) => {
        const validator = responseValidators.get(String(status))
        if (validator === undefined) return [`${operationId} ${path}: estado ${status} no declarado en el contrato`]
        if (validator === null) return body === undefined ? undefined : [`el estado ${status} no declara cuerpo`]
        if (body === undefined) return [`el estado ${status} exige un cuerpo`]
        return validator(body)
          ? undefined
          : (validator.errors ?? []).map((error) => `${fieldOf(error)}: ${error.message ?? error.keyword}`)
      },
    }
  }
}
