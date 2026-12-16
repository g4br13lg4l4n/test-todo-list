import { screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { markLoggedOut } from '../../security/browser-storage'
import { renderApp } from '../../test/render-app'
import { loginNoticeText, noticeForCode } from './error-messages'
import { clearSession, setNotice } from './session'

vi.mock('./navigation', () => ({ redirectTo: vi.fn() }))

describe('mensajes de error de login por code (login.md AC-25)', () => {
  beforeEach(() => {
    clearSession()
    markLoggedOut()
  })

  it('AC-25: el texto sale del code con el mapa propio de la UI', () => {
    expect(noticeForCode('access_denied')).toBe('access_denied')
    for (const code of ['invalid_grant', 'invalid_request']) expect(noticeForCode(code)).toBe('invalid')
    expect(noticeForCode('unauthorized')).toBe('session_invalid')
    for (const code of ['server_error', 'internal_error', 'upstream_unavailable', 'upstream_timeout', 'otra_cosa', undefined]) {
      expect(noticeForCode(code)).toBe('service')
    }
  })

  it('AC-25: los textos son los de la spec', () => {
    expect(loginNoticeText('access_denied')).toBe('Google no autorizó el acceso. Puedes intentarlo de nuevo.')
    expect(loginNoticeText('service')).toBe(
      'No pudimos iniciar sesión por un problema del servicio. Inténtalo de nuevo en unos minutos.',
    )
    expect(loginNoticeText('invalid')).toBe('No se pudo completar el inicio de sesión. Inténtalo de nuevo.')
    expect(loginNoticeText('session_invalid')).toBe('Tu sesión no es válida. Inicia sesión de nuevo.')
  })

  it.each(['access_denied', 'service', 'invalid', 'session_invalid'] as const)(
    'AC-25: el aviso %s se muestra como role="alert" y el botón sigue disponible',
    async (notice) => {
      setNotice(notice)

      renderApp({ path: '/login' })

      expect(await screen.findByRole('alert')).toHaveTextContent(loginNoticeText(notice))
      expect(screen.getByRole('button', { name: 'Iniciar sesión con Google' })).toBeEnabled()
      expect(screen.queryByRole('button', { name: /reintentar/i })).not.toBeInTheDocument()
    },
  )
})
