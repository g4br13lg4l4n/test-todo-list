// @vitest-environment node
import { fileURLToPath } from 'node:url'
import { ESLint } from 'eslint'
import { describe, expect, it } from 'vitest'

// Comprueba que las reglas anti-XSS y de almacenamiento (apps/web/AGENTS.md) fallan de verdad.
const eslint = new ESLint({
  overrideConfigFile: fileURLToPath(new URL('../../eslint.config.js', import.meta.url)),
})

async function lint(code: string, filePath = 'src/features/demo/Demo.tsx') {
  const [result] = await eslint.lintText(code, { filePath: fileURLToPath(new URL(`../../${filePath}`, import.meta.url)) })
  return result?.messages ?? []
}
const ruleIds = (messages: Awaited<ReturnType<typeof lint>>) => messages.map((m) => m.ruleId)

describe('ESLint anti-XSS (fallan CI)', () => {
  it('prohíbe dangerouslySetInnerHTML (react/no-danger)', async () => {
    const messages = await lint(
      `export const A = ({ html }: { html: string }) => <div dangerouslySetInnerHTML={{ __html: html }} />\n`,
    )
    expect(ruleIds(messages)).toContain('react/no-danger')
  })

  it('prohíbe asignar innerHTML y outerHTML', async () => {
    for (const code of [
      `export function f(el: HTMLElement, s: string) { el.innerHTML = s }\n`,
      `export function f(el: HTMLElement, s: string) { el.outerHTML = s }\n`,
      `export function f(el: HTMLElement, s: string) { el['innerHTML'] = s }\n`,
    ]) {
      expect(ruleIds(await lint(code, 'src/features/demo/dom.ts'))).toContain('no-restricted-syntax')
    }
  })

  it('prohíbe insertAdjacentHTML y document.write', async () => {
    expect(
      ruleIds(await lint(`export const f = (el: HTMLElement, s: string) => el.insertAdjacentHTML('beforeend', s)\n`, 'src/features/demo/dom.ts')),
    ).toContain('no-restricted-syntax')
    expect(ruleIds(await lint(`export const f = (s: string) => document.write(s)\n`, 'src/features/demo/dom.ts'))).toContain(
      'no-restricted-syntax',
    )
  })

  it('prohíbe eval y new Function', async () => {
    expect(ruleIds(await lint(`export const f = (s: string) => eval(s)\n`, 'src/features/demo/e.ts'))).toContain('no-restricted-syntax')
    expect(ruleIds(await lint(`export const f = (s: string) => new Function(s)\n`, 'src/features/demo/e.ts'))).toContain('no-new-func')
    expect(ruleIds(await lint(`export const f = () => setTimeout('alert(1)', 0)\n`, 'src/features/demo/e.ts'))).toContain('no-implied-eval')
  })

  it('código seguro no produce errores', async () => {
    const messages = await lint(`export const A = ({ text }: { text: string }) => <p>{text}</p>\n`)
    expect(messages.filter((m) => m.severity === 2)).toEqual([])
  })
})

describe('ESLint: almacenamiento del navegador y @libs', () => {
  it('prohíbe localStorage, sessionStorage e indexedDB fuera del módulo de guarda', async () => {
    for (const code of [
      `export const f = () => localStorage.getItem('a')\n`,
      `export const f = () => sessionStorage.getItem('a')\n`,
      `export const f = () => window.localStorage.getItem('a')\n`,
      `export const f = () => globalThis.sessionStorage.getItem('a')\n`,
      `export const f = () => indexedDB.open('a')\n`,
    ]) {
      const ids = ruleIds(await lint(code, 'src/features/demo/store.ts'))
      expect(ids.some((id) => id === 'no-restricted-globals' || id === 'no-restricted-properties')).toBe(true)
    }
  })

  it('prohíbe document.cookie (sin cookies, ADR 0001)', async () => {
    const ids = ruleIds(await lint(`export const f = () => document.cookie\n`, 'src/features/demo/c.ts'))
    expect(ids).toContain('no-restricted-properties')
  })

  it('el módulo de guarda src/security/browser-storage.ts sí puede usar sessionStorage', async () => {
    const messages = await lint(`export const f = () => window.sessionStorage.getItem('a')\n`, 'src/security/browser-storage.ts')
    expect(messages.filter((m) => m.severity === 2)).toEqual([])
  })

  it('prohíbe importar por ruta profunda @libs/*', async () => {
    const messages = await lint(`import { Button } from '@libs/Button/Button'\nexport const A = Button\n`)
    expect(ruleIds(messages)).toContain('no-restricted-imports')
  })

  it('prohíbe importar libs por ruta relativa desde fuera de libs', async () => {
    const messages = await lint(`import { Button } from '../../libs/Button/Button'\nexport const A = Button\n`)
    expect(ruleIds(messages)).toContain('no-restricted-imports')
  })
})
