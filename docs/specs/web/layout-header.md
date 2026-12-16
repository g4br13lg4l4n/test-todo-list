---
feature: layout-header
status: draft              # draft | approved | implemented. Solo el usuario la pasa a `approved`.
requirements: [RF-02, RF-08, RNF-05, RNF-03]
api: [getMe]
---

# Layout y header con usuario y cierre de sesión

## Intención
Una vez autenticado, el usuario ve en todas las pantallas un header con su nombre y su correo (de `GET /me`) y un botón para cerrar sesión. Cerrar sesión descarta el JWT en memoria y evita el re-login silencioso hasta que el usuario pulse el botón de Google (RF-08).

Depende de `login.md` (sesión en memoria, política ante `401`, marca de logout). El listado de tareas (`tasks-list.md`, E5) se monta dentro del layout.

## Contrato
- `GET /me` (`getMe`) devuelve solo `{ name, email }`. `name` nunca es vacío (el gateway usa la parte local del correo si Google no da nombre). No hay foto ni avatar: la spec no debe mostrar ni reservar espacio para una imagen de perfil.
- No existe endpoint de logout: cerrar sesión es solo del cliente y no genera ninguna petición. El JWT emitido sigue siendo válido en el servidor hasta expirar (≤15 min).

## Estructura
- Layout de las rutas protegidas: `<header>` (landmark `banner`) y debajo el contenido de la ruta (`<main>`).
- Header, de izquierda a derecha: título "TO-DO List"; a la derecha, bloque de usuario (nombre y correo) y botón "Cerrar sesión" con el icono `faRightFromBracket` de Font Awesome empaquetado (`Icon` de `@libs`) más el texto.
- Se construye con componentes de `@libs` (`Button`, `Icon`, `Spinner`); la lógica de sesión y de `getMe` vive en `src/features/`, no en `libs`.
- Datos de usuario siempre como texto: nunca `dangerouslySetInnerHTML`, `innerHTML` ni conversión a enlaces.

## Estados de UI
| Estado | Cuándo | Qué ve el usuario |
|---|---|---|
| Cargando | `getMe` en curso | En el bloque de usuario, un `Spinner` con la etiqueta "Cargando usuario". El título y el botón "Cerrar sesión" ya están disponibles. |
| Éxito | `getMe` `200` | Nombre (destacado) y correo (secundario) como texto. Si no caben, se truncan con elipsis y el texto completo queda accesible. |
| Vacío | No aplica | El contrato garantiza `name` y `email` no vacíos. Si faltaran, se trata como error. |
| Error | `getMe` falla con algo distinto de `401` (red, `5xx`, `500 internal_error`) | En lugar de nombre y correo: "No se pudo cargar tu perfil" con la acción "Reintentar" (vuelve a llamar a `getMe`). El botón "Cerrar sesión" sigue disponible. |
| Sesión inválida | `getMe` `401` | No es un estado del header: aplica la política ante `401` de `login.md`. |

## Criterios de aceptación
- AC-01: WHEN hay sesión en una ruta protegida, THE SYSTEM SHALL renderizar un header con el título "TO-DO List" y el botón "Cerrar sesión", y el contenido de la ruta debajo.
- AC-02: WHEN el header se monta con sesión, THE SYSTEM SHALL llamar una vez a `GET /me` con `Authorization: Bearer`.
- AC-03: WHILE `getMe` está en curso, THE SYSTEM SHALL mostrar un `Spinner` con la etiqueta "Cargando usuario" en el bloque de usuario y mantener operativo el botón "Cerrar sesión".
- AC-04: WHEN `getMe` responde `200`, THE SYSTEM SHALL mostrar el `name` y el `email` recibidos como texto.
- AC-05: WHEN `name` o `email` contienen marcado HTML (por ejemplo `<img src=x onerror=alert(1)>`), THE SYSTEM SHALL mostrarlos literalmente como texto, sin crear ningún elemento ni ejecutar nada.
- AC-06: THE SYSTEM SHALL NOT mostrar imagen, avatar ni foto de perfil en el header.
- AC-07: WHEN `getMe` falla con un error distinto de `401`, THE SYSTEM SHALL mostrar "No se pudo cargar tu perfil" con la acción "Reintentar", mantener operativo "Cerrar sesión" y no mostrar el `message` del servidor.
- AC-08: WHEN el usuario pulsa "Reintentar", THE SYSTEM SHALL volver a llamar a `GET /me` y mostrar el estado de carga.
- AC-09: WHEN `getMe` responde `401`, THE SYSTEM SHALL delegar en la política ante `401` de `login.md` (descartar el JWT y, si procede, un re-login silencioso con un máximo de 2 intentos consecutivos) sin mostrar el error del header.
- AC-10: WHEN el usuario pulsa "Cerrar sesión", THE SYSTEM SHALL borrar el JWT de la variable de memoria, marcar el booleano de logout mediante `browser-storage.ts` y mostrar `/login`.
- AC-11: WHEN el usuario pulsa "Cerrar sesión", THE SYSTEM SHALL NOT emitir ninguna petición de red (el logout es solo del cliente).
- AC-12: WHEN el usuario cierra sesión, THE SYSTEM SHALL cancelar las consultas en curso y vaciar la caché de TanStack Query para que no queden datos del usuario anterior (nombre, correo, tareas).
- AC-13: WHEN el usuario cierra sesión, THE SYSTEM SHALL navegar a `/login` sustituyendo la entrada del historial, de modo que "Atrás" no muestre contenido protegido.
- AC-14: WHEN tras cerrar sesión se recarga la página, THE SYSTEM SHALL mostrar el login sin intentar el re-login silencioso.
- AC-15: THE SYSTEM SHALL permitir operar el botón "Cerrar sesión" con teclado y exponerlo con un nombre accesible que incluya "Cerrar sesión"; el icono es decorativo.

## Fuera de alcance
- Foto o avatar de usuario (el contrato no lo ofrece).
- Menú desplegable de usuario, preferencias o tema.
- Confirmación antes de cerrar sesión.
- Cierre de sesión en Google, revocación del JWT o sincronización entre pestañas.
- El contenido de las pantallas (listado y formulario de tareas, E5).

## Pendiente de UX
Sally (`bmad-agent-ux-designer`) no estuvo disponible al redactar la spec. Preguntas para el usuario antes de aprobar:
1. Textos finales: título del header, "Cerrar sesión", "Cargando usuario", "No se pudo cargar tu perfil", "Reintentar".
2. En móvil, ¿se muestran nombre y correo o solo el nombre? ¿Se oculta el texto del botón y queda solo el icono con etiqueta accesible?
3. Jerarquía visual: ¿nombre en negrita y correo en gris debajo, o ambos en una línea?
4. Estado de carga del bloque de usuario: ¿spinner o esqueleto con el ancho aproximado del nombre?
5. ¿El título "TO-DO List" es un enlace a `/`, o solo texto?
6. ¿Ancho máximo del contenido y paleta (Tailwind por defecto, azul como acento) o hay una guía visual?

## Preguntas abiertas
Lo que bloquea la aprobación:
1. **Correo en el header.** El handoff deja `name` obligatorio y `email` "si la spec lo pide". Esta spec lo pide (confirmado por el usuario: "name y email"). ¿Se mantiene en todas las resoluciones?
2. **Confirmación de logout.** Se asume sin confirmación (RF-08 no la pide). ¿Se acepta?
3. **Datos tras logout y "Atrás".** AC-12 y AC-13 vacían la caché y sustituyen el historial. ¿Es suficiente, o se requiere recargar la página al cerrar sesión?
4. **Pestañas.** El logout solo aplica a la pestaña actual (el JWT está en memoria y la marca en `sessionStorage`, por pestaña). Ver pregunta abierta 2 de `login.md`.

## Trazabilidad
Las pruebas se escribirán tras la aprobación; las rutas son la propuesta de organización. Usan MSW derivado de `gateway.yaml`.

| AC | Requisito | operationId | Prueba (por escribir) |
|---|---|---|---|
| AC-01 | RF-02 | — | `src/features/layout/AppLayout.test.tsx` › header y contenido |
| AC-02 | RF-02 | getMe | `src/features/layout/UserMenu.test.tsx` › llama una vez a /me con Bearer |
| AC-03 | RF-02 | getMe | `src/features/layout/UserMenu.test.tsx` › estado de carga |
| AC-04 | RF-02 | getMe | `src/features/layout/UserMenu.test.tsx` › nombre y correo |
| AC-05 | RNF-05 | getMe | `src/features/layout/UserMenu.test.tsx` › payload XSS como texto |
| AC-06 | RF-02 | getMe | `src/features/layout/UserMenu.test.tsx` › sin imagen ni avatar |
| AC-07 | RF-02 | getMe | `src/features/layout/UserMenu.test.tsx` › error con reintento |
| AC-08 | RF-02 | getMe | `src/features/layout/UserMenu.test.tsx` › reintentar |
| AC-09 | RF-08 | getMe | `src/features/layout/UserMenu.test.tsx` › 401 delega en la política |
| AC-10 | RF-08 | — | `src/features/layout/logout.test.tsx` › descarta JWT y marca logout |
| AC-11 | RF-08 | — | `src/features/layout/logout.test.tsx` › ninguna petición sale |
| AC-12 | RF-08, RNF-05 | — | `src/features/layout/logout.test.tsx` › vacía la caché |
| AC-13 | RF-08 | — | `src/features/layout/logout.test.tsx` › reemplaza el historial |
| AC-14 | RF-08 | startGoogleLogin | `src/features/layout/logout.test.tsx` › recarga sin re-login silencioso |
| AC-15 | RF-02 | — | `src/features/layout/AppLayout.test.tsx` › botón accesible por teclado |
