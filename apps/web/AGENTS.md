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
- Compatibilidad de plugins (Tailwind, Vitest) con Vite 8 sin verificar: confirmarla al montar E4 y registrar versiones fijadas en el PR.

<!-- /bmad:context -->
