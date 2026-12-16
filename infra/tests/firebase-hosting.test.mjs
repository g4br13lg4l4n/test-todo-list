// Política de cabeceras del hosting del SPA (RNF-05, apps/web/AGENTS.md). Se prueba la config versionada,
// el validador (mutaciones que deben ser rechazadas) y el renderizado por ambiente.
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { checkHostingConfig, GATEWAY_PLACEHOLDER, parseCsp } from '../scripts/lib/hosting-policy.mjs'
import { normalizeGatewayOrigin, renderHostingConfig, writeHostingBundle } from '../scripts/render-firebase-config.mjs'

const firebaseJson = (path) => JSON.parse(readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8'))
const committed = () => firebaseJson('../firebase/firebase.json')
const clone = (value) => structuredClone(value)

const globalHeaders = (config) => config.hosting.headers.find((entry) => entry.source === '**').headers
const findHeader = (headers, key) => headers.find((h) => h.key.toLowerCase() === key.toLowerCase())

describe('firebase.json versionado', () => {
  it('cumple la política de cabeceras sin problemas', () => {
    assert.deepEqual(checkHostingConfig(committed()), [])
  })

  it('reescribe cualquier ruta a index.html (SPA)', () => {
    assert.deepEqual(committed().hosting.rewrites, [{ source: '**', destination: '/index.html' }])
  })

  it('arranca en QA como Content-Security-Policy-Report-Only (y no en enforce)', () => {
    const headers = globalHeaders(committed())
    assert.ok(findHeader(headers, 'Content-Security-Policy-Report-Only'))
    assert.equal(findHeader(headers, 'Content-Security-Policy'), undefined)
  })

  it('la CSP fija script-src a self y connect-src al origen del gateway (placeholder)', () => {
    const csp = parseCsp(findHeader(globalHeaders(committed()), 'Content-Security-Policy-Report-Only').value)
    assert.deepEqual(csp['script-src'], ["'self'"])
    assert.deepEqual(csp['connect-src'], [GATEWAY_PLACEHOLDER])
    assert.deepEqual(csp['object-src'], ["'none'"])
    assert.deepEqual(csp['base-uri'], ["'none'"])
    assert.deepEqual(csp['frame-ancestors'], ["'none'"])
    assert.deepEqual(csp['form-action'], ["'self'"])
  })

  it('caché inmutable solo para /assets/** y no-cache para el resto, declarado después', () => {
    const { headers } = committed().hosting
    const generic = headers.findIndex((e) => e.source === '**' && findHeader(e.headers, 'Cache-Control'))
    const assets = headers.findIndex((e) => e.source === '/assets/**')
    assert.ok(generic >= 0 && assets > generic, 'la regla de /assets/** debe ir después de la general')
    assert.match(findHeader(headers[generic].headers, 'Cache-Control').value, /no-cache/)
    assert.match(findHeader(headers[assets].headers, 'Cache-Control').value, /max-age=31536000.*immutable/)
  })

  it('.firebaserc usa un placeholder, no un id de proyecto real', () => {
    const rc = firebaseJson('../firebase/.firebaserc')
    assert.match(rc.projects.qa, /^REPLACE_WITH_/)
  })
})

describe('Permissions-Policy solo usa funciones que los navegadores reconocen', () => {
  it('no declara interest-cohort (FLoC se retiró de Chrome y la consola avisa de una función desconocida)', () => {
    const value = findHeader(globalHeaders(committed()), 'Permissions-Policy').value
    assert.doesNotMatch(value, /interest-cohort/i)
  })

  it('sigue denegando cámara, micrófono, geolocalización y pagos', () => {
    const value = findHeader(globalHeaders(committed()), 'Permissions-Policy').value
    for (const feature of ['camera', 'microphone', 'geolocation', 'payment']) {
      assert.match(value, new RegExp(feature + '=\\(\\)'))
    }
  })
})

describe('checkHostingConfig rechaza configuraciones inseguras', () => {
  const required = [
    'Content-Security-Policy-Report-Only',
    'X-Content-Type-Options',
    'Referrer-Policy',
    'Permissions-Policy',
    'Strict-Transport-Security',
    'X-Frame-Options',
  ]
  for (const key of required) {
    it(`falla si falta ${key}`, () => {
      const config = clone(committed())
      const entry = config.hosting.headers.find((e) => e.source === '**')
      entry.headers = entry.headers.filter((h) => h.key.toLowerCase() !== key.toLowerCase())
      assert.ok(checkHostingConfig(config).some((p) => p.toLowerCase().includes(key.toLowerCase())), key)
    })
  }

  const mutateCsp = (fn) => {
    const config = clone(committed())
    const header = findHeader(globalHeaders(config), 'Content-Security-Policy-Report-Only')
    header.value = fn(header.value)
    return config
  }
  const bad = {
    "'unsafe-inline' en script-src": (v) => v.replace("script-src 'self'", "script-src 'self' 'unsafe-inline'"),
    "'unsafe-eval' en script-src": (v) => v.replace("script-src 'self'", "script-src 'self' 'unsafe-eval'"),
    'comodín en script-src': (v) => v.replace("script-src 'self'", "script-src 'self' *"),
    'esquema https: en script-src': (v) => v.replace("script-src 'self'", "script-src 'self' https:"),
    'CDN en script-src': (v) => v.replace("script-src 'self'", "script-src 'self' https://cdn.jsdelivr.net"),
    'nonce/hash no permitidos': (v) => v.replace("script-src 'self'", "script-src 'self' 'nonce-abc'"),
    'connect-src con comodín': (v) => v.replace(GATEWAY_PLACEHOLDER, '*'),
    'connect-src con self extra': (v) => v.replace(GATEWAY_PLACEHOLDER, `'self' ${GATEWAY_PLACEHOLDER}`),
    'object-src distinto de none': (v) => v.replace("object-src 'none'", "object-src 'self'"),
    'sin base-uri': (v) => v.replace("base-uri 'none'; ", ''),
    'frame-ancestors abierto': (v) => v.replace("frame-ancestors 'none'", 'frame-ancestors *'),
    'form-action abierto': (v) => v.replace("form-action 'self'", 'form-action *'),
    'sin script-src (cae en default-src)': (v) => v.replace(/script-src [^;]+; /, ''),
  }
  for (const [name, fn] of Object.entries(bad)) {
    it(`falla con ${name}`, () => {
      assert.ok(checkHostingConfig(mutateCsp(fn)).length > 0, name)
    })
  }

  it('falla si nosniff no es nosniff', () => {
    const config = clone(committed())
    findHeader(globalHeaders(config), 'X-Content-Type-Options').value = 'sniff'
    assert.ok(checkHostingConfig(config).length > 0)
  })

  it('falla si HSTS tiene una vigencia corta', () => {
    const config = clone(committed())
    findHeader(globalHeaders(config), 'Strict-Transport-Security').value = 'max-age=60'
    assert.ok(checkHostingConfig(config).length > 0)
  })

  it('falla si no hay reescritura SPA', () => {
    const config = clone(committed())
    config.hosting.rewrites = []
    assert.ok(checkHostingConfig(config).length > 0)
  })

  it('falla si assets con hash no tienen caché larga', () => {
    const config = clone(committed())
    config.hosting.headers = config.hosting.headers.filter((e) => e.source !== '/assets/**')
    assert.ok(checkHostingConfig(config).length > 0)
  })
})

describe('normalizeGatewayOrigin', () => {
  it('acepta https y devuelve solo el origen', () => {
    assert.equal(normalizeGatewayOrigin('https://gateway-qa-abc-uc.a.run.app'), 'https://gateway-qa-abc-uc.a.run.app')
    assert.equal(normalizeGatewayOrigin('https://gateway-qa-abc-uc.a.run.app/'), 'https://gateway-qa-abc-uc.a.run.app')
  })

  it('acepta http solo hacia localhost', () => {
    assert.equal(normalizeGatewayOrigin('http://localhost:3000'), 'http://localhost:3000')
    assert.throws(() => normalizeGatewayOrigin('http://gateway.example.com'))
  })

  for (const raw of ['', '*', 'https://*.example.com', 'https://a.example.com/api', 'https://a.example.com?x=1',
    "https://a.example.com; script-src *", 'https://a.example.com https://b.example.com', 'javascript:alert(1)', GATEWAY_PLACEHOLDER]) {
    it(`rechaza ${JSON.stringify(raw)}`, () => {
      assert.throws(() => normalizeGatewayOrigin(raw))
    })
  }
})

describe('renderHostingConfig', () => {
  const gateway = 'https://gateway-qa-abc-uc.a.run.app'

  it('sustituye el placeholder por el origen del gateway y sigue cumpliendo la política', () => {
    const config = renderHostingConfig(committed(), { gatewayUrl: gateway })
    const csp = parseCsp(findHeader(globalHeaders(config), 'Content-Security-Policy-Report-Only').value)
    assert.deepEqual(csp['connect-src'], [gateway])
    assert.deepEqual(checkHostingConfig(config, { allowPlaceholder: false }), [])
    assert.ok(!JSON.stringify(config).includes(GATEWAY_PLACEHOLDER))
  })

  it('--enforce pasa de Report-Only a Content-Security-Policy', () => {
    const config = renderHostingConfig(committed(), { gatewayUrl: gateway, enforce: true })
    const headers = globalHeaders(config)
    assert.equal(findHeader(headers, 'Content-Security-Policy-Report-Only'), undefined)
    assert.ok(findHeader(headers, 'Content-Security-Policy'))
    assert.deepEqual(checkHostingConfig(config, { allowPlaceholder: false }), [])
  })

  it('rechaza un gateway inválido', () => {
    assert.throws(() => renderHostingConfig(committed(), { gatewayUrl: '*' }))
  })

  it('writeHostingBundle escribe firebase.json y .firebaserc con el proyecto indicado', () => {
    const dir = mkdtempSync(join(tmpdir(), 'hosting-'))
    try {
      writeHostingBundle({ gatewayUrl: gateway, outDir: dir, projectId: 'demo-project-qa' })
      const written = JSON.parse(readFileSync(join(dir, 'firebase.json'), 'utf8'))
      assert.deepEqual(checkHostingConfig(written, { allowPlaceholder: false }), [])
      assert.equal(JSON.parse(readFileSync(join(dir, '.firebaserc'), 'utf8')).projects.default, 'demo-project-qa')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
