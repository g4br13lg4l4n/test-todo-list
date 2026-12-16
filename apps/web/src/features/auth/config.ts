/**
 * Base de todas las URL del gateway: el origen de `VITE_GATEWAY_URL` (login.md AC-28).
 * No hay direcciones del gateway escritas en el código; sin la variable, falla de forma explícita.
 */
export function gatewayUrl(path = '/'): URL {
  const raw: unknown = import.meta.env.VITE_GATEWAY_URL
  if (typeof raw !== 'string' || raw.trim() === '') {
    throw new Error('Falta VITE_GATEWAY_URL: define el origen del gateway (ver apps/web/.env.example).')
  }
  let origin: string
  try {
    origin = new URL(raw).origin
  } catch {
    throw new Error('VITE_GATEWAY_URL no es una URL válida.')
  }
  return new URL(path, origin)
}
