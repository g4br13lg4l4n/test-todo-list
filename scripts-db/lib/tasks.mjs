// Datos de ejemplo de users/{uid}/tasks/{taskId}. Modelo (docs/analisis-requerimientos.md; adaptador
// services/tasks/internal/adapters/firestore/repository.go): title, description?, completed, completedAt?,
// createdAt, updatedAt. El userId no se guarda en el documento: está en la ruta. Límites del dominio Go
// (services/tasks/internal/domain/task.go): title 1-200 runas (tras TrimSpace), description <= 2000 runas.

export const MAX_TITLE = 200
export const MAX_DESCRIPTION = 2000
export const SEED_COUNT = 30

const FIELDS = ['title', 'description', 'completed', 'completedAt', 'createdAt', 'updatedAt']
const MINUTE = 60_000
const HOUR = 60 * MINUTE
// Fecha fija: los datos no dependen del reloj, así que cada ejecución escribe exactamente lo mismo.
const BASE = Date.UTC(2026, 0, 5, 9, 0, 0)

const runes = (s) => [...s].length
const pad = (n) => String(n).padStart(2, '0')

/** Mismas restricciones que `validSegment` del adaptador Go (más un tope de longitud: Firestore admite 1500 bytes). */
export function validateUid(uid) {
  if (
    typeof uid !== 'string' ||
    uid.trim() === '' ||
    uid !== uid.trim() ||
    uid === '.' ||
    uid === '..' ||
    uid.includes('/') ||
    (uid.startsWith('__') && uid.endsWith('__')) ||
    Buffer.byteLength(uid) > 1500
  ) {
    throw new Error('uid inválido: debe ser un id de documento de Firestore (sin "/", sin espacios, ni "." / "..", ni __x__)')
  }
  return uid
}

/** Problemas de un documento respecto al modelo y los límites (lista vacía = válido). */
export function validateTaskFields(fields) {
  const problems = []
  for (const key of Object.keys(fields)) if (!FIELDS.includes(key)) problems.push(`campo desconocido: ${key}`)

  const { title, description, completed, completedAt, createdAt, updatedAt } = fields
  if (typeof title !== 'string' || title.trim() === '') problems.push('title es obligatorio')
  else if (title !== title.trim()) problems.push('title no debe llevar espacios en los extremos')
  else if (runes(title) > MAX_TITLE) problems.push(`title supera ${MAX_TITLE}`)
  if ('description' in fields) {
    if (typeof description !== 'string' || description === '') problems.push('description, si existe, es un texto no vacío')
    else if (runes(description) > MAX_DESCRIPTION) problems.push(`description supera ${MAX_DESCRIPTION}`)
  }
  if (typeof completed !== 'boolean') problems.push('completed debe ser booleano')
  const isDate = (d) => d instanceof Date && !Number.isNaN(d.getTime())
  if (!isDate(createdAt)) problems.push('createdAt debe ser una fecha')
  if (!isDate(updatedAt)) problems.push('updatedAt debe ser una fecha')
  if (isDate(createdAt) && isDate(updatedAt) && updatedAt < createdAt) problems.push('updatedAt no puede ser anterior a createdAt')
  if (completed === true) {
    if (!isDate(completedAt)) problems.push('una tarea completada necesita completedAt')
    else if (isDate(createdAt) && completedAt < createdAt) problems.push('completedAt no puede ser anterior a createdAt')
  } else if ('completedAt' in fields && completedAt !== undefined) {
    problems.push('completedAt solo existe si completed es true')
  }
  return problems
}

const LONG_DESCRIPTION = (() => {
  const unit = 'Descripción larga de ejemplo: sirve para comprobar el límite de 2000 caracteres, el ajuste de línea y el desbordamiento. '
  const html = '\n<img src=x onerror=alert(1)> se muestra como texto, nunca se interpreta.\n'
  let text = html
  while (runes(text) < MAX_DESCRIPTION) text += unit
  return [...text].slice(0, MAX_DESCRIPTION).join('')
})()

const SPECIAL_TITLE = `<script>alert("xss")</script> & "comillas" 'simples' — ñandú, 日本語, 😀`
const MAX_TITLE_TEXT = `Título de exactamente ${MAX_TITLE} caracteres `.padEnd(MAX_TITLE - 1, '=') + '|'

const TOPICS = ['Revisar el correo', 'Preparar la reunión semanal', 'Comprar víveres', 'Pagar servicios', 'Llamar al dentista', 'Estudiar Go', 'Hacer ejercicio', 'Actualizar dependencias']

function titleFor(i) {
  if (i === 3) return SPECIAL_TITLE
  if (i === 4) return MAX_TITLE_TEXT
  return `Tarea de ejemplo ${pad(i + 1)}: ${TOPICS[i % TOPICS.length]}`
}

function descriptionFor(i) {
  if (i === 7) return LONG_DESCRIPTION
  if (i % 5 === 2) return undefined // sin descripción: el campo se omite, como `omitempty` en Go
  return `Detalle de la tarea ${pad(i + 1)}.${i % 4 === 0 ? '\nSegunda línea de la descripción.' : ''}`
}

/**
 * Las SEED_COUNT tareas de ejemplo de un usuario, de la más antigua a la más reciente. Ids determinísticos
 * (`seed-01`...) y fechas fijas: volver a escribirlas sobreescribe los mismos documentos.
 */
export function buildSeedTasks(uid) {
  validateUid(uid)
  return Array.from({ length: SEED_COUNT }, (_, i) => {
    const createdAt = new Date(BASE + i * HOUR)
    const completed = i % 3 === 0 || i === 4 // 1 de cada 3 completadas
    const fields = { title: titleFor(i), completed, createdAt }
    const description = descriptionFor(i)
    if (description !== undefined) fields.description = description
    if (completed) {
      fields.completedAt = new Date(createdAt.getTime() + (10 + (i % 5) * 7) * MINUTE)
      fields.updatedAt = fields.completedAt
    } else {
      // algunas pendientes se editaron después de crearlas
      fields.updatedAt = new Date(createdAt.getTime() + (i % 4 === 1 ? 5 * MINUTE : 0))
    }
    const id = `seed-${pad(i + 1)}`
    return { id, path: `users/${uid}/tasks/${id}`, fields }
  })
}
