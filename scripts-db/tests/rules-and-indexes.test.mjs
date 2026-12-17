// Estructura de la base: reglas de seguridad e índices de Firestore (no hay DDL). Las reglas deben ser
// deny-all: solo el servicio Go accede, con credenciales de servidor, que ignoran las reglas.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { renderHostingConfig } from '../../infra/scripts/render-firebase-config.mjs'
import { checkDenyAllRules } from '../lib/rules-policy.mjs'

const repoRoot = fileURLToPath(new URL('../../', import.meta.url))

const read = (name) => readFileSync(fileURLToPath(new URL(`../${name}`, import.meta.url)), 'utf8')
const rulesFile = () => read('firestore.rules')

describe('firestore.rules versionado', () => {
  it('cumple la política deny-all sin problemas', () => {
    assert.deepEqual(checkDenyAllRules(rulesFile()), [])
  })

  it('declara rules_version 2 y el servicio cloud.firestore', () => {
    assert.match(rulesFile(), /rules_version\s*=\s*'2'\s*;/)
    assert.match(rulesFile(), /service\s+cloud\.firestore\s*\{/)
  })

  it('toda sentencia allow es exactamente `if false` (parseo textual estricto)', () => {
    const text = rulesFile().replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '')
    const allows = [...text.matchAll(/\ballow\b[^;]*;/g)].map((m) => m[0])
    assert.ok(allows.length >= 1, 'debe existir al menos una regla allow explícita')
    for (const allow of allows) assert.match(allow, /^allow\s+read\s*,\s*write\s*:\s*if\s+false\s*;$/, allow)
  })

  it('no menciona autenticación ni condiciones: nada que pueda abrir el acceso', () => {
    const text = rulesFile().replace(/\/\/.*$/gm, '')
    assert.doesNotMatch(text, /request\.auth|if\s+true|resource\.data|get\(|exists\(/)
  })
})

describe('checkDenyAllRules rechaza reglas que abren acceso', () => {
  const good = rulesFile()
  const mutate = (from, to) => good.replace(from, to)

  it('if true', () => assert.notDeepEqual(checkDenyAllRules(mutate('if false', 'if true')), []))
  it('request.auth != null', () =>
    assert.notDeepEqual(checkDenyAllRules(mutate('if false', 'if request.auth != null')), []))
  it('allow sin condición', () => assert.notDeepEqual(checkDenyAllRules(mutate(': if false', '')), []))
  it('una segunda regla allow abierta', () =>
    assert.notDeepEqual(
      checkDenyAllRules(mutate('allow read, write: if false;', 'allow read, write: if false;\n      allow get: if true;')),
      [],
    ))
  it('una regla abierta escondida tras un comentario de línea no engaña al parser', () =>
    assert.notDeepEqual(checkDenyAllRules(`${good}\n// allow read: if false;\nallow read: if true;`), []))
  it('sin ninguna regla allow (falta el deny explícito)', () =>
    assert.notDeepEqual(checkDenyAllRules(mutate('allow read, write: if false;', '')), []))
  it('sin rules_version', () => assert.notDeepEqual(checkDenyAllRules(mutate("rules_version = '2';", '')), []))
  it('texto vacío', () => assert.notDeepEqual(checkDenyAllRules(''), []))
})

describe('firestore.indexes.json', () => {
  const indexes = () => JSON.parse(read('firestore.indexes.json'))

  it('es JSON válido con la forma que espera firebase-tools', () => {
    assert.deepEqual(Object.keys(indexes()).sort(), ['fieldOverrides', 'indexes'])
    assert.ok(Array.isArray(indexes().indexes))
    assert.ok(Array.isArray(indexes().fieldOverrides))
  })

  it('está vacío: la única consulta (orderBy createdAt, con o sin limit/cursor) usa solo el índice automático', () => {
    assert.deepEqual(indexes(), { indexes: [], fieldOverrides: [] })
  })
})

describe('infra/firebase/firebase.json referencia las reglas e índices', () => {
  const firebaseDir = fileURLToPath(new URL('../../infra/firebase/', import.meta.url))
  const config = () => JSON.parse(readFileSync(`${firebaseDir}firebase.json`, 'utf8'))
  const target = (relative) => resolve(firebaseDir, relative)
  const here = (name) => resolve(fileURLToPath(new URL('..', import.meta.url)), name)

  it('la clave firestore apunta a los archivos de scripts-db (rutas relativas a firebase.json)', () => {
    assert.equal(target(config().firestore.rules), here('firestore.rules'))
    assert.equal(target(config().firestore.indexes), here('firestore.indexes.json'))
  })

  it('las rutas siguen resolviendo al renderizar el bundle de hosting en .deploy/hosting (como hace deploy-qa)', () => {
    // .deploy/hosting está a la misma profundidad respecto a la raíz que infra/firebase
    const rendered = renderHostingConfig(config(), { gatewayUrl: 'https://gateway.example.com' })
    assert.deepEqual(rendered.firestore, config().firestore)
    assert.equal(resolve(repoRoot, '.deploy/hosting', rendered.firestore.rules), here('firestore.rules'))
    assert.equal(resolve(repoRoot, '.deploy/hosting', rendered.firestore.indexes), here('firestore.indexes.json'))
  })
})
