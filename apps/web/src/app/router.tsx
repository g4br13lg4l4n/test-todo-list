import {
  Outlet,
  RouterProvider,
  createRootRoute,
  createRoute,
  createRouter,
  type RouterHistory,
} from '@tanstack/react-router'
import { CallbackPage } from '../features/auth/CallbackPage'
import { LoginPage } from '../features/auth/LoginPage'
import { ProtectedRoute } from '../features/auth/ProtectedRoute'
import { AppLayout } from '../features/layout/AppLayout'

// Árbol por código (sin generador de rutas). `/login` y `/auth/callback` son públicas; el resto
// cuelga de la ruta protegida, que exige el JWT en memoria (login.md).
const rootRoute = createRootRoute({ component: () => <Outlet /> })

const loginRoute = createRoute({ getParentRoute: () => rootRoute, path: '/login', component: LoginPage })

const callbackRoute = createRoute({ getParentRoute: () => rootRoute, path: '/auth/callback', component: CallbackPage })

const protectedRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: 'protected',
  component: () => (
    <ProtectedRoute>
      <AppLayout>
        <Outlet />
      </AppLayout>
    </ProtectedRoute>
  ),
})

// El contenido (listado de tareas) llega con las specs de E5.
const indexRoute = createRoute({ getParentRoute: () => protectedRoute, path: '/', component: () => null })

const routeTree = rootRoute.addChildren([loginRoute, callbackRoute, protectedRoute.addChildren([indexRoute])])

export function createAppRouter(history?: RouterHistory) {
  return createRouter({ routeTree, ...(history ? { history } : {}) })
}

declare module '@tanstack/react-router' {
  interface Register {
    router: ReturnType<typeof createAppRouter>
  }
}

export { RouterProvider }
