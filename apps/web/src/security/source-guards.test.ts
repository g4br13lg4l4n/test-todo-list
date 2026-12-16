// @vitest-environment node
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

// Segunda línea de defensa, independiente de ESLint: recorre el código de producción.
const root = fileURLToPath(new URL('../../', import.meta.url))
const srcDir = join(root, 'src')

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    return statSync(path).isDirectory() ? walk(path) : [path]
  })
}

const rel = (path: string) => relative(root, path).split(sep).join('/')
// Los comentarios pueden nombrar lo prohibido (para explicarlo); solo importa el código.
const stripComments = (code: string) => code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
const production = walk(srcDir)
  .filter((p) => /\.(ts|tsx)$/.test(p) && !/\.test\.(ts|tsx)$/.test(p) && !rel(p).startsWith('src/test/') && !rel(p).endsWith('.d.ts'))
  .map((path) => ({ path: rel(path), text: stripComments(readFileSync(path, 'utf8')) }))

describe('guardas del código de producción', () => {
  it('hay código de producción que revisar', () => {
    expect(production.length).toBeGreaterThan(0)
  })

  it('solo src/security/browser-storage.ts menciona localStorage, sessionStorage o indexedDB', () => {
    const offenders = production
      .filter(({ path, text }) => path !== 'src/security/browser-storage.ts' && /\b(localStorage|sessionStorage|indexedDB)\b/.test(text))
      .map(({ path }) => path)

    expect(offenders).toEqual([])
  })

  it('browser-storage.ts no usa localStorage ni indexedDB', () => {
    const storage = production.find(({ path }) => path === 'src/security/browser-storage.ts')

    expect(storage).toBeDefined()
    expect(storage!.text).not.toMatch(/\b(localStorage|indexedDB)\b/)
  })

  it('ningún código usa cookies (ADR 0001) ni credentials: include', () => {
    const offenders = production
      .filter(({ text }) => /document\.cookie|credentials:\s*['"]include['"]/.test(text))
      .map(({ path }) => path)

    expect(offenders).toEqual([])
  })

  it('AC-28 (login): ninguna dirección del gateway ni URL absoluta escrita en el código; la base sale de VITE_GATEWAY_URL', () => {
    const offenders = production.filter(({ text }) => /https?:\/\/|\blocalhost\b|127\.0\.0\.1/.test(text)).map(({ path }) => path)

    expect(offenders).toEqual([])
    expect(production.some(({ text }) => text.includes('VITE_GATEWAY_URL'))).toBe(true)
  })

  it('ningún código usa innerHTML, outerHTML, dangerouslySetInnerHTML ni eval', () => {
    const offenders = production
      .filter(({ text }) => /\b(innerHTML|outerHTML|dangerouslySetInnerHTML|insertAdjacentHTML)\b|\beval\s*\(/.test(text))
      .map(({ path }) => path)

    expect(offenders).toEqual([])
  })
})

describe('CSP: style-src \'self\' (handoff infra-a-ui-csp-estilos-y-gateway-url)', () => {
  it('ningún JSX usa el atributo style: los estilos son clases de Tailwind', () => {
    const offenders = production.filter(({ text }) => /<[A-Za-z][^>]*\sstyle=/.test(text) || /\bstyle=\{/.test(text)).map(({ path }) => path)

    expect(offenders).toEqual([])
  })

  it('Font Awesome desactiva la inyección de <style> y empaqueta su CSS con Vite', () => {
    const icon = production.find(({ path }) => path === 'src/libs/Icon/Icon.tsx')

    expect(icon?.text).toMatch(/config\.autoAddCss\s*=\s*false/)
    expect(icon?.text).toContain("'@fortawesome/fontawesome-svg-core/styles.css'")
  })
})

describe('CSP: script-src \'self\' (apps/web/AGENTS.md)', () => {
  const html = readFileSync(join(root, 'index.html'), 'utf8')

  it('index.html no tiene scripts inline: todo <script> carga un archivo propio', () => {
    const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)]

    expect(scripts.length).toBeGreaterThan(0)
    for (const [, attrs, body] of scripts) {
      expect(attrs).toMatch(/\bsrc="\/[^"]+"/)
      expect(body!.trim()).toBe('')
    }
  })

  it('index.html no carga nada de otro origen (sin CDN) ni usa manejadores inline', () => {
    expect(html).not.toMatch(/(src|href)=["']?(https?:)?\/\//i)
    expect(html).not.toMatch(/\son[a-z]+=/i)
  })
})
