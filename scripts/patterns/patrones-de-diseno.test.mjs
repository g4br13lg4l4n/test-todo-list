// Guardia del requisito del examen: al menos 2 patrones de diseño por capa (front y back), señalados en el
// código. Cada anotación es un comentario de cabecera con el formato
//   Patrón de diseño: <Nombre> — <rol que cumple aquí y por qué>
// Solo cuentan archivos de producción (no pruebas, ayudantes de prueba ni tipos generados).
// Ejecutar: pnpm test:patterns
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../../', import.meta.url))
const MIN_PER_LAYER = 2
const MARK = 'Patrón de diseño:'
const WELL_FORMED = /Patrón de diseño: [^\s—][^—]*? — \S/

const isProdTs = (file) => /\.(ts|tsx)$/.test(file) && !/\.test\.(ts|tsx)$/.test(file) && !file.endsWith('.d.ts')
const isProdGo = (file) => file.endsWith('.go') && !file.endsWith('_test.go')

const layers = [
  { name: 'front (apps/web/src)', dir: 'apps/web/src', prod: isProdTs, skipDirs: ['test'] },
  { name: 'gateway (apps/gateway/src)', dir: 'apps/gateway/src', prod: isProdTs, skipDirs: [] },
  { name: 'Go (services/tasks)', dir: 'services/tasks', prod: isProdGo, skipDirs: [] },
]

function* walk(dir, skipDirs) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || skipDirs.includes(entry.name)) continue
      yield* walk(path, skipDirs)
    } else {
      yield path
    }
  }
}

function annotations(layer) {
  const found = []
  for (const file of walk(join(root, layer.dir), layer.skipDirs)) {
    if (!layer.prod(file)) continue
    const lines = readFileSync(file, 'utf8').split(/\r?\n/)
    lines.forEach((text, index) => {
      if (text.includes(MARK)) found.push({ file: relative(root, file).split(sep).join('/'), line: index + 1, text: text.trim() })
    })
  }
  return found
}

for (const layer of layers) {
  test(`${layer.name}: al menos ${MIN_PER_LAYER} anotaciones "${MARK}" en código de producción`, () => {
    const found = annotations(layer)
    assert.ok(
      found.length >= MIN_PER_LAYER,
      `Hay ${found.length} anotaciones en ${layer.dir}; el examen exige al menos ${MIN_PER_LAYER}.`,
    )
  })

  test(`${layer.name}: toda anotación sigue el formato "${MARK} <Nombre> — <rol>"`, () => {
    const malformed = annotations(layer).filter(({ text }) => !WELL_FORMED.test(text))
    assert.deepEqual(malformed, [], 'Anotaciones mal formadas (falta nombre, "—" o rol).')
  })
}

test('docs/patrones-de-diseno.md existe y sus enlaces relativos apuntan a archivos reales', () => {
  const doc = join(root, 'docs/patrones-de-diseno.md')
  assert.ok(existsSync(doc), 'Falta docs/patrones-de-diseno.md')
  const text = readFileSync(doc, 'utf8')
  const links = [...text.matchAll(/\]\((\.\.?\/[^)\s#]+)(?:#[^)]*)?\)/g)].map((m) => m[1])
  assert.ok(links.length >= MIN_PER_LAYER * layers.length, 'La tabla debe enlazar al menos 2 archivos por capa.')
  const missing = links.filter((link) => !existsSync(resolve(dirname(doc), link)))
  assert.deepEqual(missing, [], 'Enlaces rotos en docs/patrones-de-diseno.md')
})
