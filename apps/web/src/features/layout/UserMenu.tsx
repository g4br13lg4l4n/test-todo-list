import { Button, Spinner } from '@libs'
import { ApiRequestError } from '../../api/errors'
import { useMe } from './use-me'

/** Bloque de usuario del header: "Nombre | correo" como texto, sin foto (el contrato no la ofrece). */
export function UserMenu() {
  const me = useMe()

  if (me.data) {
    const text = `${me.data.name} | ${me.data.email}`
    return (
      <p className="min-w-0 truncate text-sm text-gray-700" title={text}>
        <span>{me.data.name}</span> <span aria-hidden="true">|</span> <span>{me.data.email}</span>
      </p>
    )
  }
  // Un 401 lo trata la política de login.md (descarta el JWT y, si procede, re-login): sin error aquí.
  if (me.isError && me.error instanceof ApiRequestError && me.error.code === 'unauthorized') return null
  if (!me.isError) return <Spinner label="Cargando usuario" />
  return (
    <div className="flex items-center gap-2 text-sm text-gray-700">
      <span>No se pudo cargar tu perfil</span>
      <Button variant="secondary" onClick={() => void me.refetch()}>
        Reintentar
      </Button>
    </div>
  )
}
