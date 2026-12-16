import type { ErrorRequestHandler, RequestHandler } from 'express'
import { UpstreamTimeoutError, UpstreamUnavailableError } from '../clients/tasks-client.js'
import { ApiError } from '../errors.js'
import type { Logger } from '../logger.js'

/** Ruta fuera de gateway.yaml. */
export const notFound: RequestHandler = (_req, _res, next) => {
  next(new ApiError(404, 'invalid_request', 'ruta no encontrada'))
}

function toApiError(error: unknown): ApiError | undefined {
  if (error instanceof ApiError) return error
  if (error instanceof UpstreamTimeoutError) return new ApiError(504, 'upstream_timeout', 'el servicio no respondió a tiempo')
  if (error instanceof UpstreamUnavailableError) return new ApiError(502, 'upstream_unavailable', 'servicio no disponible')
  // Errores de body-parser y del router (JSON inválido, charset, %-encoding): traen `status` 4xx.
  const status = (error as { status?: unknown } | null)?.status
  if (typeof status === 'number' && status >= 400 && status < 500) {
    return status === 413
      ? new ApiError(413, 'payload_too_large', 'el cuerpo supera 16 KiB')
      : new ApiError(400, 'invalid_request', 'petición mal formada')
  }
  return undefined
}

export function errorHandler(logger: Logger): ErrorRequestHandler {
  return (error: unknown, _req, res, next) => {
    if (res.headersSent) {
      next(error)
      return
    }
    const known = toApiError(error)
    if (!known) {
      logger.error('error no controlado', { name: (error as Error | null)?.name, message: (error as Error | null)?.message })
    }
    const api = known ?? new ApiError(500, 'internal_error', 'error interno')

    if (api.status === 401) res.set('WWW-Authenticate', 'Bearer')
    // Los errores no pasan por la validación de respuesta del contrato: ya son del esquema Error.
    res.status(api.status).json({
      code: api.code,
      message: api.message,
      ...(api.details ? { details: api.details } : {}),
    })
  }
}
