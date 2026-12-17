// Comprobaciones de invariantes de contracts/openapi/tasks.yaml que el lint
// genérico no cubre (ADR 0001, AGENTS.md raíz y de services/tasks).
// Ejecutar: pnpm test:contracts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parse } from 'yaml'

const specPath = fileURLToPath(new URL('../../contracts/openapi/tasks.yaml', import.meta.url))
const spec = parse(readFileSync(specPath, 'utf8'))
const HTTP_METHODS = ['get', 'put', 'post', 'delete', 'patch', 'options', 'head', 'trace']

const operations = () =>
  Object.entries(spec.paths ?? {}).flatMap(([path, item]) =>
    HTTP_METHODS.filter((m) => item[m]).map((m) => ({ path, method: m, op: item[m] })),
  )
const resolve = (node) => {
  if (node && node.$ref) {
    return node.$ref
      .replace(/^#\//, '')
      .split('/')
      .reduce((acc, k) => acc[k], spec)
  }
  return node
}
// Recorre todo el documento llamando a visit(clave, valor, ruta).
const walk = (node, visit, path = []) => {
  if (Array.isArray(node)) return node.forEach((v, i) => walk(v, visit, [...path, i]))
  if (node && typeof node === 'object') {
    for (const [k, v] of Object.entries(node)) {
      visit(k, v, [...path, k])
      walk(v, visit, [...path, k])
    }
  }
}

test('es OpenAPI 3.1 con info y descripción', () => {
  assert.match(spec.openapi, /^3\.1\.\d+$/)
  assert.ok(spec.info?.title && spec.info?.version && spec.info?.description)
})

test('declara exactamente las operaciones del contrato interno', () => {
  const found = Object.fromEntries(operations().map(({ path, method, op }) => [op.operationId, `${method.toUpperCase()} ${path}`]))
  assert.deepEqual(found, {
    listTasks: 'GET /tasks',
    createTask: 'POST /tasks',
    updateTask: 'PATCH /tasks/{id}',
    deleteTask: 'DELETE /tasks/{id}',
  })
})

test('todas las operaciones están documentadas (RNF-04)', () => {
  for (const { path, method, op } of operations()) {
    const id = `${method.toUpperCase()} ${path}`
    assert.ok(op.summary, `${id}: falta summary`)
    assert.ok(op.description && op.description.length > 40, `${id}: falta description`)
    assert.ok(op.tags?.length, `${id}: faltan tags`)
    for (const [code, resp] of Object.entries(op.responses ?? {})) {
      assert.ok(resolve(resp).description, `${id} ${code}: falta description`)
    }
  }
})

test('bearerAuth (JWT) declarado y aplicado globalmente', () => {
  const scheme = spec.components?.securitySchemes?.bearerAuth
  assert.equal(scheme?.type, 'http')
  assert.equal(scheme?.scheme, 'bearer')
  assert.equal(scheme?.bearerFormat, 'JWT')
  assert.match(scheme?.description ?? '', /ES256/)
  assert.match(scheme?.description ?? '', /JWKS/)
  assert.deepEqual(spec.security, [{ bearerAuth: [] }])
  for (const { path, method, op } of operations()) {
    assert.equal(op.security, undefined, `${method} ${path}: no debe sobrescribir la seguridad global`)
  }
})

test('sin cookies ni Set-Cookie ni esquemas apiKey en cookie (ADR 0001)', () => {
  for (const s of Object.values(spec.components?.securitySchemes ?? {})) {
    assert.notEqual(s.type, 'apiKey', 'no se admiten esquemas apiKey')
  }
  walk(spec, (k, v, path) => {
    assert.notEqual(String(k).toLowerCase(), 'set-cookie', `Set-Cookie en ${path.join('.')}`)
    if (k === 'in') assert.notEqual(v, 'cookie', `parámetro cookie en ${path.join('.')}`)
  })
})

test('userId no existe como parámetro, propiedad ni path (sale de sub del JWT)', () => {
  walk(spec, (k, v, path) => {
    assert.ok(!/^user_?id$/i.test(String(k)), `propiedad "${k}" en ${path.join('.')}`)
    if (k === 'name') assert.ok(!/^user_?id$/i.test(String(v)), `parámetro "${v}" en ${path.join('.')}`)
  })
  for (const p of Object.keys(spec.paths)) assert.ok(!/user/i.test(p), `ruta ${p} menciona usuario`)
})

test('esquema Task con los campos del modelo de datos', () => {
  const task = spec.components.schemas.Task
  assert.deepEqual(
    [...task.required].sort(),
    ['completed', 'createdAt', 'id', 'title', 'updatedAt'],
  )
  const p = task.properties
  assert.ok(p.title.minLength >= 1 && p.title.maxLength > p.title.minLength)
  assert.ok(p.description.maxLength > 0)
  for (const f of ['createdAt', 'updatedAt', 'completedAt']) {
    const types = [].concat(p[f].type)
    assert.ok(types.includes('string'), `${f} debe ser string`)
    assert.equal(p[f].format, 'date-time', `${f} debe ser date-time`)
  }
  assert.ok([].concat(p.completedAt.type).includes('null'), 'completedAt es nullable')
  assert.equal(p.completed.type, 'boolean')
  assert.equal(task.additionalProperties, false)
})

test('cuerpos de entrada: additionalProperties false y sin userId', () => {
  const bodies = operations()
    .filter(({ op }) => op.requestBody)
    .map(({ path, method, op }) => ({
      id: `${method} ${path}`,
      schema: resolve(op.requestBody.content['application/json'].schema),
    }))
  assert.equal(bodies.length, 2, 'createTask y updateTask llevan cuerpo')
  for (const { id, schema } of bodies) {
    assert.equal(schema.additionalProperties, false, `${id}: additionalProperties debe ser false`)
    assert.ok(!('userId' in schema.properties), `${id}: userId en el cuerpo`)
  }
  const create = resolve(spec.paths['/tasks'].post.requestBody.content['application/json'].schema)
  assert.deepEqual(create.required, ['title'])
  const update = resolve(spec.paths['/tasks/{id}'].patch.requestBody.content['application/json'].schema)
  // "Al menos un campo" es regla de dominio (422), no de esquema: con minProperties un gateway
  // que valide el body devolvería 400 y contradiría validation_failed.
  assert.equal(update.minProperties, undefined, 'PATCH vacio es 422: no declarar minProperties')
  assert.match(update.description, /al menos uno/i)
  assert.match(resolve(spec.paths['/tasks/{id}'].patch.responses['422']).description, /sin campos/i)
  assert.ok('completed' in update.properties && 'title' in update.properties && 'description' in update.properties)
})

test('esquema de error común con código estable y mensaje', () => {
  const err = spec.components.schemas.Error
  assert.ok(err.required.includes('code') && err.required.includes('message'))
  assert.ok(Array.isArray(err.properties.code.enum) && err.properties.code.enum.length >= 5, 'códigos estables enumerados')
  assert.equal(err.additionalProperties, false)
})

test('respuestas: 401 y 500 en todo; 400/404 con {id}; 204 al borrar; 404 sin filtrar existencia', () => {
  for (const { path, method, op } of operations()) {
    const id = `${method.toUpperCase()} ${path}`
    for (const code of ['401', '500']) assert.ok(op.responses[code], `${id}: falta ${code}`)
    if (path.includes('{id}')) {
      for (const code of ['400', '404']) assert.ok(op.responses[code], `${id}: falta ${code}`)
      assert.match(resolve(op.responses['404']).description, /otro usuario/i, `${id}: 404 debe cubrir tareas de otro usuario`)
    }
    if (op.requestBody) assert.ok(op.responses['400'] || op.responses['422'], `${id}: falta respuesta de validación`)
    for (const [code, resp] of Object.entries(op.responses)) {
      if (/^[45]/.test(code)) {
        const schema = resolve(resp).content?.['application/json']?.schema
        assert.equal(schema?.$ref, '#/components/schemas/Error', `${id} ${code}: debe usar el esquema Error`)
      }
    }
  }
  assert.ok(spec.paths['/tasks/{id}'].delete.responses['204'])
  assert.equal(spec.paths['/tasks/{id}'].delete.responses['204'].content, undefined)
  assert.ok(spec.paths['/tasks'].post.responses['201'])
  assert.ok(spec.paths['/tasks'].get.responses['200'])
})

test('listTasks pagina por cursor: limit (1-100, defecto 20) y cursor opaco, solo en query', () => {
  const op = spec.paths['/tasks'].get
  const params = Object.fromEntries((op.parameters ?? []).map((p) => [resolve(p).name, resolve(p)]))
  assert.deepEqual(Object.keys(params).sort(), ['cursor', 'limit'])
  for (const p of Object.values(params)) {
    assert.equal(p.in, 'query')
    assert.notEqual(p.required, true, `${p.name}: opcional`)
  }
  const limit = resolve(params.limit.schema)
  assert.equal(limit.type, 'integer')
  assert.equal(limit.minimum, 1)
  assert.equal(limit.maximum, 100)
  assert.equal(limit.default, 20)
  const cursor = resolve(params.cursor.schema)
  assert.equal(cursor.type, 'string')
  assert.equal(cursor.maxLength, 512)
  assert.ok(cursor.minLength >= 1)
  assert.ok(cursor.pattern, 'el cursor es base64url: declara su patrón')
  assert.match(op.description, /sin par[aá]metros/i, 'documenta el cambio de comportamiento sin parámetros')
})

test('TaskList expone nextCursor opcional (se omite en la última página)', () => {
  const list = spec.components.schemas.TaskList
  assert.deepEqual(list.required, ['items'])
  assert.equal(list.additionalProperties, false)
  assert.equal(list.properties.nextCursor.type, 'string')
  assert.equal(list.properties.nextCursor.maxLength, 512)
  const examples = spec.paths['/tasks'].get.responses['200'].content['application/json'].examples
  assert.ok(examples.conTareas && examples.vacia)
  const conSiguiente = Object.values(examples).filter((e) => 'nextCursor' in e.value)
  assert.ok(conSiguiente.length >= 1, 'ejemplo de página con nextCursor')
  assert.ok(!('nextCursor' in examples.vacia.value), 'la lista vacía no lleva nextCursor')
  assert.ok(!('nextCursor' in examples.conTareas.value), 'la última página no lleva nextCursor')
})

test('listTasks responde 422 validation_failed ante limit o cursor inválidos', () => {
  const resp = resolve(spec.paths['/tasks'].get.responses['422'])
  assert.equal(resp.content['application/json'].schema.$ref, '#/components/schemas/Error')
  assert.match(resp.description, /limit/)
  assert.match(resp.description, /cursor/)
  assert.ok(resp.content['application/json'].examples, '422 con ejemplos')
})

test('el cursor no lleva userId y se documenta como opaco', () => {
  const cursor = resolve(spec.paths['/tasks'].get.parameters.map(resolve).find((p) => p.name === 'cursor'))
  assert.match(cursor.description, /opaco/i)
  assert.match(cursor.description, /posici[oó]n/i)
})
