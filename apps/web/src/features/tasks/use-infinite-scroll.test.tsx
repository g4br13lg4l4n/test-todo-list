import { render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { installIntersectionObserver } from '../../test/intersection-observer'
import { useInfiniteScroll } from './use-infinite-scroll'

function Probe({ enabled = true, resetKey = 0, onIntersect }: { enabled?: boolean; resetKey?: number; onIntersect: () => void }) {
  const sentinelRef = useInfiniteScroll({ enabled, resetKey, onIntersect })
  return <div ref={sentinelRef} data-testid="sentinel" aria-hidden="true" />
}

describe('useInfiniteScroll (tasks-list.md AC-36)', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('observa el centinela y avisa cuando pasa a ser visible, pero no cuando deja de serlo', () => {
    const io = installIntersectionObserver()
    const onIntersect = vi.fn()
    const { getByTestId } = render(<Probe onIntersect={onIntersect} />)

    expect(io.active()).toHaveLength(1)
    expect([...io.active()[0]!.observed]).toEqual([getByTestId('sentinel')])

    io.trigger(false)
    expect(onIntersect).not.toHaveBeenCalled()
    io.trigger(true)
    expect(onIntersect).toHaveBeenCalledTimes(1)
  })

  it('no observa nada mientras está deshabilitado y vuelve a observar al habilitarse', () => {
    const io = installIntersectionObserver()
    const onIntersect = vi.fn()
    const { rerender } = render(<Probe enabled={false} onIntersect={onIntersect} />)

    expect(io.all()).toHaveLength(0)

    rerender(<Probe enabled onIntersect={onIntersect} />)
    expect(io.active()).toHaveLength(1)
    io.trigger(true)
    expect(onIntersect).toHaveBeenCalledTimes(1)
  })

  it('desconecta al deshabilitarse y al desmontar', () => {
    const io = installIntersectionObserver()
    const { rerender, unmount } = render(<Probe onIntersect={vi.fn()} />)
    const first = io.all()[0]!

    rerender(<Probe enabled={false} onIntersect={vi.fn()} />)
    expect(first.disconnected).toBe(true)
    expect(io.active()).toHaveLength(0)

    rerender(<Probe onIntersect={vi.fn()} />)
    const second = io.all().at(-1)!
    unmount()
    expect(second.disconnected).toBe(true)
  })

  it('con otro resetKey crea un observador nuevo: el navegador vuelve a avisar si el centinela sigue a la vista', () => {
    const io = installIntersectionObserver()
    const { rerender } = render(<Probe resetKey={1} onIntersect={vi.fn()} />)
    const first = io.all()[0]!

    rerender(<Probe resetKey={2} onIntersect={vi.fn()} />)

    expect(first.disconnected).toBe(true)
    expect(io.all()).toHaveLength(2)
    expect(io.active()).toHaveLength(1)
  })

  it('usa siempre la última función recibida sin recrear el observador', () => {
    const io = installIntersectionObserver()
    const first = vi.fn()
    const second = vi.fn()
    const { rerender } = render(<Probe onIntersect={first} />)

    rerender(<Probe onIntersect={second} />)
    io.trigger(true)

    expect(io.all()).toHaveLength(1)
    expect(first).not.toHaveBeenCalled()
    expect(second).toHaveBeenCalledTimes(1)
  })

  it('sin IntersectionObserver en el navegador no falla ni pide nada', () => {
    vi.stubGlobal('IntersectionObserver', undefined)
    const onIntersect = vi.fn()

    expect(() => render(<Probe onIntersect={onIntersect} />)).not.toThrow()
    expect(onIntersect).not.toHaveBeenCalled()
  })

  it('pide el margen de anticipación al observador', () => {
    const io = installIntersectionObserver()
    render(<Probe onIntersect={vi.fn()} />)

    expect(io.active()[0]!.rootMargin).toBe('200px')
  })
})
