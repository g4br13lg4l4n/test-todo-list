// Política de cabeceras del hosting del SPA (RNF-05; apps/web/AGENTS.md). Fuente única que usan el test
// de la config versionada y el script de renderizado por ambiente.

/** Valor de connect-src en la config versionada; se sustituye por el origen del gateway de cada ambiente. */
export const GATEWAY_PLACEHOLDER = '__GATEWAY_ORIGIN__'

export const CSP_REPORT_ONLY = 'Content-Security-Policy-Report-Only'
export const CSP_ENFORCE = 'Content-Security-Policy'

const SELF = "'self'"
const NONE = "'none'"

/** `a b; c d` -> `{ a: ['b'], c: ['d'] }` (nombres en minúsculas). */
export function parseCsp(value) {
  const directives = {}
  for (const part of value.split(';')) {
    const tokens = part.trim().split(/\s+/).filter(Boolean)
    if (tokens.length === 0) continue
    const [name, ...sources] = tokens
    directives[name.toLowerCase()] = sources
  }
  return directives
}

const headerValue = (headers, key) => headers.find((h) => h.key.toLowerCase() === key.toLowerCase())?.value

/** Origen válido para connect-src: https, o http solo hacia localhost; sin ruta, comodín ni listas. */
export function isGatewayOrigin(source) {
  let url
  try {
    url = new URL(source)
  } catch {
    return false
  }
  if (url.origin !== source || source.includes('*')) return false
  return url.protocol === 'https:' || (url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname))
}

function checkCsp(value, { allowPlaceholder }, problems) {
  const csp = parseCsp(value)
  if (/'unsafe-(inline|eval)'/.test(value)) problems.push("CSP: no se admite 'unsafe-inline' ni 'unsafe-eval'")

  const script = csp['script-src']
  if (!script) problems.push('CSP: falta script-src (no puede depender de default-src)')
  else if (script.length !== 1 || script[0] !== SELF) {
    problems.push(`CSP: script-src debe ser exactamente 'self' (sin comodines, esquemas, CDN, nonce ni hash); es: ${script.join(' ')}`)
  }

  const connect = csp['connect-src']
  const okConnect =
    connect?.length === 1 && ((allowPlaceholder && connect[0] === GATEWAY_PLACEHOLDER) || isGatewayOrigin(connect[0]))
  if (!okConnect) problems.push(`CSP: connect-src debe ser solo el origen del gateway; es: ${connect?.join(' ') ?? '(ausente)'}`)

  const exact = { 'object-src': [NONE], 'base-uri': [NONE], 'frame-ancestors': [NONE], 'form-action': [SELF] }
  for (const [name, expected] of Object.entries(exact)) {
    const actual = csp[name]
    if (!actual || actual.length !== expected.length || actual[0] !== expected[0]) {
      problems.push(`CSP: ${name} debe ser ${expected.join(' ')}; es: ${actual?.join(' ') ?? '(ausente)'}`)
    }
  }
  for (const [name, sources] of Object.entries(csp)) {
    if (sources.includes('*')) problems.push(`CSP: comodín en ${name}`)
  }
}

/**
 * Devuelve la lista de incumplimientos de la config de hosting (vacía si cumple).
 * `allowPlaceholder: false` exige un origen real en connect-src (configuración ya renderizada).
 */
export function checkHostingConfig(config, { allowPlaceholder = true } = {}) {
  const problems = []
  const hosting = config?.hosting
  if (!hosting || typeof hosting !== 'object') return ['falta la clave hosting']

  const rewrite = (hosting.rewrites ?? []).find((r) => r.source === '**')
  if (rewrite?.destination !== '/index.html') problems.push('falta la reescritura SPA ** -> /index.html')

  const headersByRule = hosting.headers ?? []
  const generalIndex = headersByRule.findIndex((r) => r.source === '**')
  const general = headersByRule[generalIndex]?.headers
  if (!general) return [...problems, 'falta la regla de cabeceras para source "**"']

  const cspReportOnly = headerValue(general, CSP_REPORT_ONLY)
  const cspEnforce = headerValue(general, CSP_ENFORCE)
  if (cspReportOnly === undefined && cspEnforce === undefined) {
    problems.push(`falta la cabecera ${CSP_REPORT_ONLY} (o ${CSP_ENFORCE} en enforce)`)
  } else if (cspReportOnly !== undefined && cspEnforce !== undefined) {
    problems.push('hay Content-Security-Policy y Content-Security-Policy-Report-Only a la vez: elige una')
  } else {
    checkCsp(cspReportOnly ?? cspEnforce, { allowPlaceholder }, problems)
  }

  if (headerValue(general, 'X-Content-Type-Options')?.toLowerCase() !== 'nosniff') {
    problems.push('X-Content-Type-Options debe ser nosniff')
  }
  if (!headerValue(general, 'Referrer-Policy')) problems.push('falta Referrer-Policy')
  if (!headerValue(general, 'Permissions-Policy')) problems.push('falta Permissions-Policy')
  if (headerValue(general, 'X-Frame-Options')?.toUpperCase() !== 'DENY') {
    problems.push('X-Frame-Options debe ser DENY (frame-ancestors se ignora en Report-Only)')
  }
  const hsts = headerValue(general, 'Strict-Transport-Security')
  const maxAge = Number(/max-age=(\d+)/i.exec(hsts ?? '')?.[1] ?? 0)
  if (maxAge < 31_536_000) problems.push('falta Strict-Transport-Security con max-age >= 31536000')

  if (!headerValue(general, 'Cache-Control')?.includes('no-cache')) {
    problems.push('la regla general debe llevar Cache-Control: no-cache (index.html y rutas del SPA)')
  }
  const assetsIndex = headersByRule.findIndex((r) => r.source === '/assets/**')
  const assetCache = headerValue(headersByRule[assetsIndex]?.headers ?? [], 'Cache-Control') ?? ''
  if (!/max-age=31536000/.test(assetCache) || !/immutable/.test(assetCache)) {
    problems.push('/assets/** debe llevar Cache-Control con max-age=31536000 e immutable')
  } else if (assetsIndex < generalIndex) {
    problems.push('la regla de /assets/** debe declararse después de la general para sobrescribir su Cache-Control')
  }

  return problems
}
