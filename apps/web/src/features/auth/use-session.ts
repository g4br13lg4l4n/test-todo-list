import { useSyncExternalStore } from 'react'
import { getSessionSnapshot, subscribeSession, type SessionSnapshot } from './session'

export function useSession(): SessionSnapshot {
  return useSyncExternalStore(subscribeSession, getSessionSnapshot, getSessionSnapshot)
}
