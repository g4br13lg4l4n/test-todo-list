// Verificación de seguridad (RNF-05) contra un ambiente DESPLEGADO. Sin dependencias: usa fetch.
//
// Uso:
//   GATEWAY_URL=https://<gateway> SPA_URL=https://<spa> node infra/scripts/verify-qa-security.mjs
//   (también: --gateway-url, --spa-url y --spa-origin; SPA_ORIGIN por defecto es el origen de SPA_URL)
// Código de salida 1 si alguna comprobación falla. Solo hace peticiones GET/OPTIONS sin credenciales.
//
// TODO (requiere la UI de tareas de E5, aún no desplegada): comprobar que un payload XSS como
// `<img src=x onerror=alert(1)>` en título y descripción de una tarea se renderiza como texto. Hará falta un
// navegador (Playwright) con un JWT válido de QA; no se automatiza aquí.
import { fileURLToPath } from 'node:url'
import { parseCsp } from './lib/hosting-policy.mjs'

export const CHECK_IDS = [
  'spa-no-set-cookie',
  'spa-nosniff',
  'spa-csp-present',
  'spa-csp-no-unsafe',
  'spa-csp-connect-src',
  'spa-index-no-cache',
  'gateway-no-set-cookie',
  'gateway-nosniff',
  'gateway-helmet',
  'gateway-jwks-public',
  'gateway-401-www-authenticate',
  'gateway-cors-origin',
  'gateway-cors-no-wildcard',
  'gateway-cors-no-credentials',
]

const EVIL_ORIGIN = 'https://evil.invalid'
const TIMEOUT_MS = 15_000

const stripSlash = (url) => url.replace(/\/+$/, '')

async function request(url, init = {}) {
  const res = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS), ...init })
  const body = await res.text()
  return { status: res.status, headers: res.headers, setCookies: res.headers.getSetCookie(), body }
}

const cspOf = (headers) => headers.get('content-security-policy') ?? headers.get('content-security-policy-report-only')

export async function runChecks({ gatewayUrl, spaUrl, spaOrigin }) {
  const gateway = stripSlash(gatewayUrl)
  const spa = stripSlash(spaUrl)
  const allowedOrigin = spaOrigin ?? new URL(spa).origin
  const gatewayOrigin = new URL(gateway).origin

  // Cada petición se hace una sola vez; si falla, el error se propaga a las comprobaciones que la usan.
  const cache = new Map()
  const once = (key, fn) => {
    if (!cache.has(key)) cache.set(key, fn().then((value) => ({ value }), (error) => ({ error })))
    return cache.get(key).then((r) => {
      if (r.error) throw r.error
      return r.value
    })
  }
  const spaIndex = () => once('spa-index', () => request(`${spa}/`))
  const spaRoute = () => once('spa-route', () => request(`${spa}/__verify-spa-route`))
  const jwks = () => once('jwks', () => request(`${gateway}/.well-known/jwks.json`))
  const unauth = () => once('unauth', () => request(`${gateway}/tasks`))
  const unauthMe = () => once('unauth-me', () => request(`${gateway}/me`))
  const preflight = (origin) =>
    once(`preflight-${origin}`, () =>
      request(`${gateway}/tasks`, {
        method: 'OPTIONS',
        headers: { Origin: origin, 'Access-Control-Request-Method': 'GET', 'Access-Control-Request-Headers': 'authorization' },
      }),
    )
  const gatewayResponses = () => Promise.all([jwks(), unauth(), unauthMe(), preflight(allowedOrigin), preflight(EVIL_ORIGIN)])
  const spaResponses = () => Promise.all([spaIndex(), spaRoute()])

  const failIf = (problems) => (problems.length === 0 ? { ok: true } : { ok: false, detail: problems.join('; ') })

  const checks = {
    'spa-no-set-cookie': async () => {
      const bad = (await spaResponses()).filter((r) => r.setCookies.length > 0)
      return failIf(bad.map((r) => `Set-Cookie presente (${r.setCookies.length})`))
    },
    'spa-nosniff': async () =>
      failIf((await spaResponses()).filter((r) => r.headers.get('x-content-type-options')?.toLowerCase() !== 'nosniff').map(() => 'falta X-Content-Type-Options: nosniff')),
    'spa-csp-present': async () =>
      failIf((await spaResponses()).filter((r) => !cspOf(r.headers)).map(() => 'falta Content-Security-Policy (o Report-Only)')),
    'spa-csp-no-unsafe': async () => {
      const problems = []
      for (const r of await spaResponses()) {
        const csp = cspOf(r.headers)
        if (!csp) continue // la ausencia la reporta spa-csp-present
        if (/'unsafe-(inline|eval)'/.test(csp)) problems.push("la CSP contiene 'unsafe-inline' o 'unsafe-eval'")
        const directives = parseCsp(csp)
        const scriptSources = directives['script-src'] ?? directives['default-src'] ?? []
        if (scriptSources.includes('*')) problems.push('script-src admite cualquier origen (*)')
      }
      return failIf(problems)
    },
    'spa-csp-connect-src': async () => {
      const csp = cspOf((await spaIndex()).headers)
      if (!csp) return { ok: false, detail: 'sin CSP no hay connect-src' }
      const connect = parseCsp(csp)['connect-src']
      return connect?.length === 1 && connect[0] === gatewayOrigin
        ? { ok: true }
        : { ok: false, detail: `connect-src debe ser solo ${gatewayOrigin}; es: ${connect?.join(' ') ?? '(ausente)'}` }
    },
    'spa-index-no-cache': async () => {
      const cache = (await spaIndex()).headers.get('cache-control') ?? ''
      return /no-cache|no-store/i.test(cache) ? { ok: true } : { ok: false, detail: `Cache-Control de index: "${cache}"` }
    },

    'gateway-no-set-cookie': async () =>
      failIf((await gatewayResponses()).filter((r) => r.setCookies.length > 0).map(() => 'Set-Cookie presente en el gateway')),
    'gateway-nosniff': async () =>
      failIf((await gatewayResponses()).filter((r) => r.headers.get('x-content-type-options')?.toLowerCase() !== 'nosniff').map(() => 'falta nosniff')),
    'gateway-helmet': async () => {
      const problems = []
      for (const r of [await jwks(), await unauth()]) {
        if (!r.headers.get('content-security-policy')) problems.push('falta Content-Security-Policy (helmet)')
        if (r.headers.has('x-powered-by')) problems.push('X-Powered-By expuesto (helmet lo elimina)')
      }
      return failIf(problems)
    },
    'gateway-jwks-public': async () => {
      const r = await jwks()
      if (r.status !== 200) return { ok: false, detail: `JWKS respondió ${r.status}` }
      let keys
      try {
        keys = JSON.parse(r.body).keys
      } catch {
        return { ok: false, detail: 'el JWKS no es JSON' }
      }
      if (!Array.isArray(keys) || keys.length === 0) return { ok: false, detail: 'el JWKS no publica claves' }
      return failIf(keys.filter((k) => 'd' in k).map((k) => `la clave ${k.kid} expone el parámetro privado d`))
    },
    'gateway-401-www-authenticate': async () => {
      const r = await unauth()
      const www = r.headers.get('www-authenticate') ?? ''
      return r.status === 401 && /^Bearer/i.test(www)
        ? { ok: true }
        : { ok: false, detail: `GET /tasks sin token: ${r.status}, WWW-Authenticate="${www}"` }
    },
    'gateway-cors-origin': async () => {
      const ok = await preflight(allowedOrigin)
      const evil = await preflight(EVIL_ORIGIN)
      const problems = []
      if (ok.headers.get('access-control-allow-origin') !== allowedOrigin) problems.push(`el origen del SPA no obtiene ACAO=${allowedOrigin}`)
      if (evil.headers.has('access-control-allow-origin')) problems.push('un origen ajeno recibe Access-Control-Allow-Origin')
      return failIf(problems)
    },
    'gateway-cors-no-wildcard': async () =>
      failIf([await preflight(allowedOrigin), await preflight(EVIL_ORIGIN)].filter((r) => r.headers.get('access-control-allow-origin') === '*').map(() => 'Access-Control-Allow-Origin: *')),
    'gateway-cors-no-credentials': async () =>
      failIf((await gatewayResponses()).filter((r) => r.headers.get('access-control-allow-credentials')?.toLowerCase() === 'true').map(() => 'Access-Control-Allow-Credentials: true')),
  }

  const results = []
  for (const id of CHECK_IDS) {
    try {
      results.push({ id, ...(await checks[id]()) })
    } catch (error) {
      results.push({ id, ok: false, detail: `no se pudo consultar: ${error.cause?.code ?? error.message}` })
    }
  }
  return results
}

function parseArgs(argv, env) {
  const args = { gatewayUrl: env.GATEWAY_URL, spaUrl: env.SPA_URL, spaOrigin: env.SPA_ORIGIN }
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--gateway-url') args.gatewayUrl = argv[++i]
    else if (argv[i] === '--spa-url') args.spaUrl = argv[++i]
    else if (argv[i] === '--spa-origin') args.spaOrigin = argv[++i]
    else throw new Error(`Argumento desconocido: ${argv[i]}`)
  }
  if (!args.gatewayUrl || !args.spaUrl) throw new Error('Faltan GATEWAY_URL y SPA_URL (variables de entorno o --gateway-url/--spa-url)')
  return args
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    const results = await runChecks(parseArgs(process.argv.slice(2), process.env))
    for (const r of results) process.stdout.write(`${r.ok ? 'OK  ' : 'FALLA'} ${r.id}${r.detail ? ` - ${r.detail}` : ''}\n`)
    process.exit(results.every((r) => r.ok) ? 0 : 1)
  } catch (error) {
    process.stderr.write(`${error.message}\n`)
    process.exit(2)
  }
}
