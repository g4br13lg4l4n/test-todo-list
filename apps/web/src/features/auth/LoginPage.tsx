import { Navigate } from '@tanstack/react-router'
import { useState } from 'react'
import { Button } from '@libs'
import { loginNoticeText } from './error-messages'
import { startLogin } from './login'
import { setNotice } from './session'
import { useSession } from './use-session'

export function LoginPage() {
  const { authenticated, notice } = useSession()
  const [starting, setStarting] = useState(false)

  if (authenticated) return <Navigate to="/" replace />

  const onClick = () => {
    setStarting(true)
    startLogin({ attempt: 0, silent: false }).catch(() => {
      setStarting(false)
      setNotice('service')
    })
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-sm flex-col items-center justify-center gap-6 p-6 text-center">
      <h1 className="text-3xl font-semibold text-gray-900">TO-DO List</h1>
      {notice ? (
        <p role="alert" className="rounded-md bg-red-50 px-4 py-3 text-sm text-red-800">
          {loginNoticeText(notice)}
        </p>
      ) : null}
      <Button loading={starting} onClick={onClick}>
        Iniciar sesión con Google
      </Button>
    </main>
  )
}
