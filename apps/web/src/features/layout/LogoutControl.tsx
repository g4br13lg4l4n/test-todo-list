import { faRightFromBracket } from '@fortawesome/free-solid-svg-icons'
import { useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { useRef, useState } from 'react'
import { Button, Icon, Modal } from '@libs'
import { logout } from './logout'

/** Botón "Cerrar sesión" del header y su modal de confirmación. */
export function LogoutControl() {
  const [open, setOpen] = useState(false)
  const cancelRef = useRef<HTMLButtonElement>(null)
  const queryClient = useQueryClient()
  const navigate = useNavigate()

  const confirm = () => {
    logout(queryClient)
    setOpen(false)
    // `replace`: la entrada del historial se sustituye para que "Atrás" no recupere datos.
    void navigate({ to: '/login', replace: true })
  }

  return (
    <>
      <Button variant="secondary" className="shrink-0" onClick={() => setOpen(true)}>
        <Icon icon={faRightFromBracket} />
        Cerrar sesión
      </Button>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title="¿Cerrar sesión?"
        description="Se cerrará tu sesión y tendrás que volver a iniciar sesión con Google para entrar de nuevo."
        initialFocusRef={cancelRef}
        actions={
          <>
            <Button ref={cancelRef} variant="secondary" onClick={() => setOpen(false)}>
              Cancelar
            </Button>
            <Button onClick={confirm}>Cerrar sesión</Button>
          </>
        }
      />
    </>
  )
}
