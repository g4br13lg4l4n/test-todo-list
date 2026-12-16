import { Router } from 'express'
import { ApiError } from '../errors.js'
import { contract } from '../http/contract-middleware.js'
import type { RouteContext } from './context.js'
import { InvalidGrantError, InvalidStateError, type LoginPrompt } from '../modules/auth/service.js'

type Query = Record<string, string | undefined>

export function authRoutes({ validator, logger, auth, keys }: RouteContext): Router {
  const router = Router()

  router.get('/auth/google', contract(validator, 'startGoogleLogin', logger), async (req, res) => {
    const query = req.query as Query
    const location = await auth.startLogin({
      codeChallenge: query.code_challenge as string,
      state: query.state as string,
      ...(query.prompt ? { prompt: query.prompt as LoginPrompt } : {}),
    })
    res.set('Location', location).status(302).end()
  })

  router.get('/auth/google/callback', contract(validator, 'googleLoginCallback', logger), async (req, res) => {
    const query = req.query as Query
    try {
      const location = await auth.handleCallback({
        state: query.state as string,
        ...(query.code ? { code: query.code } : {}),
        ...(query.error ? { error: query.error } : {}),
      })
      res.set('Location', location).status(302).end()
    } catch (error) {
      if (error instanceof InvalidStateError) throw new ApiError(400, 'invalid_request', 'state inválido o caducado')
      throw error
    }
  })

  router.post('/auth/token', contract(validator, 'exchangeToken', logger), async (req, res) => {
    const { code, code_verifier: codeVerifier } = req.body as { code: string; code_verifier: string }
    try {
      const { accessToken, expiresIn } = await auth.exchangeToken({ code, codeVerifier })
      res.set('Pragma', 'no-cache').json({ access_token: accessToken, token_type: 'Bearer', expires_in: expiresIn })
    } catch (error) {
      if (error instanceof InvalidGrantError) throw new ApiError(400, 'invalid_grant', 'código inválido o caducado')
      throw error
    }
  })

  router.get('/.well-known/jwks.json', contract(validator, 'getJwks', logger), (_req, res) => {
    res.set('Cache-Control', 'public, max-age=300').json({ keys: keys.publicJwks() })
  })

  return router
}
