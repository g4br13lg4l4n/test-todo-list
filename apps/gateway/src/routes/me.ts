import { Router } from 'express'
import { unauthorized } from '../errors.js'
import { contract } from '../http/contract-middleware.js'
import { InvalidTokenError } from '../modules/auth/tokens.js'
import type { RouteContext } from './context.js'

export function meRoutes({ validator, logger, tokens }: RouteContext): Router {
  const router = Router()

  // GET /me no consulta a Google ni a Go: la identidad sale de los claims del JWT verificado.
  router.get('/me', contract(validator, 'getMe', logger), async (req, res) => {
    const match = /^Bearer\s+(\S+)$/i.exec(req.get('authorization') ?? '')
    if (!match) throw unauthorized()
    try {
      const { name, email } = await tokens.verify(match[1] as string)
      res.json({ name, email })
    } catch (error) {
      if (error instanceof InvalidTokenError) throw unauthorized()
      throw error
    }
  })

  return router
}
