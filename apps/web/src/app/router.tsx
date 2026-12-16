import {
  Outlet,
  RouterProvider,
  createRootRoute,
  createRoute,
  createRouter,
  type RouterHistory,
} from '@tanstack/react-router'

// Árbol por código (sin generador de rutas): no hay pantallas de producto hasta que las
// specs de `docs/specs/web/` pasen a `approved`.
const rootRoute = createRootRoute({ component: () => <Outlet /> })

const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  component: () => (
    <main className="mx-auto max-w-2xl p-6">
      <h1 className="text-2xl font-semibold">TO-DO List</h1>
    </main>
  ),
})

const routeTree = rootRoute.addChildren([indexRoute])

export function createAppRouter(history?: RouterHistory) {
  return createRouter({ routeTree, ...(history ? { history } : {}) })
}

declare module '@tanstack/react-router' {
  interface Register {
    router: ReturnType<typeof createAppRouter>
  }
}

export { RouterProvider }
