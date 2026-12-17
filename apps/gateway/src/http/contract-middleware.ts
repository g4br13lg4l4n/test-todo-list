import type { RequestHandler } from 'express'
import { ApiError } from '../errors.js'
import type { Logger } from '../logger.js'
import type { ContractValidator } from '../contract/validator.js'

/**
 * Valida la petición contra la operación de gateway.yaml (rechaza, no limpia) y vigila que la
 * respuesta JSON que el gateway envía cumpla el mismo contrato: si no, responde 500 genérico y registra.
 *
 * Patrón de diseño: Middleware (cadena de responsabilidad de Express) — cada ruta lo antepone a su manejador y puede cortar
 * la petición con un error de validación antes de llegar a él.
 * Patrón de diseño: Decorator — envuelve `res.json` para comprobar la respuesta contra el contrato antes de enviarla.
 */
export function contract(validator: ContractValidator, operationId: string, logger: Logger): RequestHandler {
  const operation = validator.operation(operationId)

  return (req, res, next) => {
    const violation = operation.validateRequest({
      params: req.params as Record<string, unknown>,
      query: req.query as Record<string, unknown>,
      body: req.body as unknown,
    })
    if (violation) {
      next(new ApiError(violation.code === 'validation_failed' ? 422 : 400, violation.code, violation.message, violation.details))
      return
    }

    const send = res.json.bind(res)
    let checked = false
    res.json = (body: unknown) => {
      if (!checked) {
        checked = true
        const issues = operation.validateResponse(res.statusCode, body)
        if (issues) {
          logger.error('respuesta fuera del contrato público', { operationId, status: res.statusCode, issues })
          res.status(500)
          return send({ code: 'internal_error', message: 'error interno' })
        }
      }
      return send(body)
    }
    next()
  }
}
