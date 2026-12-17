// Cliente mínimo de la API REST de Firestore (v1): solo lo que necesita el seed. Sin dependencias: Node >= 22
// trae `fetch`. Contra el emulador basta el token falso `owner` (omite las reglas); contra un proyecto real el
// token lo entrega `getToken` y solo viaja en la cabecera Authorization: nunca se registra ni se incluye en errores.
const COMMIT_BATCH = 400 // la API admite hasta 500 escrituras por commit

/** Date | string | boolean -> Value de la API REST. */
export function toValue(value) {
  if (value instanceof Date) return { timestampValue: value.toISOString() }
  if (typeof value === 'boolean') return { booleanValue: value }
  if (typeof value === 'string') return { stringValue: value }
  throw new TypeError(`tipo no soportado por el seed: ${typeof value}`)
}

export function toFields(fields) {
  return Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined).map(([k, v]) => [k, toValue(v)]))
}

export class FirestoreError extends Error {
  constructor(operation, status, apiStatus) {
    // Solo operación, código HTTP y el `status` simbólico de la API (p. ej. PERMISSION_DENIED): nada del cuerpo enviado.
    super(`Firestore respondió ${status}${apiStatus ? ` (${apiStatus})` : ''} al ${operation}`)
    this.name = 'FirestoreError'
    this.status = status
  }
}

export function createClient({ baseUrl, getToken, fetch: doFetch = globalThis.fetch }) {
  const root = new URL(baseUrl).pathname.replace(/^\/v1\//, '') // projects/<p>/databases/(default)/documents

  async function call(operation, url, init = {}) {
    const token = await getToken()
    const res = await doFetch(url, { ...init, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' } })
    if (!res.ok) {
      let apiStatus
      try {
        apiStatus = (await res.json())?.error?.status
      } catch {
        /* cuerpo no JSON */
      }
      throw new FirestoreError(operation, res.status, typeof apiStatus === 'string' ? apiStatus : undefined)
    }
    return res.json()
  }

  async function commit(operation, writes) {
    let count = 0
    for (let i = 0; i < writes.length; i += COMMIT_BATCH) {
      const batch = writes.slice(i, i + COMMIT_BATCH)
      await call(operation, `${baseUrl}:commit`, { method: 'POST', body: JSON.stringify({ writes: batch }) })
      count += batch.length
    }
    return count
  }

  return {
    /** Nombres completos (projects/.../documents/<ruta>) de los documentos de una colección. */
    async listDocumentNames(collectionPath) {
      const names = []
      let pageToken
      do {
        const query = `pageSize=300${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`
        const body = await call('listar documentos', `${baseUrl}/${collectionPath}?${query}`)
        names.push(...(body.documents ?? []).map((d) => d.name))
        pageToken = body.nextPageToken
      } while (pageToken)
      return names
    },
    /** Upsert (sin precondición): reemplaza el documento completo si existe, lo crea si no. */
    upsert: (docs) => commit('escribir documentos', docs.map(({ path, fields }) => ({ update: { name: `${root}/${path}`, fields: toFields(fields) } }))),
    /** Elimina por nombre completo. */
    remove: (names) => commit('borrar documentos', names.map((name) => ({ delete: name }))),
    documentRoot: root,
  }
}
