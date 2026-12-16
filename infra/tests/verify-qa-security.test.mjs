// Prueba verify-qa-security.mjs contra servidores HTTP locales falsos: uno conforme (todo pasa) y uno por
// defecto individual (debe fallar exactamente la comprobación correspondiente).
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { after, before, describe, it } from 'node:test'
import { CHECK_IDS, runChecks } from '../scripts/verify-qa-security.mjs'

const SPA_ORIGIN = 'https://spa.qa.example.invalid'
const CSP =
  "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src __GATEWAY__; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"

/** Gateway y SPA falsos; `defect` activa un único comportamiento no conforme. */
async function startFakes(defect) {
  const sockets = new Set()
  const listen = (handler) =>
    new Promise((resolve) => {
      const server = createServer(handler)
      server.on('connection', (s) => {
        sockets.add(s)
        s.on('close', () => sockets.delete(s))
      })
      server.listen(0, '127.0.0.1', () => resolve(server))
    })

  const gateway = await listen((req, res) => {
    const origin = req.headers.origin
    const headers = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }
    if (defect !== 'gw-no-nosniff') headers['X-Content-Type-Options'] = 'nosniff'
    if (defect !== 'gw-no-helmet') {
      headers['Content-Security-Policy'] = "default-src 'none'; frame-ancestors 'none'"
      headers['Strict-Transport-Security'] = 'max-age=31536000; includeSubDomains'
    } else {
      headers['X-Powered-By'] = 'Express'
    }
    if (defect === 'gw-set-cookie') headers['Set-Cookie'] = 'sid=abc; HttpOnly'
    if (defect === 'gw-cors-wildcard') headers['Access-Control-Allow-Origin'] = '*'
    else if (origin === SPA_ORIGIN) headers['Access-Control-Allow-Origin'] = SPA_ORIGIN
    if (defect === 'gw-cors-credentials' && origin === SPA_ORIGIN) headers['Access-Control-Allow-Credentials'] = 'true'

    if (req.method === 'OPTIONS') {
      res.writeHead(204, headers)
      return res.end()
    }
    if (req.url === '/.well-known/jwks.json') {
      const key = { kty: 'EC', crv: 'P-256', kid: 'k1', x: 'x', y: 'y', alg: 'ES256', use: 'sig' }
      if (defect === 'gw-jwks-private') key.d = 'private-part'
      res.writeHead(200, headers)
      return res.end(JSON.stringify({ keys: [key] }))
    }
    if (defect !== 'gw-401-no-www') headers['WWW-Authenticate'] = 'Bearer'
    res.writeHead(401, headers)
    res.end(JSON.stringify({ code: 'unauthorized', message: 'token inválido o expirado' }))
  })
  const gatewayUrl = `http://127.0.0.1:${gateway.address().port}`

  const spa = await listen((_req, res) => {
    const headers = { 'Content-Type': 'text/html', 'Cache-Control': 'no-cache' }
    if (defect !== 'spa-no-nosniff') headers['X-Content-Type-Options'] = 'nosniff'
    if (defect !== 'spa-no-csp') {
      let csp = CSP.replace('__GATEWAY__', defect === 'spa-connect-wildcard' ? '*' : gatewayUrl)
      if (defect === 'spa-unsafe-inline') csp = csp.replace("script-src 'self'", "script-src 'self' 'unsafe-inline'")
      headers['Content-Security-Policy-Report-Only'] = csp
    }
    if (defect === 'spa-set-cookie') headers['Set-Cookie'] = 'a=b'
    if (defect === 'spa-cache') headers['Cache-Control'] = 'public, max-age=3600'
    res.writeHead(200, headers)
    res.end('<!doctype html><title>spa</title>')
  })
  const spaUrl = `http://127.0.0.1:${spa.address().port}`

  return {
    gatewayUrl,
    spaUrl,
    async close() {
      for (const s of sockets) s.destroy()
      await Promise.all([gateway, spa].map((s) => new Promise((resolve) => s.close(resolve))))
    },
  }
}

const run = async (defect) => {
  const fakes = await startFakes(defect)
  try {
    // El origen del SPA para CORS se declara explícitamente: el servidor falso escucha en loopback.
    return await runChecks({ gatewayUrl: fakes.gatewayUrl, spaUrl: fakes.spaUrl, spaOrigin: SPA_ORIGIN })
  } finally {
    await fakes.close()
  }
}
const failed = (results) => results.filter((r) => !r.ok).map((r) => r.id).sort()

describe('verify-qa-security contra un ambiente conforme', () => {
  let results
  before(async () => {
    results = await run(undefined)
  })

  it('ejecuta todas las comprobaciones declaradas', () => {
    assert.deepEqual(results.map((r) => r.id).sort(), [...CHECK_IDS].sort())
  })

  it('pasa todas', () => {
    assert.deepEqual(failed(results), [], JSON.stringify(results.filter((r) => !r.ok)))
  })
})

describe('verify-qa-security detecta cada defecto', () => {
  const cases = {
    'spa-set-cookie': ['spa-no-set-cookie'],
    'spa-no-nosniff': ['spa-nosniff'],
    'spa-no-csp': ['spa-csp-present', 'spa-csp-connect-src'],
    'spa-unsafe-inline': ['spa-csp-no-unsafe'],
    'spa-connect-wildcard': ['spa-csp-connect-src'],
    'spa-cache': ['spa-index-no-cache'],
    'gw-set-cookie': ['gateway-no-set-cookie'],
    'gw-no-nosniff': ['gateway-nosniff'],
    'gw-no-helmet': ['gateway-helmet'],
    'gw-jwks-private': ['gateway-jwks-public'],
    'gw-401-no-www': ['gateway-401-www-authenticate'],
    'gw-cors-wildcard': ['gateway-cors-origin', 'gateway-cors-no-wildcard'],
    'gw-cors-credentials': ['gateway-cors-no-credentials'],
  }
  for (const [defect, expected] of Object.entries(cases)) {
    it(`falla ${expected.join(' + ')} con ${defect}`, async () => {
      assert.deepEqual(failed(await run(defect)), expected.sort())
    })
  }
})

describe('verify-qa-security con servidores caídos', () => {
  it('marca fallo (no lanza) si no puede conectar', async () => {
    const results = await runChecks({ gatewayUrl: 'http://127.0.0.1:1', spaUrl: 'http://127.0.0.1:1', spaOrigin: SPA_ORIGIN })
    assert.ok(results.length > 0)
    assert.ok(results.every((r) => !r.ok))
  })
})

after(() => {})
