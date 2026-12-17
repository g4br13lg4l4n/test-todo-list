import { useSyncExternalStore } from 'react'
import { getSessionSnapshot, subscribeSession, type SessionSnapshot } from './session'

/**
 * Patrón de diseño: Hook personalizado — encapsula `useSyncExternalStore` para que los componentes lean la sesión en
 * memoria (Observer de `session.ts`) sin conocer cómo se suscribe ni se compara el snapshot.
 */
export function useSession(): SessionSnapshot {
  return useSyncExternalStore(subscribeSession, getSessionSnapshot, getSessionSnapshot)
}
