/** Error de la API con el `code` estable del contrato (la UI decide por `code`, nunca por `message`). */
export class ApiRequestError extends Error {
  readonly status: number
  readonly code: string | undefined

  constructor(status: number, code: string | undefined) {
    super(`La API respondió ${status}${code ? ` (${code})` : ''}`)
    this.name = 'ApiRequestError'
    this.status = status
    this.code = code
  }
}

/** Extrae el `code` de un cuerpo de error del contrato; `undefined` si el cuerpo no es un `Error`. */
export function errorCode(body: unknown): string | undefined {
  if (typeof body === 'object' && body !== null && 'code' in body && typeof body.code === 'string') return body.code
  return undefined
}
