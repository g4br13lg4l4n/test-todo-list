// Datos de ejemplo: cumplen el modelo real de users/{uid}/tasks/{taskId} (docs/analisis-requerimientos.md,
// services/tasks/internal/adapters/firestore/repository.go) y los límites del dominio.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { MAX_DESCRIPTION, MAX_TITLE, SEED_COUNT, buildSeedTasks, validateTaskFields, validateUid } from '../lib/tasks.mjs'

const runes = (s) => [...s].length
const tasks = buildSeedTasks('user-123')

describe('buildSeedTasks', () => {
  it('genera al menos 25 tareas (para probar paginación) y SEED_COUNT coincide', () => {
    assert.ok(tasks.length >= 25)
    assert.equal(tasks.length, SEED_COUNT)
  })

  it('cada documento cumple el modelo y los límites (title 1-200, description <= 2000)', () => {
    for (const task of tasks) assert.deepEqual(validateTaskFields(task.fields), [], task.id)
  })

  it('solo usa los campos del modelo', () => {
    const allowed = ['title', 'description', 'completed', 'completedAt', 'createdAt', 'updatedAt']
    for (const { fields } of tasks) for (const key of Object.keys(fields)) assert.ok(allowed.includes(key), key)
  })

  it('las rutas son users/{uid}/tasks/{id} y no guardan el userId en el documento', () => {
    for (const task of tasks) {
      assert.equal(task.path, `users/user-123/tasks/${task.id}`)
      assert.ok(!('userId' in task.fields) && !('uid' in task.fields))
    }
  })

  it('mezcla completadas y pendientes; completedAt solo existe en las completadas', () => {
    const done = tasks.filter((t) => t.fields.completed)
    assert.ok(done.length >= 5 && done.length < tasks.length - 5)
    for (const { fields } of tasks) assert.equal('completedAt' in fields, fields.completed)
  })

  it('hay tareas sin descripción (campo omitido, como hace omitempty en Go), una de 2000 y un título de 200', () => {
    assert.ok(tasks.some((t) => !('description' in t.fields)))
    assert.ok(tasks.some((t) => runes(t.fields.description ?? '') === MAX_DESCRIPTION))
    assert.ok(tasks.some((t) => runes(t.fields.title) === MAX_TITLE))
  })

  it('incluye un título con caracteres especiales (HTML, comillas, unicode) para probar que se muestra como texto', () => {
    assert.ok(tasks.some((t) => /<script>/.test(t.fields.title) && /["'&]/.test(t.fields.title) && /[^\x00-\x7f]/.test(t.fields.title)))
  })

  it('createdAt distintos y estrictamente crecientes: el orden por createdAt es estable', () => {
    const times = tasks.map((t) => t.fields.createdAt.getTime())
    assert.equal(new Set(times).size, times.length)
    assert.deepEqual([...times].sort((a, b) => a - b), times)
  })

  it('es determinístico: dos llamadas producen exactamente lo mismo (ids y fechas)', () => {
    assert.deepEqual(buildSeedTasks('user-123'), buildSeedTasks('user-123'))
    assert.deepEqual(
      tasks.map((t) => t.id),
      buildSeedTasks('otro-usuario').map((t) => t.id),
    )
  })

  it('los ids son únicos y válidos como id de documento de Firestore', () => {
    assert.equal(new Set(tasks.map((t) => t.id)).size, tasks.length)
    for (const { id } of tasks) assert.match(id, /^[A-Za-z0-9_-]+$/)
  })

  it('el uid nunca viene de los datos: uid inválido lanza', () => {
    for (const bad of ['', 'a/b', '.', '..', '__x__', ' ', undefined, 'x'.repeat(1501)]) {
      assert.throws(() => buildSeedTasks(bad), /uid/i, String(bad))
    }
  })
})

describe('validateTaskFields rechaza documentos fuera del modelo', () => {
  const ok = () => structuredClone(tasks[0].fields)
  const withDates = (f) => ({ ...f, createdAt: new Date(f.createdAt), updatedAt: new Date(f.updatedAt) })
  const bad = (mutation) => validateTaskFields(mutation(withDates(ok())))

  it('acepta un documento válido', () => assert.deepEqual(validateTaskFields(withDates(ok())), []))
  it('título vacío', () => assert.notDeepEqual(bad((f) => ({ ...f, title: '' })), []))
  it('título de solo espacios', () => assert.notDeepEqual(bad((f) => ({ ...f, title: '   ' })), []))
  it('título de 201', () => assert.notDeepEqual(bad((f) => ({ ...f, title: 'a'.repeat(201) })), []))
  it('descripción de 2001', () => assert.notDeepEqual(bad((f) => ({ ...f, description: 'a'.repeat(2001) })), []))
  it('completed no booleano', () => assert.notDeepEqual(bad((f) => ({ ...f, completed: 'yes' })), []))
  it('completed sin completedAt', () => assert.notDeepEqual(bad((f) => ({ ...f, completed: true, completedAt: undefined })), []))
  it('completedAt con completed=false', () =>
    assert.notDeepEqual(bad((f) => ({ ...f, completed: false, completedAt: new Date() })), []))
  it('updatedAt anterior a createdAt', () =>
    assert.notDeepEqual(bad((f) => ({ ...f, updatedAt: new Date(f.createdAt.getTime() - 1) })), []))
  it('campo desconocido', () => assert.notDeepEqual(bad((f) => ({ ...f, userId: 'x' })), []))
  it('fecha no Date', () => assert.notDeepEqual(bad((f) => ({ ...f, createdAt: '2026-01-01' })), []))
})

describe('validateUid', () => {
  it('acepta ids reales de Google (numéricos) y ids de prueba', () => {
    assert.equal(validateUid('104857293847562938475'), '104857293847562938475')
    assert.equal(validateUid('demo-user'), 'demo-user')
  })
})
