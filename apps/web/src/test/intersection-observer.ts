import { act } from '@testing-library/react'
import { vi } from 'vitest'

/**
 * Doble de `IntersectionObserver` para las pruebas: jsdom no lo implementa. No calcula geometría; la prueba decide
 * cuándo el elemento observado es visible llamando a `trigger`.
 */
export class FakeIntersectionObserver implements IntersectionObserver {
  static instances: FakeIntersectionObserver[] = []

  readonly root = null
  readonly thresholds: readonly number[] = [0]
  readonly observed = new Set<Element>()
  disconnected = false

  constructor(
    private readonly callback: IntersectionObserverCallback,
    readonly options: IntersectionObserverInit = {},
  ) {
    FakeIntersectionObserver.instances.push(this)
  }

  get rootMargin() {
    return this.options.rootMargin ?? '0px'
  }

  observe(element: Element) {
    this.observed.add(element)
  }

  unobserve(element: Element) {
    this.observed.delete(element)
  }

  disconnect() {
    this.observed.clear()
    this.disconnected = true
  }

  takeRecords(): IntersectionObserverEntry[] {
    return []
  }

  /** Notifica a este observador el estado de visibilidad de lo que observa. */
  notify(isIntersecting: boolean) {
    const entries = [...this.observed].map((target) => ({ target, isIntersecting }) as IntersectionObserverEntry)
    this.callback(entries, this)
  }
}

/** Sustituye `IntersectionObserver` por el doble. Devuelve utilidades; `vi.unstubAllGlobals()` lo deshace. */
export function installIntersectionObserver() {
  FakeIntersectionObserver.instances = []
  vi.stubGlobal('IntersectionObserver', FakeIntersectionObserver)
  return {
    /** Observadores vivos (que aún observan algo). */
    active: () => FakeIntersectionObserver.instances.filter((observer) => observer.observed.size > 0),
    /** Todos los creados, vivos o no. */
    all: () => FakeIntersectionObserver.instances,
    /** El centinela se hace visible (o deja de serlo) para los observadores vivos. */
    trigger(isIntersecting = true) {
      act(() => {
        for (const observer of FakeIntersectionObserver.instances.filter((candidate) => candidate.observed.size > 0)) observer.notify(isIntersecting)
      })
    },
  }
}
