import { config, type IconDefinition } from '@fortawesome/fontawesome-svg-core'
import '@fortawesome/fontawesome-svg-core/styles.css'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'

export interface IconProps {
  icon: IconDefinition
  /** Si se da, el icono se anuncia como imagen (aria-label); si no, es decorativo. */
  title?: string
  className?: string
}

// CSP `style-src 'self'` (E6): Font Awesome no inyecta un <style> en línea; su CSS se empaqueta con Vite.
config.autoAddCss = false

// Font Awesome se empaqueta con Vite (SVG por icono importado); nunca por CDN.
// react-fontawesome v3 usa `aria-label` en lugar de `title` para el nombre accesible.
export function Icon({ icon, title, className }: IconProps) {
  return <FontAwesomeIcon icon={icon} {...(title ? { 'aria-label': title } : {})} {...(className ? { className } : {})} />
}
