<!-- bmad:context -->
<!-- Verified 2026-12-16 against ce4c06a6cf8121fa8a2e1ce33369ee2e35aaf9ac. Managed by bmad-project-context; edits inside this block are replaced on refresh. Keep anything you want preserved outside the markers. -->

## Carril `ui` — SPA React (Spec-Driven Development)

SPA React + Vite 8 con TanStack (Query + Router), Tailwind y Font Awesome. Reglas compartidas y protocolo de handoffs: `AGENTS.md` de la raíz. Épicas propias: E4 y E5. La fuente de requisitos es `docs/analisis-requerimientos.md`.

## Policy

- Edita solo `apps/web/` y `docs/specs/web/`. Nada en `apps/gateway/` ni `services/`.
- Eres consumidor de `gateway` y no tienes consumidores. Si una spec necesita un endpoint, campo o código de error que `gateway.yaml` no tiene, abre un handoff `request` a `gateway`; no lo simules en el cliente ni hables con Go.
- Atiende las notas `to: ui` con `status: open` antes de empezar: son cambios de contrato a los que debes adaptarte.
- Orden SDD, sin saltar pasos: (1) spec en `docs/specs/web/<feature>.md` (plantilla en `docs/specs/web/README.md`) a partir de los RF/RNF; (2) el usuario la pasa a `status: approved`, nunca la apruebas tú; (3) pruebas que fallan, una por criterio de aceptación; (4) código mínimo que las pasa; (5) refactor.
- La spec manda: un cambio de comportamiento modifica la spec en el mismo PR. No implementes comportamiento que la spec no describa; si falta la spec, escríbela primero.
- La UX de pantallas nuevas (estados vacío, carga, error) se define con Sally (`bmad-agent-ux-designer`) antes de cerrar la spec.

## Conventions that differ from defaults

- Componentes simples y reutilizables en `src/libs/`, exportados por el barrel `src/libs/index.ts` e importados solo como `@libs`; nunca por ruta profunda. Sin lógica de negocio ni acceso a datos dentro de `libs`.
- Tipos y clientes de la API se generan del contrato (`openapi-typescript`); no se escriben a mano. Mientras el gateway no exista, los tests y el desarrollo usan MSW derivado de `gateway.yaml`.
- El JWT vive solo en memoria (variable de módulo; nunca en `localStorage`, `sessionStorage`, IndexedDB ni estado persistido) y se envía como `Authorization: Bearer`, sin `credentials: 'include'`. Al cargar, intenta re-login silencioso (`prompt=none`); tras un logout explícito no reintenta hasta que el usuario pulse el botón de Google (el booleano de logout, sin secretos, es lo único permitido en `sessionStorage`). Login con PKCE: genera `code_verifier`/`code_challenge` y canjea el código en `POST /auth/token`.
- Anti-XSS: título, descripción y nombre de Google se renderizan siempre como texto. Prohibidos `dangerouslySetInnerHTML`, `innerHTML` y `eval` (ESLint `react/no-danger` y `no-restricted-syntax`, fallan CI). Si algún día hay HTML o enlaces de usuario: DOMPurify y bloquear `javascript:` en `href`.
- CSP del SPA (cabeceras en la config de hosting, E6; no en Express): `script-src 'self'` más solo orígenes propios, sin CDN públicos ni inline; `connect-src` solo el origen del gateway; `object-src 'none'`, `base-uri 'none'`, `frame-ancestors 'none'`, `form-action 'self'`. El código no puede requerir scripts inline. Font Awesome y Tailwind se empaquetan con Vite, nunca por CDN. En QA arranca como `Content-Security-Policy-Report-Only`.
- Actualizaciones optimistas con TanStack Query, con rollback ante error. En la lista, los botones editar/eliminar detienen la propagación para no disparar el toggle de completar (RF-07).
- Tests: Vitest + Testing Library + MSW. `libs` con cobertura alta. Obligatorios: un payload como `<img src=x onerror=alert(1)>` en título y descripción se muestra como texto, y tras el login ninguna clave de `localStorage` ni `sessionStorage` contiene el JWT.
- Compatibilidad verificada en E4 (2026-12-16) con Vite 8.4.4 (build, Vitest y ESLint reales): `@tailwindcss/vite`/`tailwindcss` 4.3.5 (declara `vite ^8`), `vitest` 5.1.2 (`vite ^8`, Node ^22.12), `@vitejs/plugin-react` 6.3.1 (exige Vite 8). Todas las versiones van exactas (sin `^`) en `package.json`. Límites que obligan a no subir: ESLint 9.39.5 (`eslint-plugin-react` 7.37.5 no admite ESLint 10), TypeScript 5.9.3 (`typescript-eslint` pide <6.1 y `openapi-typescript` ^5), `jsdom` 28.1.0 (29 y 31 exigen Node ≥22.13 y ≥22.22; el proyecto admite ≥22.12). MSW 3 usa `onUnhandledFrame` (no `onUnhandledRequest`) y `@fortawesome/react-fontawesome` 3 usa `aria-label` (no `title`).
- Scripts del paquete: `lint` (ESLint + `tsc`), `test` (Vitest con cobertura, umbral en `src/libs`), `build` (`tsc` + `vite build`), `gen:api` y `check:api` (regeneran o comprueban `src/api/schema.d.ts` desde `gateway.yaml`; un test falla si está desactualizado). Los handlers de MSW salen de `gateway.yaml` (`src/test/msw/contract-handlers.ts`). Solo `src/security/browser-storage.ts` toca `sessionStorage` (ESLint y un test lo exigen); `localStorage`, `indexedDB` y `document.cookie` están prohibidos.

<!-- /bmad:context -->

## Implementación de E4 (login y header)

Specs `login.md` y `layout-header.md` implementadas (ver su tabla de trazabilidad). Sin dependencias nuevas.

- `src/features/auth/`: sesión en memoria (`session.ts`, variable de módulo; el JWT nunca sale de ahí), PKCE y `state` con el contador `-n<k>` (`pkce.ts`), inicio de login (`login.ts`; navega con `navigation.ts`, aislado para las pruebas), callback (`callback.ts`, `CallbackPage`), política ante 401 (`unauthorized-policy.ts`) y el cliente con sesión (`session-api.ts`: `Authorization: Bearer`, 2xx reinicia el contador, 401 aplica la política). La base del gateway sale solo de `VITE_GATEWAY_URL` (`config.ts`); `.env.example` lo documenta.
- `src/features/layout/`: `AppLayout` (header y `<main>`), `UserMenu` (`getMe`, "Nombre | correo"), `LogoutControl` y `logout.ts` (marca de logout, cancelar y vaciar la caché de TanStack Query, descartar el JWT, `replace` a `/login`). Sin endpoint de logout: no hay petición.
- `Modal` en `@libs`: genérico (foco inicial por `initialFocusRef`, foco atrapado, fondo `inert`, Escape, click fuera, devolución del foco, bloqueo de scroll, solo texto). Lo reutilizará la confirmación de eliminar de E5 con `role="alertdialog"`.
- Rutas: `/login` y `/auth/callback` públicas; el resto cuelga de la ruta protegida (`ProtectedRoute`). Pruebas con `renderApp` (`src/test/render-app.tsx`): `VITE_GATEWAY_URL` se repone antes de cada prueba con el origen del contrato (`src/test/setup.ts`).

## Implementación de E5 (tareas)

Specs `tasks-list.md`, `task-create.md`, `task-edit-delete.md` y `task-toggle.md` implementadas (ver su tabla de trazabilidad). Sin dependencias nuevas.

- `src/features/tasks/`: `TasksPage` (ruta `/`: formulario, región de avisos y lista), `TaskForm`, `TaskList`, `TaskItem` (alternar, editar y eliminar), `TaskEditForm`, `notice.tsx` (región de avisos común), `messages.ts` (mapa de mensajes por `code`), `validation.ts` (puntos de código), `format-date.ts`, `tasks-api.ts` (consulta de la lista y errores de escritura) y `task-mutations.ts` (crear, actualizar y eliminar).
- Actualización optimista sin copias de la caché: la lista que se pinta (`use-display-tasks.ts`) es la caché de `['tasks']` más las mutaciones pendientes leídas con `useMutationState`. Al terminar una mutación, bien o mal, deja de aplicarse sola: el rollback de una tarea nunca toca a las demás. Crear refresca `listTasks` siempre (salvo con `401`); editar, alternar y eliminar, al confirmarse y ante `404` o `504`.
- `libs`: `Textarea` y `Alert` (aviso `role="alert"` o `role="status"` con botón de cierre); `Input` acepta `ref`. `Icon` fija `config.autoAddCss = false` e importa el CSS de Font Awesome (CSP `style-src 'self'`); ningún JSX usa `style=` (guarda en `source-guards.test.ts`).
- Pruebas: `src/test/tasks-backend.ts` es un servicio de tareas con estado montado sobre las rutas del contrato (`contractRoute`, `contractJson`); cada prueba puede retener o sustituir la respuesta de una operación.
- Paginación (tasks-list.md AC-24 a AC-39, spec en `draft`): `useTasksQuery` es un `useInfiniteQuery` (`limit=20`, `pageParam` = `nextCursor` opaco) y la caché de `['tasks']` es `{ pages: [{ items, nextCursor? }], pageParams }` (`TasksData`). `use-display-tasks.ts` aplana las páginas y deduplica por `id`; las mutaciones parchean cada página en su sitio y crear antepone a la primera. `use-infinite-scroll.ts` observa el centinela de `TaskList` con `IntersectionObserver` (solo con `hasNextPage`, sin petición en vuelo ni error de página; reintento solo con el botón). Reconciliar re-pide todas las páginas cargadas (D-3 de la spec). En las pruebas jsdom no tiene `IntersectionObserver`: `src/test/intersection-observer.ts` instala un doble, y `tasks-backend.ts` pagina de verdad (`makeTasks(n)`).
