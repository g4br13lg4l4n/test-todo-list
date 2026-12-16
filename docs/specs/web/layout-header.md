---
feature: layout-header
status: approved           # draft | approved | implemented. Aprobada por el usuario el 2026-12-16 (la aprobación es suya, no del agente).
requirements: [RF-02, RF-08, RNF-05, RNF-03]
api: [getMe]
---

# Layout y header con usuario y cierre de sesión

## Intención
Una vez autenticado, el usuario ve en todas las pantallas un header con su nombre y su correo (de `GET /me`) en la forma "Nombre | correo" y un botón para cerrar sesión. Pulsarlo abre un modal de confirmación; al confirmar se descarta el JWT en memoria y se evita el re-login silencioso hasta que el usuario pulse el botón de Google (RF-08).

Depende de `login.md` (sesión en memoria, política ante `401`, marca de logout). El listado de tareas (`tasks-list.md`, E5) se monta dentro del layout.

## Decisiones cerradas por el usuario (2026-12-16)
1. El header muestra el nombre y el correo en una sola línea: **"Nombre | correo"**.
2. **Cerrar sesión lleva confirmación mediante un modal** (corrección explícita del usuario; sustituye la suposición anterior de "sin confirmación").
3. Tras cerrar sesión se vacía la caché de TanStack Query y se sustituye la entrada del historial para que "Atrás" no recupere datos.
4. Limitación conocida aceptada: la marca de logout vive en `sessionStorage`, que es por pestaña. Una pestaña nueva abierta tras cerrar sesión puede entrar sola por el re-login silencioso si la sesión de Google sigue activa (ADR 0001). No se intenta sincronizar pestañas.
5. Textos, jerarquía visual, carga con spinner, título como texto (no enlace) y paleta por defecto: se aceptan las propuestas de esta spec como definitivas (ver "Decisiones de UX").

## Contrato
- `GET /me` (`getMe`) devuelve solo `{ name, email }`. `name` nunca es vacío (el gateway usa la parte local del correo si Google no da nombre). No hay foto ni avatar: la spec no debe mostrar ni reservar espacio para una imagen de perfil.
- No existe endpoint de logout: cerrar sesión es solo del cliente y no genera ninguna petición. El JWT emitido sigue siendo válido en el servidor hasta expirar (≤15 min).

## Estructura
- Layout de las rutas protegidas: `<header>` (landmark `banner`) y debajo el contenido de la ruta (`<main>`).
- Header, de izquierda a derecha: título "TO-DO List" (texto, no enlace); a la derecha, el bloque de usuario `<nombre> | <correo>` en una línea y el botón "Cerrar sesión" con el icono `faRightFromBracket` de Font Awesome empaquetado (`Icon` de `@libs`) más el texto. El separador `|` es decorativo (`aria-hidden`).
- Sin variante móvil especial: la misma disposición en cualquier ancho; si nombre y correo no caben se truncan con elipsis y el texto completo queda accesible; el botón conserva icono y texto.
- Se construye con componentes de `@libs` (`Button`, `Icon`, `Spinner`, `Modal`); la lógica de sesión y de `getMe` vive en `src/features/`, no en `libs`.
- Datos de usuario siempre como texto: nunca `dangerouslySetInnerHTML`, `innerHTML` ni conversión a enlaces.

### Modal de confirmación de cierre de sesión
- Se abre al pulsar "Cerrar sesión" del header. Título "¿Cerrar sesión?", descripción "Se cerrará tu sesión y tendrás que volver a iniciar sesión con Google para entrar de nuevo." y dos botones: "Cancelar" y "Cerrar sesión" (principal).
- **Componente nuevo `Modal` en `@libs`** (barrel `src/libs/index.ts`, importado solo como `@libs`; sin lógica de negocio ni de sesión; cobertura alta, RNF-03). Debe cubrir:
  - `role="dialog"` (o `alertdialog`, por propiedad) con `aria-modal="true"`, nombre accesible por `aria-labelledby` (título) y descripción por `aria-describedby`;
  - foco inicial dentro del modal (propiedad para elegir el elemento; aquí, "Cancelar"), foco atrapado con Tab y Shift+Tab, y fondo inerte (no operable ni accesible para lectores de pantalla) mientras está abierto;
  - cierre con la tecla Escape y con click en el fondo; ambos llaman a la misma función `onClose`;
  - al cerrar, el foco vuelve al elemento que lo abrió;
  - bloqueo del desplazamiento del fondo mientras está abierto;
  - título, descripción y contenido recibidos como texto (nada de HTML);
  - sin dependencias externas ni CDN (CSP del SPA).
- El mismo componente se reutiliza para la confirmación de eliminar de `task-edit-delete.md` (con `role="alertdialog"`).

## Estados de UI
| Estado | Cuándo | Qué ve el usuario |
|---|---|---|
| Cargando | `getMe` en curso | En el bloque de usuario, un `Spinner` con la etiqueta "Cargando usuario". El título y el botón "Cerrar sesión" ya están disponibles. |
| Éxito | `getMe` `200` | "Nombre | correo" como texto, en una línea. |
| Vacío | No aplica | El contrato garantiza `name` y `email` no vacíos. Si faltaran, se trata como error. |
| Error | `getMe` falla con algo distinto de `401` (red, `5xx`, `500 internal_error`) | En lugar de "Nombre | correo": "No se pudo cargar tu perfil" con la acción "Reintentar" (vuelve a llamar a `getMe`). El botón "Cerrar sesión" sigue disponible. |
| Confirmando cierre | Tras pulsar "Cerrar sesión" | Modal con título, descripción y los botones "Cancelar" y "Cerrar sesión"; el fondo queda inerte. La sesión sigue intacta. |
| Sesión inválida | `getMe` `401` | No es un estado del header: aplica la política ante `401` de `login.md`. |

## Criterios de aceptación
Header y usuario
- AC-01: WHEN hay sesión en una ruta protegida, THE SYSTEM SHALL renderizar un header con el título "TO-DO List" y el botón "Cerrar sesión", y el contenido de la ruta debajo.
- AC-02: WHEN el header se monta con sesión, THE SYSTEM SHALL llamar una vez a `GET /me` con `Authorization: Bearer`.
- AC-03: WHILE `getMe` está en curso, THE SYSTEM SHALL mostrar un `Spinner` con la etiqueta "Cargando usuario" en el bloque de usuario y mantener operativo el botón "Cerrar sesión".
- AC-04: WHEN `getMe` responde `200`, THE SYSTEM SHALL mostrar el `name` y el `email` recibidos como texto, en una sola línea con la forma "<name> | <email>" (separador `|` decorativo), truncando con elipsis si no caben.
- AC-05: WHEN `name` o `email` contienen marcado HTML (por ejemplo `<img src=x onerror=alert(1)>`), THE SYSTEM SHALL mostrarlos literalmente como texto, sin crear ningún elemento ni ejecutar nada.
- AC-06: THE SYSTEM SHALL NOT mostrar imagen, avatar ni foto de perfil en el header.
- AC-07: WHEN `getMe` falla con un error distinto de `401`, THE SYSTEM SHALL mostrar "No se pudo cargar tu perfil" con la acción "Reintentar", mantener operativo "Cerrar sesión" y no mostrar el `message` del servidor.
- AC-08: WHEN el usuario pulsa "Reintentar", THE SYSTEM SHALL volver a llamar a `GET /me` y mostrar el estado de carga.
- AC-09: WHEN `getMe` responde `401`, THE SYSTEM SHALL delegar en la política ante `401` de `login.md` (descartar el JWT y, si procede, un re-login silencioso con un máximo de 2 intentos consecutivos) sin mostrar el error del header.

Cerrar sesión con confirmación
- AC-10: WHEN el usuario pulsa "Cerrar sesión" en el header, THE SYSTEM SHALL abrir el modal de confirmación sin descartar el JWT, sin marcar el logout, sin vaciar la caché y sin emitir ninguna petición de red.
- AC-16: WHEN el modal está abierto, THE SYSTEM SHALL exponerlo con `role="dialog"` y `aria-modal="true"`, con el título "¿Cerrar sesión?" como nombre accesible (`aria-labelledby`), la descripción asociada por `aria-describedby` y los botones "Cancelar" y "Cerrar sesión".
- AC-17: WHEN el modal se abre, THE SYSTEM SHALL mover el foco a "Cancelar", mantener el foco atrapado dentro del modal con Tab y Shift+Tab, y dejar el contenido de fondo inerte (no operable por teclado ni por lectores de pantalla).
- AC-18: WHEN el usuario pulsa "Cancelar", la tecla Escape o hace click fuera del modal, THE SYSTEM SHALL cerrarlo sin cambiar nada (JWT, marca de logout y caché intactos, sin peticiones) y devolver el foco al botón "Cerrar sesión" del header.
- AC-19: WHEN el usuario confirma con el botón "Cerrar sesión" del modal, THE SYSTEM SHALL borrar el JWT de la variable de memoria, marcar el booleano de logout mediante `browser-storage.ts`, cerrar el modal y mostrar `/login`.
- AC-11: WHEN el usuario confirma el cierre de sesión, THE SYSTEM SHALL NOT emitir ninguna petición de red (el logout es solo del cliente).
- AC-12: WHEN el usuario confirma el cierre de sesión, THE SYSTEM SHALL cancelar las consultas en curso y vaciar la caché de TanStack Query para que no queden datos del usuario anterior (nombre, correo, tareas).
- AC-13: WHEN el usuario confirma el cierre de sesión, THE SYSTEM SHALL navegar a `/login` sustituyendo la entrada del historial, de modo que "Atrás" no muestre contenido protegido.
- AC-14: WHEN tras cerrar sesión se recarga la página, THE SYSTEM SHALL mostrar el login sin intentar el re-login silencioso.
- AC-15: THE SYSTEM SHALL permitir operar el botón "Cerrar sesión" del header con teclado y exponerlo con un nombre accesible que incluya "Cerrar sesión"; el icono es decorativo.
- AC-20: THE SYSTEM SHALL construir el modal con el componente `Modal` de `@libs`, que no contiene lógica de sesión: el cierre de sesión (descartar JWT, marca, caché, navegación) vive en `src/features/`.

## Fuera de alcance
- Foto o avatar de usuario (el contrato no lo ofrece).
- Menú desplegable de usuario, preferencias o tema.
- Cierre de sesión en Google, revocación del JWT o sincronización entre pestañas (limitación conocida aceptada, ver decisión 4).
- Variante móvil específica del header.
- El contenido de las pantallas (listado y formulario de tareas, E5).

## Decisiones de UX
Sally (`bmad-agent-ux-designer`) no estuvo disponible. El usuario aceptó el 2026-12-16 las propuestas de esta spec, que quedan como definitivas:
- Textos: título "TO-DO List", "Cerrar sesión", "Cargando usuario", "No se pudo cargar tu perfil", "Reintentar", y los del modal indicados arriba.
- Presentación del usuario: "Nombre | correo" en una línea (decisión 1), sin foto.
- Estado de carga del bloque de usuario: `Spinner` (no esqueleto).
- Título "TO-DO List" como texto, no enlace.
- Estilo: Tailwind por defecto con azul como acento y contenido de ancho acotado.

## Preguntas abiertas
Ninguna: las cuatro preguntas abiertas anteriores (correo en el header, confirmación de logout, datos tras logout y "Atrás", pestañas) están cerradas por el usuario (decisiones 1 a 4). A la espera de que el usuario pase la spec a `approved`.

## Trazabilidad
Las pruebas se escribirán tras la aprobación; las rutas son la propuesta de organización. Usan MSW derivado de `gateway.yaml`.

| AC | Requisito | operationId | Prueba (por escribir) |
|---|---|---|---|
| AC-01 | RF-02 | — | `src/features/layout/AppLayout.test.tsx` › header y contenido |
| AC-02 | RF-02 | getMe | `src/features/layout/UserMenu.test.tsx` › llama una vez a /me con Bearer |
| AC-03 | RF-02 | getMe | `src/features/layout/UserMenu.test.tsx` › estado de carga |
| AC-04 | RF-02 | getMe | `src/features/layout/UserMenu.test.tsx` › "Nombre \| correo" en una línea |
| AC-05 | RNF-05 | getMe | `src/features/layout/UserMenu.test.tsx` › payload XSS como texto |
| AC-06 | RF-02 | getMe | `src/features/layout/UserMenu.test.tsx` › sin imagen ni avatar |
| AC-07 | RF-02 | getMe | `src/features/layout/UserMenu.test.tsx` › error con reintento |
| AC-08 | RF-02 | getMe | `src/features/layout/UserMenu.test.tsx` › reintentar |
| AC-09 | RF-08 | getMe | `src/features/layout/UserMenu.test.tsx` › 401 delega en la política |
| AC-10 | RF-08 | — | `src/features/layout/logout.test.tsx` › pulsar abre el modal sin cambiar la sesión |
| AC-11 | RF-08 | — | `src/features/layout/logout.test.tsx` › confirmar no emite peticiones |
| AC-12 | RF-08, RNF-05 | — | `src/features/layout/logout.test.tsx` › confirmar vacía la caché |
| AC-13 | RF-08 | — | `src/features/layout/logout.test.tsx` › confirmar reemplaza el historial |
| AC-14 | RF-08 | startGoogleLogin | `src/features/layout/logout.test.tsx` › recarga sin re-login silencioso |
| AC-15 | RF-02 | — | `src/features/layout/AppLayout.test.tsx` › botón accesible por teclado |
| AC-16 | RF-08 | — | `src/libs/Modal/Modal.test.tsx` › roles y nombres accesibles; `src/features/layout/logout.test.tsx` › textos del modal |
| AC-17 | RF-08 | — | `src/libs/Modal/Modal.test.tsx` › foco inicial, trampa de foco y fondo inerte |
| AC-18 | RF-08 | — | `src/libs/Modal/Modal.test.tsx` › Escape, fondo y devolución del foco; `src/features/layout/logout.test.tsx` › cancelar no cambia nada |
| AC-19 | RF-08 | — | `src/features/layout/logout.test.tsx` › confirmar descarta JWT y marca logout |
| AC-20 | RNF-03 | — | `src/features/layout/logout.test.tsx` › usa `Modal` de `@libs`; `src/libs/Modal/Modal.test.tsx` › sin lógica de sesión |
