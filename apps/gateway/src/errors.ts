export type ErrorCode =
  | 'invalid_request'
  | 'invalid_grant'
  | 'unauthorized'
  | 'task_not_found'
  | 'validation_failed'
  | 'payload_too_large'
  | 'upstream_unavailable'
  | 'upstream_timeout'
  | 'internal_error'

export interface ErrorDetail {
  field: string
  message: string
}

/** Error de la API pública (esquema `Error` de gateway.yaml). */
export class ApiError extends Error {
  readonly status: number
  readonly code: ErrorCode
  readonly details: ErrorDetail[] | undefined

  constructor(status: number, code: ErrorCode, message: string, details?: ErrorDetail[]) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
    this.details = details
  }
}

export const unauthorized = (message = 'token inválido o expirado'): ApiError => new ApiError(401, 'unauthorized', message)
