import { useEffect, useRef, useState } from 'react'

export interface InfiniteScrollOptions {
  /** Mientras es `false` no se observa nada (no hay página siguiente, hay una petición en vuelo o hay un error). */
  enabled: boolean
  /** Se llama cuando el centinela pasa a ser visible. */
  onIntersect: () => void
  /** Al cambiar, se crea un observador nuevo: el navegador avisa de nuevo si el centinela sigue a la vista. */
  resetKey?: unknown
  /** Margen de anticipación para pedir la página antes de llegar al final. */
  rootMargin?: string
}

/**
 * Scroll infinito con `IntersectionObserver` (tasks-list.md AC-24 y AC-36). Devuelve la ref del centinela.
 * Si el navegador no lo implementa no hace nada (no hay petición de páginas siguientes).
 */
export function useInfiniteScroll({ enabled, onIntersect, resetKey, rootMargin = '200px' }: InfiniteScrollOptions) {
  const [sentinel, setSentinel] = useState<Element | null>(null)
  const latest = useRef(onIntersect)

  useEffect(() => {
    latest.current = onIntersect
  })

  useEffect(() => {
    if (!enabled || !sentinel || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) latest.current()
      },
      { rootMargin },
    )
    observer.observe(sentinel)
    return () => observer.disconnect()
  }, [enabled, sentinel, resetKey, rootMargin])

  return setSentinel
}
