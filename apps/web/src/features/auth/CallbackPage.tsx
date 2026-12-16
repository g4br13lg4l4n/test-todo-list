import { useNavigate } from '@tanstack/react-router'
import { useEffect, useRef } from 'react'
import { useApi } from './api-context'
import { exchangeCode, readCallback } from './callback'
import { FullScreenStatus } from './FullScreenStatus'
import { setNotice } from './session'

/** Destino de la redirección del gateway (`/auth/callback`): procesa el fragmento y canjea el código. */
export function CallbackPage() {
  const api = useApi()
  const navigate = useNavigate()
  const started = useRef(false)

  useEffect(() => {
    // Una sola vez: StrictMode ejecuta el efecto dos veces y el canje nunca se repite.
    if (started.current) return
    started.current = true

    const read = readCallback()
    if (read.kind === 'login') {
      setNotice(read.notice)
      void navigate({ to: '/login', replace: true })
      return
    }
    void exchangeCode(api, read.code, read.codeVerifier).then((result) => {
      if (result.ok) {
        void navigate({ to: '/', replace: true })
      } else {
        setNotice(result.notice)
        void navigate({ to: '/login', replace: true })
      }
    })
  }, [api, navigate])

  return <FullScreenStatus text="Iniciando sesión…" />
}
