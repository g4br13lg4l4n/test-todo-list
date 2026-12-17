# Patrones de diseño aplicados

El examen exige al menos 2 patrones de diseño por capa (2 en front y 2 en back), indicando en el código dónde se utilizan. Cada uso está señalado con un comentario de cabecera con el formato fijo `Patrón de diseño: <Nombre> — <rol>`, de modo que se encuentran con una búsqueda de texto:

```bash
grep -rn "Patrón de diseño:" apps/web/src apps/gateway/src services/tasks
```

Todos los patrones de esta lista ya existían en el código; las anotaciones solo los nombran. La prueba `scripts/patterns/patrones-de-diseno.test.mjs` (`pnpm test:patterns`, parte de `pnpm test` y de CI) falla si alguna capa tiene menos de 2 anotaciones en código de producción o si esta tabla enlaza a un archivo que no existe.

## Front (`apps/web`)

| Patrón | Archivo | Rol |
| --- | --- | --- |
| Observer | [session.ts](../apps/web/src/features/auth/session.ts) | La sesión en memoria notifica a sus suscriptores solo cuando cambia el snapshot. |
| Hook personalizado | [use-session.ts](../apps/web/src/features/auth/use-session.ts) | Encapsula `useSyncExternalStore` para que los componentes lean la sesión sin conocer la suscripción. |
| Provider (Context API) | [api-context.tsx](../apps/web/src/features/auth/api-context.tsx) | Inyecta el cliente de la API en el árbol; las pruebas pueden proveer otro. |
| Optimistic Update | [use-display-tasks.ts](../apps/web/src/features/tasks/use-display-tasks.ts) | Pinta ya las escrituras en vuelo sobre la caché y revierte solo la tarea afectada si fallan. |
| Interceptor | [session-api.ts](../apps/web/src/features/auth/session-api.ts) | Engancha la política ante `401` y el reinicio de intentos a cada respuesta del cliente HTTP. |
| Route Guard (Proxy de protección) | [ProtectedRoute.tsx](../apps/web/src/features/auth/ProtectedRoute.tsx) | Decide si el contenido protegido se monta, se redirige a `/login` o espera. |
| Composición de componentes | [AppLayout.tsx](../apps/web/src/features/layout/AppLayout.tsx) | Recibe el contenido por `children` y compone el menú de usuario y el cierre de sesión. |

## Gateway (`apps/gateway`)

| Patrón | Archivo | Rol |
| --- | --- | --- |
| Strategy | [service-auth.ts](../apps/gateway/src/clients/service-auth.ts) | `ServiceTokenProvider` intercambia la identidad de servicio según `GO_SERVICE_AUTH`; las pruebas usan un proveedor falso. |
| Proxy de caché con deduplicación (single-flight) | [service-auth.ts](../apps/gateway/src/clients/service-auth.ts) | Cachea el ID token y hace que las peticiones concurrentes compartan una sola renovación. |
| Adapter / Gateway de servicio remoto | [tasks-client.ts](../apps/gateway/src/clients/tasks-client.ts) | Oculta HTTP, cabeceras de identidad, plazo y validación contra `tasks.yaml` tras `TasksClient`. |
| Middleware (cadena de responsabilidad) | [contract-middleware.ts](../apps/gateway/src/http/contract-middleware.ts) | Valida la petición contra el contrato y corta con un error antes del manejador. |
| Decorator | [contract-middleware.ts](../apps/gateway/src/http/contract-middleware.ts) | Envuelve `res.json` para comprobar la respuesta contra el contrato antes de enviarla. |
| Factory Function | [app.ts](../apps/gateway/src/app.ts) | `serviceTokensFor` decide qué proveedor de ID tokens construir. |
| Inyección de dependencias (Composition Root) | [app.ts](../apps/gateway/src/app.ts) | `createApp` recibe sus dependencias, construye los servicios y los reparte a las rutas. |

## Servicio Go (`services/tasks`)

| Patrón | Archivo | Rol |
| --- | --- | --- |
| Repository | [repository.go](../services/tasks/internal/ports/repository.go) | `TaskRepository` presenta la persistencia como una colección de tareas. |
| Puertos y adaptadores (hexagonal) | [repository.go](../services/tasks/internal/ports/repository.go) | Puerto de salida que implementa `adapters/firestore` y consume `application` sin importarlo. |
| Adapter | [repository.go](../services/tasks/internal/adapters/firestore/repository.go) | Traduce `domain.Task` al SDK de Firestore; el SDK no sale de este paquete. |
| Service Layer (casos de uso) | [service.go](../services/tasks/internal/application/service.go) | Única entrada a las reglas de negocio, sin conocer HTTP ni Firestore. |
| Inyección de dependencias (por constructor) | [service.go](../services/tasks/internal/application/service.go) | `NewService` recibe el repositorio y el reloj como interfaces; las pruebas inyectan fakes. |
| Decorator (middleware) | [middleware.go](../services/tasks/internal/adapters/http/middleware.go) | `authenticate` envuelve un `http.Handler` y añade la verificación del JWT. |
| Cadena de responsabilidad (middleware) | [handler.go](../services/tasks/internal/adapters/http/handler.go) | `NewHandler` encadena `recoverer`, `secureHeaders` y `authenticate` antes del mux. |
| Factory Method | [task.go](../services/tasks/internal/domain/task.go) | `NewTask` es la única vía para crear una tarea válida. |
| Composition Root | [main.go](../services/tasks/cmd/tasks/main.go) | Único lugar que instancia y conecta verificador, repositorio y servicio. |
