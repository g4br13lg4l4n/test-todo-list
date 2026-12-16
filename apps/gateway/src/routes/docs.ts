import { createRequire } from 'node:module'
import { Router } from 'express'
import type { OpenApiDocument } from '../contract/spec.js'
import { docsHelmet } from '../http/security.js'

const require = createRequire(import.meta.url)

const PAGE = `<!doctype html>
<html lang="es">
  <head>
    <meta charset="utf-8">
    <title>TO-DO List API</title>
    <link rel="stylesheet" href="/docs/swagger-ui.css">
  </head>
  <body>
    <div id="swagger-ui"></div>
    <script src="/docs/swagger-ui-bundle.js"></script>
    <script src="/docs/init.js"></script>
  </body>
</html>
`

const INIT = "window.ui = SwaggerUIBundle({ url: '/docs/openapi.json', dom_id: '#swagger-ui', deepLinking: false })\n"

/**
 * Swagger UI del contrato público, solo para QA y local (el flag lo decide la configuración; en PROD ni se
 * monta). Sirve una lista cerrada de archivos del paquete, con su propia CSP, y nada del contrato interno.
 */
export function docsRoutes(spec: OpenApiDocument, publicUrl: string): Router {
  const router = Router()
  const dist = (require('swagger-ui-dist') as { getAbsoluteFSPath(): string }).getAbsoluteFSPath()
  const publicSpec = { ...spec, servers: [{ url: publicUrl, description: 'Este gateway' }] }
  const csp = docsHelmet()

  router.get('/docs', csp, (_req, res) => {
    res.type('html').send(PAGE)
  })
  router.get('/docs/init.js', csp, (_req, res) => {
    res.type('js').send(INIT)
  })
  router.get('/docs/openapi.json', csp, (_req, res) => {
    res.json(publicSpec)
  })
  for (const file of ['swagger-ui.css', 'swagger-ui-bundle.js']) {
    router.get(`/docs/${file}`, csp, (_req, res) => {
      res.sendFile(file, { root: dist, dotfiles: 'deny' })
    })
  }

  return router
}
