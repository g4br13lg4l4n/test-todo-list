import type { LoginNotice } from './session'

// Mapa propio de la UI (login.md): el texto se decide por `code`, nunca por el `message` del servidor.
const TEXTS: Record<LoginNotice, string> = {
  access_denied: 'Google no autorizó el acceso. Puedes intentarlo de nuevo.',
  service: 'No pudimos iniciar sesión por un problema del servicio. Inténtalo de nuevo en unos minutos.',
  invalid: 'No se pudo completar el inicio de sesión. Inténtalo de nuevo.',
  session_invalid: 'Tu sesión no es válida. Inicia sesión de nuevo.',
}

export function loginNoticeText(notice: LoginNotice): string {
  return TEXTS[notice]
}

/** Aviso que corresponde a un `code` de error del gateway (o del fragmento del callback). */
export function noticeForCode(code: string | undefined): LoginNotice {
  switch (code) {
    case 'access_denied':
      return 'access_denied'
    case 'invalid_grant':
    case 'invalid_request':
      return 'invalid'
    case 'unauthorized':
      return 'session_invalid'
    default:
      return 'service'
  }
}
