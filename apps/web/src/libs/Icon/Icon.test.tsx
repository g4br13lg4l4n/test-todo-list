import { config } from '@fortawesome/fontawesome-svg-core'
import { faRightFromBracket } from '@fortawesome/free-solid-svg-icons'
import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { Icon } from '@libs'

describe('Icon (Font Awesome empaquetado, sin CDN)', () => {
  it('renderiza un svg decorativo oculto a lectores de pantalla', () => {
    const { container } = render(<Icon icon={faRightFromBracket} />)

    const svg = container.querySelector('svg')
    expect(svg).not.toBeNull()
    expect(svg).toHaveAttribute('aria-hidden', 'true')
  })

  it('con título se expone como imagen accesible', () => {
    render(<Icon icon={faRightFromBracket} title="Cerrar sesión" />)

    expect(screen.getByRole('img', { name: 'Cerrar sesión' })).toBeInTheDocument()
  })
})

describe('Icon y la CSP style-src \'self\'', () => {
  it('Font Awesome no inyecta un <style> en línea (autoAddCss desactivado)', () => {
    render(<Icon icon={faRightFromBracket} />)

    expect(config.autoAddCss).toBe(false)
    expect(document.head.querySelector('style[data-fa-styles], style[id^="fa"]')).toBeNull()
  })
})
