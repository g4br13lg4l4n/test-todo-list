// Invariantes de contracts/openapi/gateway.yaml (contrato PÚBLICO que consume el SPA) que el
// lint genérico no cubre: ADR 0001 (JWT sin cookies, PKCE), RF-01..08, RNF-04/05 y
// compatibilidad con el contrato interno tasks.yaml.
// Ejecutar: pnpm test:contracts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parse } from 'yaml'

const load = (rel) => parse(readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8'))
const spec = load('../../contracts/openapi/gateway.yaml')
const tasksSpec = load('../../contracts/openapi/tasks.yaml')
const HTTP_METHODS = ['get', 'put', 'post', 'delete', 'patch', 'options', 'head', 'trace']

const operationsOf = (s) =>
  Object.entries(s.paths ?? {}).flatMap(([path, item]) =>
    HTTP_METHODS.filter((m) => item[m]).map((m) => ({ path, method: m, op: item[m], id: `${m.toUpperCase()} ${path}` })),
  )
const operations = () => operationsOf(spec)
const resolveIn = (s, node) => {
  if (node && node.$ref) {
    return node.$ref
      .replace(/^#\//, '')
      .split('/')
      .reduce((acc, k) => acc[k], s)
  }
  return node
}
const resolve = (node) => resolveIn(spec, node)
const op = (operationId) => operations().find((o) => o.op.operationId === operationId)
const params = ({ path, op: o }) =>
  [...(spec.paths[path].parameters ?? []), ...(o.parameters ?? [])].map(resolve)
const jsonSchema = (resp) => resolve(resp).content?.['application/json']?.schema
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
// Forma de un esquema sin la prosa (description/examples), para compararlo con tasks.yaml.
const shape = (s, node) => {
  const n = resolveIn(s, node)
  if (Array.isArray(n)) return n.map((v) => shape(s, v))
  if (n && typeof n === 'object') {
    return Object.fromEntries(
      Object.entries(n)
        .filter(([k]) => !['description', 'example', 'examples', 'title'].includes(k))
        .map(([k, v]) => [k, k === 'properties' ? Object.fromEntries(Object.entries(v).map(([p, pv]) => [p, shape(s, pv)])) : shape(s, v)]),
    )
  }
  return n
}

const PUBLIC = ['startGoogleLogin', 'googleLoginCallback', 'exchangeToken', 'getJwks']
const GO_CODES = ['invalid_request', 'unauthorized', 'task_not_found', 'validation_failed', 'internal_error']

test('es OpenAPI 3.1 con info y descripción', () => {
  assert.match(spec.openapi, /^3\.1\.\d+$/)
  assert.ok(spec.info?.title && spec.info?.version && spec.info?.description)
})

test('declara exactamente las operaciones del contrato público', () => {
  const found = Object.fromEntries(operations().map(({ op: o, id }) => [o.operationId, id]))
  assert.deepEqual(found, {
    startGoogleLogin: 'GET /auth/google',
    googleLoginCallback: 'GET /auth/google/callback',
    exchangeToken: 'POST /auth/token',
    getJwks: 'GET /.well-known/jwks.json',
    getMe: 'GET /me',
    listTasks: 'GET /tasks',
    createTask: 'POST /tasks',
    updateTask: 'PATCH /tasks/{id}',
    deleteTask: 'DELETE /tasks/{id}',
  })
})

test('las operaciones de tareas coinciden con tasks.yaml (operationId, método y ruta)', () => {
  const internal = Object.fromEntries(operationsOf(tasksSpec).map(({ op: o, id }) => [o.operationId, id]))
  const pub = Object.fromEntries(operations().map(({ op: o, id }) => [o.operationId, id]))
  for (const [operationId, where] of Object.entries(internal)) assert.equal(pub[operationId], where, operationId)
})

test('todas las operaciones están documentadas con ejemplos (RNF-04)', () => {
  for (const { id, op: o, path } of operations()) {
    assert.ok(o.summary, `${id}: falta summary`)
    assert.ok(o.description && o.description.length > 40, `${id}: falta description`)
    assert.ok(o.tags?.length, `${id}: faltan tags`)
    for (const [code, raw] of Object.entries(o.responses ?? {})) {
      const resp = resolve(raw)
      assert.ok(resp.description, `${id} ${code}: falta description`)
      for (const [mt, media] of Object.entries(resp.content ?? {})) {
        assert.ok(media.examples || media.example, `${id} ${code} ${mt}: faltan ejemplos`)
      }
    }
    if (o.requestBody) {
      for (const [mt, media] of Object.entries(o.requestBody.content)) {
        assert.ok(media.examples || media.example, `${id} ${mt}: faltan ejemplos de petición`)
      }
    }
    for (const p of params({ path, op: o })) {
      assert.ok(p.description, `${id}: parámetro ${p.name} sin description`)
      assert.ok(p.example !== undefined || p.examples, `${id}: parámetro ${p.name} sin ejemplo`)
    }
  }
})

test('bearerAuth (JWT ES256) global; solo auth y JWKS son públicos', () => {
  const scheme = spec.components?.securitySchemes?.bearerAuth
  assert.equal(scheme?.type, 'http')
  assert.equal(scheme?.scheme, 'bearer')
  assert.equal(scheme?.bearerFormat, 'JWT')
  assert.deepEqual(spec.security, [{ bearerAuth: [] }])
  assert.deepEqual(Object.keys(spec.components.securitySchemes), ['bearerAuth'])
  for (const { id, op: o } of operations()) {
    if (PUBLIC.includes(o.operationId)) assert.deepEqual(o.security, [], `${id}: público debe declarar security: []`)
    else assert.equal(o.security, undefined, `${id}: no debe sobrescribir la seguridad global`)
  }
})

test('claims del JWT, valores propuestos de iss/aud y JWKS documentados', () => {
  const text = `${spec.components.securitySchemes.bearerAuth.description}\n${spec.info.description}`
  assert.match(text, /ES256/)
  assert.match(text, /JWKS/)
  for (const claim of ['iss', 'aud', 'sub', 'exp', 'iat', 'jti', 'kid']) {
    assert.match(text, new RegExp(`\`${claim}\``), `claim ${claim} sin documentar`)
  }
  assert.match(text, /JWT_ISSUER/)
  assert.match(text, /JWT_AUDIENCE/)
  assert.match(text, /15 min/)
  // Decisión cerrada del usuario: iss = URL pública del gateway, aud = todo-list-api-{local|qa|prod}.
  for (const aud of ['todo-list-api-local', 'todo-list-api-qa', 'todo-list-api-prod']) assert.match(text, new RegExp(aud))
  assert.doesNotMatch(text, /propuest/i, 'iss/aud son una decisión cerrada, no una propuesta')
  assert.match(text, /reutiliz|más de una vez/i, 'documentar que el código de canje es reutilizable dentro de sus 60 s')
  assert.match(text, /no se revoca|sin refresh|sin revocaci/i, 'documentar que el JWT no se revoca ni se refresca')
})

test('sin cookies: ni Set-Cookie, ni apiKey, ni parámetros cookie, ni credentials (ADR 0001)', () => {
  for (const s of Object.values(spec.components?.securitySchemes ?? {})) assert.notEqual(s.type, 'apiKey')
  walk(spec, (k, v, path) => {
    assert.notEqual(String(k).toLowerCase(), 'set-cookie', `Set-Cookie en ${path.join('.')}`)
    if (k === 'in') assert.notEqual(v, 'cookie', `parámetro cookie en ${path.join('.')}`)
  })
  assert.match(spec.info.description, /Set-Cookie/, 'documentar que ninguna respuesta lleva Set-Cookie')
})

test('sin endpoint ni campo de logout, refresh o sesión (RF-08)', () => {
  for (const p of Object.keys(spec.paths)) assert.ok(!/logout|signout|refresh|session/i.test(p), `ruta ${p}`)
  for (const { id, op: o } of operations()) assert.ok(!/logout|signout|refresh|session/i.test(o.operationId), `${id}`)
  walk(spec, (k, _v, path) => {
    assert.ok(!/refresh_?token/i.test(String(k)), `refresh token en ${path.join('.')}`)
  })
  assert.match(spec.info.description, /logout/i, 'documentar que el logout es solo del cliente')
})

test('el JWT nunca viaja en la URL: ni query ni path ni Location', () => {
  for (const o of operations()) {
    for (const p of params(o)) {
      if (p.in === 'query' || p.in === 'path') {
        assert.ok(!/jwt|access_?token|id_?token|authorization|bearer/i.test(p.name), `${o.id}: parámetro ${p.name} sugiere un token en la URL`)
        assert.ok(!/^(redirect_?uri|redirect|next|return_?to|url)$/i.test(p.name), `${o.id}: ${p.name} abriría un open redirect`)
      }
      if (p.in === 'header') assert.ok(!/^authorization$/i.test(p.name), 'Authorization va por bearerAuth, no como parámetro')
    }
  }
  for (const id of ['startGoogleLogin', 'googleLoginCallback']) {
    const resp = resolve(op(id).op.responses['302'])
    assert.ok(resp.headers?.Location, `${id}: 302 sin cabecera Location`)
    const ex = JSON.stringify(resp.headers.Location)
    assert.ok(!/access_token|eyJ[A-Za-z0-9_-]{10,}\./.test(ex), `${id}: Location con un JWT`)
  }
  const cb = JSON.stringify(resolve(op('googleLoginCallback').op.responses['302']))
  assert.match(cb, /code=/, 'el callback redirige al SPA con un code')
  assert.ok(!/[?&#]access_token=/.test(cb))
})

test('el perfil son solo name y email: sin picture ni avatar en ningún esquema, claim o ejemplo', () => {
  assert.doesNotMatch(readFileSync(fileURLToPath(new URL('../../contracts/openapi/gateway.yaml', import.meta.url)), 'utf8'), /picture|avatar|foto/i)
})

test('userId no existe como parámetro, propiedad ni path (sale de sub del JWT)', () => {
  walk(spec, (k, v, path) => {
    assert.ok(!/^user_?id$/i.test(String(k)), `propiedad "${k}" en ${path.join('.')}`)
    if (k === 'name') assert.ok(!/^user_?id$/i.test(String(v)), `parámetro "${v}" en ${path.join('.')}`)
  })
  for (const p of Object.keys(spec.paths)) assert.ok(!/user/i.test(p), `ruta ${p} menciona usuario`)
})

test('SSO: GET /auth/google exige PKCE S256 y state; el callback no recibe redirect_uri', () => {
  const o = op('startGoogleLogin')
  const q = Object.fromEntries(params(o).filter((p) => p.in === 'query').map((p) => [p.name, p]))
  for (const name of ['code_challenge', 'code_challenge_method', 'state']) {
    assert.ok(q[name]?.required, `${name} obligatorio`)
  }
  assert.deepEqual(q.code_challenge_method.schema.enum, ['S256'])
  assert.match('A'.repeat(43), new RegExp(q.code_challenge.schema.pattern), 'code_challenge S256 = 43 caracteres base64url')
  assert.ok(!new RegExp(q.code_challenge.schema.pattern).test('A'.repeat(42) + '='), 'base64url sin relleno')
  assert.ok(q.prompt && !q.prompt.required, 'prompt opcional (re-login silencioso)')
  assert.ok(q.prompt.schema.enum.includes('none'))
  assert.ok(o.op.responses['302'] && o.op.responses['400'])
  assert.equal(o.op.responses['302'].content, undefined)
  const cb = op('googleLoginCallback')
  const cq = params(cb).filter((p) => p.in === 'query').map((p) => p.name)
  for (const name of ['state']) assert.ok(cq.includes(name), `callback: falta ${name}`)
  assert.ok(cq.includes('code') && cq.includes('error'), 'callback: code y error opcionales de Google')
  assert.ok(cb.op.responses['302'] && cb.op.responses['400'])
})

test('canje POST /auth/token: code + code_verifier, JWT solo en el cuerpo', () => {
  const o = op('exchangeToken')
  const req = resolve(jsonSchema({ content: o.op.requestBody.content }))
  assert.equal(req.additionalProperties, false)
  assert.deepEqual([...req.required].sort(), ['code', 'code_verifier'])
  assert.ok(req.properties.code.maxLength > 0)
  const verifier = req.properties.code_verifier
  assert.equal(verifier.minLength, 43)
  assert.equal(verifier.maxLength, 128)
  assert.ok(new RegExp(verifier.pattern).test('A'.repeat(43)))
  assert.ok(!new RegExp(verifier.pattern).test('A'.repeat(42) + '+'), 'RFC 7636: solo [A-Za-z0-9-._~]')
  const ok = resolve(resolve(o.op.responses['200']).content['application/json'].schema)
  assert.equal(ok.additionalProperties, false)
  assert.deepEqual([...ok.required].sort(), ['access_token', 'expires_in', 'token_type'])
  assert.deepEqual(ok.properties.token_type.enum, ['Bearer'])
  assert.equal(ok.properties.access_token.type, 'string')
  const headers = resolve(o.op.responses['200']).headers ?? {}
  assert.ok(headers['Cache-Control'], '200 con Cache-Control: no-store (RFC 6749 §5.1)')
  for (const code of ['400', '500']) assert.ok(o.op.responses[code], `falta ${code}`)
  assert.match(JSON.stringify(spec.components.schemas.Error), /invalid_grant/)
  assert.ok(!o.op.responses['401'], 'un canje fallido es 400 invalid_grant: un 401 dispararía el flujo de sesión expirada del SPA')
})

test('JWKS público: solo clave pública ES256, sin la privada', () => {
  const o = op('getJwks')
  assert.deepEqual(o.op.security, [])
  const body = resolve(resolve(o.op.responses['200']).content['application/json'].schema)
  const key = resolve(body.properties.keys.items)
  assert.equal(key.additionalProperties, false)
  assert.ok(!('d' in key.properties), 'jamás exponer el parámetro privado d')
  for (const f of ['kty', 'crv', 'alg', 'kid', 'x', 'y']) assert.ok(key.properties[f], `falta ${f}`)
  assert.deepEqual(key.properties.alg.enum, ['ES256'])
  assert.deepEqual(key.properties.crv.enum, ['P-256'])
  assert.ok(resolve(o.op.responses['200']).headers?.['Cache-Control'], 'caché del JWKS documentada')
})

test('GET /me devuelve nombre y email con bearerAuth', () => {
  const o = op('getMe')
  assert.equal(o.op.security, undefined)
  const me = resolve(resolve(o.op.responses['200']).content['application/json'].schema)
  assert.equal(me.additionalProperties, false)
  assert.deepEqual([...me.required].sort(), ['email', 'name'])
  assert.deepEqual(Object.keys(me.properties).sort(), ['email', 'name'], 'decisión cerrada: solo name y email')
  assert.ok(o.op.responses['401'])
})

test('esquemas de tarea idénticos a tasks.yaml (forma, tipos y límites)', () => {
  for (const name of ['Task', 'TaskList', 'CreateTaskRequest', 'UpdateTaskRequest']) {
    assert.ok(spec.components.schemas[name], `falta ${name}`)
    assert.deepEqual(
      shape(spec, spec.components.schemas[name]),
      shape(tasksSpec, tasksSpec.components.schemas[name]),
      `${name} contradice tasks.yaml`,
    )
  }
  assert.equal(resolve(spec.components.schemas.UpdateTaskRequest).minProperties, undefined, 'PATCH vacío lo decide Go (422)')
  const same = (m, p, code) =>
    assert.equal(jsonSchema(spec.paths[p][m].responses[code]).$ref, resolveIn(tasksSpec, tasksSpec.paths[p][m].responses[code]).content['application/json'].schema.$ref)
  same('get', '/tasks', '200')
  same('post', '/tasks', '201')
  same('patch', '/tasks/{id}', '200')
  assert.deepEqual(shape(spec, spec.components.parameters.TaskId), shape(tasksSpec, tasksSpec.components.parameters.TaskId))
})

test('listTasks pagina por cursor con los mismos parámetros que tasks.yaml y documenta 400/422', () => {
  const pub = op('listTasks').op
  const internal = tasksSpec.paths['/tasks'].get
  const byName = (s, o) => Object.fromEntries((o.parameters ?? []).map((p) => [resolveIn(s, p).name, resolveIn(s, p)]))
  const pubParams = byName(spec, pub)
  const internalParams = byName(tasksSpec, internal)
  assert.deepEqual(Object.keys(pubParams).sort(), ['cursor', 'limit'])
  for (const name of ['limit', 'cursor']) {
    assert.equal(pubParams[name].in, 'query')
    assert.notEqual(pubParams[name].required, true, `${name}: opcional`)
    assert.deepEqual(shape(spec, pubParams[name].schema), shape(tasksSpec, internalParams[name].schema), `${name} contradice tasks.yaml`)
  }
  assert.equal(resolve(pubParams.limit.schema).default, 20)
  assert.match(pubParams.cursor.description, /opaco/i)
  assert.match(pub.description, /sin par[aá]metros/i, 'documenta el cambio de comportamiento sin parámetros')
  assert.doesNotMatch(pub.description, /no hay paginaci[oó]n/i)
  assert.ok(pub.responses['400'], 'un parámetro de query desconocido (p. ej. userId) es 400')
  const r422 = resolve(pub.responses['422'])
  assert.equal(jsonSchema(pub.responses['422']).$ref, '#/components/schemas/Error')
  assert.match(r422.description, /limit/)
  assert.match(r422.description, /cursor/)
  assert.ok(r422.content['application/json'].examples, '422 con ejemplos')
  const examples = pub.responses['200'].content['application/json'].examples
  assert.ok(Object.values(examples).some((e) => 'nextCursor' in e.value), 'ejemplo de página con nextCursor')
  assert.ok(!('nextCursor' in examples.vacia.value), 'la lista vacía no lleva nextCursor')
  assert.ok(!('nextCursor' in examples.conTareas.value), 'la última página no lleva nextCursor')
  assert.match(spec.components.schemas.Error.properties.code.description, /validation_failed`[\s\S]*?limit/, 'Error documenta limit/cursor en validation_failed')
})

test('entradas acotadas: additionalProperties false y límites en strings', () => {
  for (const o of operations()) {
    for (const p of params(o)) {
      const s = resolve(p.schema)
      if (s.type === 'string') assert.ok(s.maxLength || s.enum, `${o.id}: parámetro ${p.name} sin maxLength ni enum`)
    }
    if (!o.op.requestBody) continue
    const schema = resolve(jsonSchema({ content: o.op.requestBody.content }))
    assert.equal(schema.additionalProperties, false, `${o.id}: additionalProperties debe ser false`)
    for (const [name, prop] of Object.entries(schema.properties)) {
      const types = [].concat(prop.type)
      if (types.includes('string')) assert.ok(prop.maxLength, `${o.id}: ${name} sin maxLength`)
    }
  }
  const create = resolve(spec.components.schemas.CreateTaskRequest)
  assert.deepEqual(create.required, ['title'])
})

test('error común coherente con tasks.yaml y mapeo de códigos de Go', () => {
  const err = spec.components.schemas.Error
  assert.equal(err.additionalProperties, false)
  assert.ok(err.required.includes('code') && err.required.includes('message'))
  for (const c of GO_CODES) assert.ok(err.properties.code.enum.includes(c), `falta el código ${c}`)
  for (const c of ['invalid_grant', 'upstream_unavailable', 'upstream_timeout', 'payload_too_large']) {
    assert.ok(err.properties.code.enum.includes(c), `falta el código propio del gateway ${c}`)
  }
  assert.deepEqual(shape(spec, err.properties.details), shape(tasksSpec, tasksSpec.components.schemas.Error.properties.details))
  for (const c of GO_CODES) assert.match(spec.info.description, new RegExp(`\`${c}\``), `mapeo de ${c} sin documentar`)
})

test('respuestas de error: esquema Error, 401 con WWW-Authenticate, 404 idéntico, sin 403 ni 429', () => {
  for (const { id, op: o, path } of operations()) {
    const isPublic = PUBLIC.includes(o.operationId)
    assert.ok(o.responses['500'], `${id}: falta 500`)
    if (!isPublic) {
      const r401 = resolve(o.responses['401'])
      assert.ok(r401, `${id}: falta 401`)
      assert.ok(r401.headers?.['WWW-Authenticate'], `${id}: 401 sin WWW-Authenticate`)
    }
    for (const bad of ['403', '429']) assert.equal(o.responses[bad], undefined, `${id}: no debe declarar ${bad} en Fase 1`)
    for (const [code, resp] of Object.entries(o.responses)) {
      if (/^[45]/.test(code)) {
        const schema = jsonSchema(resp)
        assert.equal(schema?.$ref, '#/components/schemas/Error', `${id} ${code}: debe usar el esquema Error`)
      }
    }
    if (path.includes('{id}')) {
      for (const code of ['400', '404']) assert.ok(o.responses[code], `${id}: falta ${code}`)
      assert.match(resolve(o.responses['404']).description, /otro usuario/i, `${id}: 404 debe cubrir tareas de otro usuario`)
    }
    if (path.startsWith('/tasks')) for (const code of ['502', '504']) assert.ok(o.responses[code], `${id}: falta ${code}`)
    if (o.requestBody) assert.ok(o.responses['400'], `${id}: falta 400`)
  }
  for (const id of ['createTask', 'updateTask']) {
    for (const code of ['413', '422']) assert.ok(op(id).op.responses[code], `${id}: falta ${code}`)
  }
  assert.ok(op('deleteTask').op.responses['204'])
  assert.equal(op('deleteTask').op.responses['204'].content, undefined)
  assert.ok(op('createTask').op.responses['201'])
})

test('cabeceras: X-Content-Type-Options nosniff en toda respuesta; CORS sin credentials', () => {
  for (const { id, op: o } of operations()) {
    for (const [code, raw] of Object.entries(o.responses)) {
      const h = resolve(raw).headers ?? {}
      const nosniff = Object.keys(h).find((k) => k.toLowerCase() === 'x-content-type-options')
      assert.ok(nosniff, `${id} ${code}: falta X-Content-Type-Options`)
      assert.deepEqual(resolve(h[nosniff]).schema.enum, ['nosniff'])
    }
  }
  const d = spec.info.description
  assert.match(d, /Access-Control-Allow-Origin/)
  assert.match(d, /Authorization/)
  assert.match(d, /Access-Control-Allow-Credentials/)
  assert.match(d, /origen exacto/i)
  assert.ok(!/Access-Control-Allow-Origin:\s*\*/.test(d), 'sin comodín en CORS')
})

test('toda operación declara una respuesta de éxito (2XX, o 302 en el login) y 4XX salvo el JWKS', () => {
  for (const { id, op: o } of operations()) {
    const codes = Object.keys(o.responses)
    assert.ok(codes.some((c) => /^2/.test(c) || (c === '302' && /^startGoogleLogin|googleLoginCallback$/.test(o.operationId))), `${id}: sin respuesta de éxito`)
    if (o.operationId !== 'getJwks') assert.ok(codes.some((c) => /^4/.test(c)), `${id}: sin respuesta 4XX`)
  }
})
