import { Router, type Response } from 'express'
import type { UpstreamResult } from '../clients/tasks-client.js'
import { ApiError, unauthorized, type ErrorDetail } from '../errors.js'
import { contract } from '../http/contract-middleware.js'
import type { RouteContext } from './context.js'

/**
 * Traduce un error de Go (tasks.yaml) a la API pública. Los mensajes son propios y genéricos: nada de lo que
 * diga Go llega al cliente, de modo que "inexistente" y "de otro usuario" son indistinguibles.
 */
function upstreamError({ status, body }: UpstreamResult): ApiError {
  switch (status) {
    case 400:
      return new ApiError(400, 'invalid_request', 'petición inválida')
    case 401:
      return unauthorized()
    case 404:
      return new ApiError(404, 'task_not_found', 'tarea no encontrada')
    case 422:
      return new ApiError(422, 'validation_failed', 'datos inválidos', (body as { details?: ErrorDetail[] }).details)
    default:
      return new ApiError(500, 'internal_error', 'error interno')
  }
}

function reply(res: Response, result: UpstreamResult): void {
  if (result.status >= 400) throw upstreamError(result)
  if (result.status === 204) res.status(204).end()
  else res.status(result.status).json(result.body)
}

export function tasksRoutes({ validator, logger, tasks }: RouteContext): Router {
  const router = Router()

  // El token se reenvía sin interpretarlo: solo se exige que exista; Go lo verifica con el JWKS.
  const authorizationOf = (header: string | undefined): string => {
    if (!header?.trim()) throw unauthorized()
    return header
  }

  router.get('/tasks', contract(validator, 'listTasks', logger), async (req, res) => {
    // El contrato ya validó la query (solo limit y cursor, una vez cada uno, como texto): se reenvía sin interpretarla.
    const { limit, cursor } = req.query as { limit?: string; cursor?: string }
    reply(res, await tasks.listTasks(authorizationOf(req.get('authorization')), { ...(limit === undefined ? {} : { limit }), ...(cursor === undefined ? {} : { cursor }) }))
  })

  router.post('/tasks', contract(validator, 'createTask', logger), async (req, res) => {
    reply(res, await tasks.createTask(authorizationOf(req.get('authorization')), req.body))
  })

  router.patch('/tasks/:id', contract(validator, 'updateTask', logger), async (req, res) => {
    reply(res, await tasks.updateTask(authorizationOf(req.get('authorization')), req.params.id as string, req.body))
  })

  router.delete('/tasks/:id', contract(validator, 'deleteTask', logger), async (req, res) => {
    reply(res, await tasks.deleteTask(authorizationOf(req.get('authorization')), req.params.id as string))
  })

  return router
}
