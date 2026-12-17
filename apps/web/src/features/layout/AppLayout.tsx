import type { ReactNode } from 'react'
import { LogoutControl } from './LogoutControl'
import { UserMenu } from './UserMenu'

/**
 * Layout de las rutas protegidas: header (título, usuario, cerrar sesión) y el contenido debajo.
 *
 * Patrón de diseño: Composición de componentes — recibe el contenido por `children` en vez de heredar o configurarse,
 * y compone `UserMenu` y `LogoutControl`.
 */
export function AppLayout({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-screen bg-gray-50">
      <header className="border-b border-gray-200 bg-white">
        <div className="mx-auto flex max-w-2xl items-center justify-between gap-4 px-6 py-3">
          <h1 className="shrink-0 text-xl font-semibold text-blue-700">TO-DO List</h1>
          <div className="flex min-w-0 items-center gap-4">
            <UserMenu />
            <LogoutControl />
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-2xl p-6">{children}</main>
    </div>
  )
}
