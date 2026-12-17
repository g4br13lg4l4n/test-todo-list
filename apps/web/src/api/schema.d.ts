/**
 * Generado por `pnpm --filter @todo/web gen:api` desde contracts/openapi/gateway.yaml.
 * No editar a mano: el contrato es la fuente de verdad (RNF-04).
 */

export interface paths {
    "/auth/google": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Iniciar el login con Google
         * @description Inicio del SSO (RF-01). El SPA **navega** a esta URL (no la llama con
         *     `fetch`) con el `code_challenge` PKCE que derivó de su `code_verifier`.
         *     El gateway responde `302` hacia Google (`scope=openid email profile`,
         *     sin acceso offline) y guarda, **firmados en el `state` que envía a
         *     Google**, el `code_challenge` y el `state` del SPA; no guarda estado en
         *     servidor.
         *
         *     `prompt=none` pide un re-login silencioso: si Google no puede
         *     autenticar sin interacción, el callback vuelve con
         *     `error=login_required`. Tras un logout explícito el SPA no lo usa. No
         *     hay `redirect_uri`: el destino de vuelta es fijo en el servidor, para
         *     evitar un open redirect.
         */
        get: operations["startGoogleLogin"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/auth/google/callback": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Retorno de Google y redirección al SPA con un código
         * @description Destino al que Google redirige al usuario; solo lo invoca el navegador
         *     tras Google. Valida el `state` firmado (integridad y caducidad),
         *     intercambia el `code` de Google y verifica el `id_token` (firma, `iss`,
         *     `aud`, `exp`, `nonce` y `email_verified`).
         *
         *     Responde `302` al SPA (URL fija `SPA_CALLBACK_URL`, p. ej.
         *     `https://<spa>/auth/callback`) con los datos en el **fragmento**, para
         *     que no lleguen a logs ni a `Referer`:
         *
         *     - Éxito: `#code=<código>&state=<state del SPA>`. El código es **opaco
         *       para el SPA**, vale **60 s como máximo**, va ligado al
         *       `code_challenge` de `startGoogleLogin` y no es un JWT de acceso.
         *     - Fallo con un `state` válido: `#error=<error>&state=<state del SPA>`
         *       con `access_denied` (el usuario rechazó o su correo no está
         *       verificado), `login_required` (Google necesita interacción: el
         *       `prompt=none` falló) o `server_error` (cualquier otro fallo).
         *
         *     Si el `state` falta, no es válido o caducó no hay a quién redirigir de
         *     forma segura y responde `400 invalid_request`. Los demás parámetros que
         *     añada Google (`scope`, `authuser`, `prompt`, `hd`) se ignoran. Sin
         *     estado en servidor, el código puede canjearse más de una vez durante
         *     sus 60 s, pero solo con el `code_verifier` que no sale del SPA.
         */
        get: operations["googleLoginCallback"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/auth/token": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Canjear el código por el JWT de acceso
         * @description Canjea el código del callback más el `code_verifier` PKCE por el JWT de
         *     acceso (RF-01). El gateway comprueba firma y caducidad del código y que
         *     `BASE64URL(SHA-256(code_verifier))` coincida con el `code_challenge` al
         *     que quedó ligado; entonces emite el JWT ES256 con los claims descritos
         *     en la descripción del contrato. El JWT va **solo en el cuerpo** de la
         *     respuesta, nunca en una URL ni en una cabecera, y la respuesta no se
         *     cachea. No hay refresh token: al expirar, el SPA repite el login.
         *
         *     Un código inválido, caducado, manipulado o con un `code_verifier` que no
         *     corresponde responde `400 invalid_grant`, sin distinguir el motivo. Se
         *     usa `400` y no `401` a propósito: un `401` en este punto no es un JWT
         *     expirado y no debe disparar el re-login silencioso.
         */
        post: operations["exchangeToken"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/.well-known/jwks.json": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Clave pública de firma del JWT (JWKS)
         * @description Conjunto de claves públicas (RFC 7517) con las que se verifica el JWT de
         *     acceso. Lo consume el servicio Go; no requiere autenticación y nunca
         *     expone la clave privada (parámetro `d`). Una sola clave ES256 (P-256)
         *     en operación normal.
         *
         *     La respuesta es cacheable 5 minutos (`max-age=300`). En una rotación el
         *     gateway publica la clave nueva antes de firmar con ella y mantiene la
         *     anterior al menos 15 min más 5 min de caché; el verificador relee el
         *     JWKS, como mucho una vez por minuto, cuando encuentra un `kid`
         *     desconocido.
         */
        get: operations["getJwks"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/me": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Usuario actual
         * @description Datos del usuario autenticado para el header (RF-02): nombre y correo.
         *     El gateway verifica el JWT (firma, `alg`, `iss`, `aud`, `exp`) y
         *     devuelve los claims `name` y `email`; no consulta a Google ni a Go. `name` nunca está vacío: si Google no lo da, se usa la parte
         *     local del correo. Un JWT ausente, inválido o expirado responde `401`.
         */
        get: operations["getMe"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/tasks": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Listar las tareas del usuario (paginado)
         * @description Devuelve una página de las tareas del usuario autenticado (RF-03), de la
         *     más reciente a la más antigua por `createdAt` (a igual `createdAt`,
         *     desempate estable por `id` descendente). Se delega en `listTasks` de
         *     `tasks.yaml`, reenviando el `Authorization` sin interpretarlo.
         *
         *     **Paginación por cursor.** `limit` fija el tamaño de página (1 a 100,
         *     por defecto 20). Si hay más tareas, la respuesta incluye `nextCursor`;
         *     para pedir la página siguiente se repite la misma petición añadiendo
         *     `cursor=<nextCursor>`. `nextCursor` se **omite** en la última página y
         *     esa es la única señal de fin. El cursor es opaco: el SPA lo reenvía tal
         *     cual y no lo interpreta ni lo construye. Una petición pública equivale
         *     a una página: el gateway no recorre ni agrega páginas.
         *
         *     **Cambio de comportamiento.** Sin parámetros, la operación devuelve la
         *     primera página de 20 tareas y no todas, como hacía antes de esta
         *     versión del contrato (la Fase 1 inicial no paginaba). Quien necesite
         *     todas las tareas debe seguir `nextCursor` hasta que falte.
         *
         *     Una lista vacía responde `200` con `items: []` y sin `nextCursor`, no
         *     `404`. Un `limit` no entero, repetido o fuera de rango, o un `cursor`
         *     vacío, repetido, de formato inválido o manipulado, responde `422`
         *     (`validation_failed`) con `details[0].field` igual a `limit` o
         *     `cursor`, sin llegar al servicio de tareas. Un parámetro de query
         *     desconocido (p. ej. `userId`) responde `400`: el usuario sale solo del
         *     JWT.
         */
        get: operations["listTasks"];
        put?: never;
        /**
         * Crear una tarea
         * @description Crea una tarea para el usuario autenticado (RF-04). El servicio asigna
         *     `id`, `createdAt` y `updatedAt`, y la crea con `completed: false`. El
         *     `title` se recorta de espacios laterales antes de validar su longitud;
         *     una `description` vacía equivale a no enviarla. Un `title` vacío o de
         *     más de 200 caracteres, o una `description` de más de 2000, responde
         *     `422 validation_failed`.
         */
        post: operations["createTask"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/tasks/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /**
                 * @description Identificador de la tarea, el `id` que devolvió `createTask`. Un valor
                 *     con otro formato produce `400`.
                 * @example 7Hq2mXa9PzRtLw3KbN1c
                 */
                id: components["parameters"]["TaskId"];
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        /**
         * Eliminar una tarea
         * @description Elimina de forma **física** e irreversible una tarea del usuario
         *     autenticado (RF-06). La confirmación al usuario es responsabilidad del
         *     SPA. Repetir la operación sobre una tarea ya eliminada devuelve `404`,
         *     igual que para una tarea inexistente o de otro usuario.
         */
        delete: operations["deleteTask"];
        options?: never;
        head?: never;
        /**
         * Editar o alternar el estado de una tarea
         * @description Actualización parcial de una tarea del usuario autenticado. Cubre
         *     RF-05 (editar `title` y `description`) y RF-07 (alternar `completed`
         *     con un click sobre el elemento); el cuerpo lleva uno o más de esos
         *     campos y los omitidos no cambian.
         *
         *     - `completed: true` fija `completedAt` a la hora actual del servidor si
         *       aún no estaba completada; `completed: false` borra `completedAt`.
         *     - `description: null` elimina la descripción.
         *     - `id`, `createdAt`, `updatedAt` y `completedAt` no se pueden enviar:
         *       son de solo lectura y se rechazan como campo desconocido (`400`).
         *     - El gateway no exige "al menos un campo": un cuerpo `{}` lo decide el
         *       servicio y responde `422 validation_failed`.
         *
         *     Si la tarea no existe o pertenece a otro usuario responde `404`, igual
         *     en ambos casos.
         */
        patch: operations["updateTask"];
        trace?: never;
    };
}
export type webhooks = Record<string, never>;
export interface components {
    schemas: {
        /** @description Tarea personal de un usuario. Nunca incluye el `userId`. */
        Task: {
            /**
             * @description Identificador asignado por el servicio.
             * @example 7Hq2mXa9PzRtLw3KbN1c
             */
            readonly id: string;
            /**
             * @description Título de la tarea; obligatorio, 1 a 200 caracteres tras recortar espacios.
             * @example Comprar leche
             */
            title: string;
            /**
             * @description Descripción opcional, hasta 2000 caracteres. Se omite cuando no hay descripción.
             * @example Entera
             * @example 2 litros
             */
            description?: string;
            /** @description Si la tarea está completada. */
            completed: boolean;
            /**
             * Format: date-time
             * @description Momento en que se completó, en UTC. Se omite o es `null` mientras
             *     `completed` es `false`; el consumidor debe tratar ambos casos igual.
             */
            readonly completedAt?: string | null;
            /**
             * Format: date-time
             * @description Momento de creación, en UTC.
             */
            readonly createdAt: string;
            /**
             * Format: date-time
             * @description Momento de la última modificación, en UTC.
             */
            readonly updatedAt: string;
        };
        /** @description Una página de la lista de tareas. */
        TaskList: {
            /** @description Tareas de la página, de la más reciente a la más antigua. */
            items: components["schemas"]["Task"][];
            /**
             * @description Cursor opaco para pedir la página siguiente (`cursor` de
             *     `listTasks`). Se omite cuando no hay más páginas, incluida la lista
             *     vacía. El consumidor lo reenvía tal cual y no lo interpreta.
             */
            nextCursor?: string;
        };
        /** @description Cuerpo de `createTask`. No admite `userId` ni campos de solo lectura. */
        CreateTaskRequest: {
            /** @description Título de la tarea; obligatorio, 1 a 200 caracteres tras recortar espacios. */
            title: string;
            /** @description Descripción opcional, hasta 2000 caracteres. */
            description?: string;
        };
        /**
         * @description Cuerpo de `updateTask`: debe llevar al menos uno de los campos. Un
         *     cuerpo `{}` es una regla de dominio, no de forma: lo decide el servicio
         *     y responde `422 validation_failed`, por eso el esquema no declara
         *     `minProperties`. No admite `userId` ni campos de solo lectura.
         */
        UpdateTaskRequest: {
            /** @description Nuevo título, 1 a 200 caracteres tras recortar espacios. */
            title?: string;
            /** @description Nueva descripción, hasta 2000 caracteres; `null` la elimina. */
            description?: string | null;
            /** @description Nuevo estado de completado (alternar con click). */
            completed?: boolean;
        };
        /** @description Cuerpo de `exchangeToken` (PKCE, RFC 7636). */
        TokenRequest: {
            /** @description Código opaco recibido en el fragmento del redirect del callback; vale 60 s como máximo. */
            code: string;
            /** @description Secreto aleatorio del SPA cuyo `code_challenge` se envió a `startGoogleLogin` (RFC 7636 §4.1). */
            code_verifier: string;
        };
        /**
         * @description JWT de acceso emitido. Los nombres siguen RFC 6749 §5.1 (snake_case),
         *     a diferencia del resto de la API, que usa camelCase.
         */
        TokenResponse: {
            /** @description JWT ES256. El SPA lo guarda solo en memoria y lo envía como `Authorization: Bearer`. */
            access_token: string;
            /**
             * @description Siempre `Bearer`.
             * @enum {string}
             */
            token_type: "Bearer";
            /** @description Segundos de vida del JWT (900 = 15 min). No hay refresh, al expirar se repite el login. */
            expires_in: number;
        };
        /** @description Conjunto de claves públicas (RFC 7517). */
        Jwks: {
            /** @description Claves públicas vigentes; más de una solo durante una rotación. */
            keys: components["schemas"]["JsonWebKey"][];
        };
        /** @description Clave pública EC P-256 para verificar ES256. Nunca contiene el parámetro privado `d`. */
        JsonWebKey: {
            /**
             * @description Tipo de clave.
             * @enum {string}
             */
            kty: "EC";
            /**
             * @description Curva.
             * @enum {string}
             */
            crv: "P-256";
            /**
             * @description Algoritmo; el único admitido.
             * @enum {string}
             */
            alg: "ES256";
            /**
             * @description Uso de la clave.
             * @enum {string}
             */
            use: "sig";
            /** @description Identificador de la clave; coincide con el `kid` de la cabecera del JWT. */
            kid: string;
            /** @description Coordenada X, base64url. */
            x: string;
            /** @description Coordenada Y, base64url. */
            y: string;
        };
        /** @description Perfil del usuario autenticado, tomado de los claims del JWT. */
        Me: {
            /** @description Nombre para mostrar en el header. Se renderiza siempre como texto. */
            name: string;
            /**
             * Format: email
             * @description Correo verificado de la cuenta de Google.
             */
            email: string;
        };
        /** @description Formato común de todas las respuestas de error. */
        Error: {
            /**
             * @description Código estable y legible por máquina; nuevos códigos solo se añaden
             *     con un handoff `notice` a `ui`.
             *
             *     - `invalid_request`: petición malformada (JSON inválido, campo
             *       desconocido, tipo equivocado, `id` o parámetro con formato
             *       incorrecto, `state` inválido).
             *     - `invalid_grant`: el código del callback o el `code_verifier` no
             *       son válidos o caducaron.
             *     - `unauthorized`: JWT ausente o inválido.
             *     - `task_not_found`: la tarea no existe o es de otro usuario.
             *     - `validation_failed`: la petición tiene la forma correcta pero
             *       incumple una regla (título vacío o demasiado largo, cuerpo de
             *       actualización sin campos, `limit` fuera de rango o `cursor`
             *       inválido en la lista).
             *     - `payload_too_large`: el cuerpo supera 16 KiB.
             *     - `upstream_unavailable`: el servicio de tareas no está disponible.
             *     - `upstream_timeout`: el servicio de tareas no respondió a tiempo.
             *     - `internal_error`: fallo interno.
             * @enum {string}
             */
            code: "invalid_request" | "invalid_grant" | "unauthorized" | "task_not_found" | "validation_failed" | "payload_too_large" | "upstream_unavailable" | "upstream_timeout" | "internal_error";
            /**
             * @description Descripción breve para logs y depuración. No es estable ni debe
             *     mostrarse al usuario final; nunca revela datos de otro usuario ni
             *     detalles internos.
             */
            message: string;
            /** @description Errores por campo; solo presente con `validation_failed`. */
            details?: {
                /** @description Campo del cuerpo que incumple la regla. */
                field: string;
                /** @description Regla incumplida, en texto breve. */
                message: string;
            }[];
        };
    };
    responses: {
        /**
         * @description Petición malformada (`invalid_request`): JSON inválido, `id` o
         *     parámetro con formato incorrecto, campo desconocido o de tipo
         *     equivocado, o `state` inválido en el callback.
         */
        BadRequest: {
            headers: {
                "X-Content-Type-Options": components["headers"]["NoSniff"];
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["Error"];
            };
        };
        /**
         * @description Petición malformada (`invalid_request`) o código / `code_verifier`
         *     inválidos o caducados (`invalid_grant`). Este último no distingue el
         *     motivo.
         */
        BadRequestOrGrant: {
            headers: {
                "X-Content-Type-Options": components["headers"]["NoSniff"];
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["Error"];
            };
        };
        /**
         * @description JWT ausente, malformado, con firma o algoritmo inválidos, de otro
         *     emisor o audiencia, o expirado (`unauthorized`). El SPA descarta el
         *     token y reintenta el login silencioso solo si el token ya había
         *     expirado según su reloj local y con un máximo de 2 intentos
         *     consecutivos sin ningún éxito entre medias, salvo tras un logout
         *     explícito.
         */
        Unauthorized: {
            headers: {
                "WWW-Authenticate": components["headers"]["WWWAuthenticate"];
                "X-Content-Type-Options": components["headers"]["NoSniff"];
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["Error"];
            };
        };
        /**
         * @description La tarea no existe o pertenece a otro usuario (`task_not_found`). Ambos
         *     casos son indistinguibles a propósito, en código, mensaje y cabeceras,
         *     para no revelar la existencia de tareas de otro usuario.
         */
        NotFound: {
            headers: {
                "X-Content-Type-Options": components["headers"]["NoSniff"];
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["Error"];
            };
        };
        /** @description El cuerpo supera el límite de 16 KiB (`payload_too_large`). */
        PayloadTooLarge: {
            headers: {
                "X-Content-Type-Options": components["headers"]["NoSniff"];
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["Error"];
            };
        };
        /**
         * @description El cuerpo incumple una regla (`validation_failed`): título vacío o de
         *     más de 200 caracteres, descripción de más de 2000, o cuerpo de
         *     actualización sin campos. `details` indica el campo.
         */
        ValidationFailed: {
            headers: {
                "X-Content-Type-Options": components["headers"]["NoSniff"];
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["Error"];
            };
        };
        /**
         * @description Parámetros de consulta inválidos en `listTasks` (`validation_failed`):
         *     `limit` no entero, repetido, menor que 1 o mayor que 100, o `cursor`
         *     vacío, repetido, mal formado, manipulado o de más de 512 caracteres.
         *     `details[0].field` indica el parámetro (`limit` o `cursor`).
         */
        InvalidQuery: {
            headers: {
                "X-Content-Type-Options": components["headers"]["NoSniff"];
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["Error"];
            };
        };
        /**
         * @description El servicio de tareas no está disponible o respondió algo que incumple
         *     su contrato (`upstream_unavailable`). Las lecturas pueden reintentarse.
         */
        UpstreamUnavailable: {
            headers: {
                "X-Content-Type-Options": components["headers"]["NoSniff"];
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["Error"];
            };
        };
        /**
         * @description El servicio de tareas no respondió a tiempo (`upstream_timeout`). Una
         *     escritura puede haberse aplicado: no se reintenta a ciegas.
         */
        UpstreamTimeout: {
            headers: {
                "X-Content-Type-Options": components["headers"]["NoSniff"];
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["Error"];
            };
        };
        /**
         * @description Fallo interno (`internal_error`). El mensaje es genérico; el detalle
         *     solo se registra en los logs.
         */
        InternalError: {
            headers: {
                "X-Content-Type-Options": components["headers"]["NoSniff"];
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["Error"];
            };
        };
    };
    parameters: {
        /**
         * @description Tamaño máximo de la página, entero de 1 a 100; por defecto 20. Un valor
         *     fuera de rango, no entero o repetido produce `422`.
         * @example 20
         */
        Limit: number;
        /**
         * @description Cursor opaco de la página siguiente: el `nextCursor` de la respuesta
         *     anterior, sin modificar. Solo codifica una posición del listado
         *     (`createdAt` e `id` de la última tarea entregada), nunca el usuario: la
         *     consulta siempre se acota al `sub` del JWT. Se omite para pedir la
         *     primera página. Un cursor vacío, repetido, mal formado, manipulado o de
         *     más de 512 caracteres produce `422`.
         * @example eyJjIjoxNzk3MzU5NDAwMDAwMDAwLCJpIjoiWms0MHNEOHZRZTFZdE42dU9hMmYifQ
         */
        Cursor: string;
        /**
         * @description Identificador de la tarea, el `id` que devolvió `createTask`. Un valor
         *     con otro formato produce `400`.
         * @example 7Hq2mXa9PzRtLw3KbN1c
         */
        TaskId: string;
    };
    requestBodies: never;
    headers: {
        /**
         * @description Siempre `nosniff`, en toda respuesta.
         * @example nosniff
         */
        NoSniff: "nosniff";
        /**
         * @description Respuesta con datos de usuario o tokens; no se cachea.
         * @example no-store
         */
        CacheControlNoStore: "no-store";
        /**
         * @description Siempre `Bearer`, según RFC 6750.
         * @example Bearer
         */
        WWWAuthenticate: "Bearer";
    };
    pathItems: never;
}
export type $defs = Record<string, never>;
export interface operations {
    startGoogleLogin: {
        parameters: {
            query: {
                /**
                 * @description `BASE64URL(SHA-256(code_verifier))` según RFC 7636: 43 caracteres
                 *     base64url, sin relleno.
                 * @example E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM
                 */
                code_challenge: string;
                /**
                 * @description Solo se admite `S256`; `plain` se rechaza.
                 * @example S256
                 */
                code_challenge_method: "S256";
                /**
                 * @description Valor aleatorio del SPA, devuelto sin cambios al volver al SPA. El
                 *     SPA lo compara con el que generó para descartar respuestas ajenas.
                 * @example x7Qe2mLw9RtP4kZs1VbNc8Ya
                 */
                state: string;
                /**
                 * @description `none` para el re-login silencioso; `select_account` fuerza el
                 *     selector de cuentas de Google. Omitido, Google decide.
                 * @example none
                 */
                prompt?: "none" | "select_account";
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Redirección a Google para autenticar al usuario. */
            302: {
                headers: {
                    /**
                     * @description URL de autorización de Google (`accounts.google.com`).
                     * @example https://accounts.google.com/o/oauth2/v2/auth?response_type=code&client_id=1234.apps.googleusercontent.com&redirect_uri=https%3A%2F%2Fgateway.qa.example.com%2Fauth%2Fgoogle%2Fcallback&scope=openid%20email%20profile&state=signed-state
                     */
                    Location?: string;
                    "Cache-Control": components["headers"]["CacheControlNoStore"];
                    "X-Content-Type-Options": components["headers"]["NoSniff"];
                    [name: string]: unknown;
                };
                content?: never;
            };
            400: components["responses"]["BadRequest"];
            500: components["responses"]["InternalError"];
        };
    };
    googleLoginCallback: {
        parameters: {
            query: {
                /**
                 * @description El `state` firmado que el gateway envió a Google; Google lo devuelve igual.
                 * @example eyJhbGciOiJIUzI1NiJ9.c2lnbmVkLXN0YXRl.1fQ2mXa7PzRtLw3KbN1c
                 */
                state: string;
                /**
                 * @description Código de autorización de Google; presente salvo que Google informe un `error`.
                 * @example 4/0AfJohXn-ejemplo
                 */
                code?: string;
                /**
                 * @description Código de error OAuth de Google, p. ej. `access_denied` o `login_required`.
                 * @example access_denied
                 */
                error?: string;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Redirección al SPA con el código o el error en el fragmento de la URL. */
            302: {
                headers: {
                    /**
                     * @description `SPA_CALLBACK_URL` más el fragmento `#code=…&state=…` (éxito) o
                     *     `#error=…&state=…` (fallo). Nunca incluye un JWT de acceso.
                     */
                    Location?: string;
                    "Cache-Control": components["headers"]["CacheControlNoStore"];
                    "X-Content-Type-Options": components["headers"]["NoSniff"];
                    [name: string]: unknown;
                };
                content?: never;
            };
            400: components["responses"]["BadRequest"];
            500: components["responses"]["InternalError"];
        };
    };
    exchangeToken: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["TokenRequest"];
            };
        };
        responses: {
            /** @description JWT de acceso emitido. */
            200: {
                headers: {
                    "Cache-Control": components["headers"]["CacheControlNoStore"];
                    "X-Content-Type-Options": components["headers"]["NoSniff"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["TokenResponse"];
                };
            };
            400: components["responses"]["BadRequestOrGrant"];
            413: components["responses"]["PayloadTooLarge"];
            500: components["responses"]["InternalError"];
        };
    };
    getJwks: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Claves públicas vigentes. */
            200: {
                headers: {
                    /**
                     * @description Caché pública de 5 minutos.
                     * @example public, max-age=300
                     */
                    "Cache-Control"?: string;
                    "X-Content-Type-Options": components["headers"]["NoSniff"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Jwks"];
                };
            };
            500: components["responses"]["InternalError"];
        };
    };
    getMe: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Usuario autenticado. */
            200: {
                headers: {
                    "Cache-Control": components["headers"]["CacheControlNoStore"];
                    "X-Content-Type-Options": components["headers"]["NoSniff"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Me"];
                };
            };
            401: components["responses"]["Unauthorized"];
            500: components["responses"]["InternalError"];
        };
    };
    listTasks: {
        parameters: {
            query?: {
                /**
                 * @description Tamaño máximo de la página, entero de 1 a 100; por defecto 20. Un valor
                 *     fuera de rango, no entero o repetido produce `422`.
                 * @example 20
                 */
                limit?: components["parameters"]["Limit"];
                /**
                 * @description Cursor opaco de la página siguiente: el `nextCursor` de la respuesta
                 *     anterior, sin modificar. Solo codifica una posición del listado
                 *     (`createdAt` e `id` de la última tarea entregada), nunca el usuario: la
                 *     consulta siempre se acota al `sub` del JWT. Se omite para pedir la
                 *     primera página. Un cursor vacío, repetido, mal formado, manipulado o de
                 *     más de 512 caracteres produce `422`.
                 * @example eyJjIjoxNzk3MzU5NDAwMDAwMDAwLCJpIjoiWms0MHNEOHZRZTFZdE42dU9hMmYifQ
                 */
                cursor?: components["parameters"]["Cursor"];
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Página de tareas del usuario, posiblemente vacía. */
            200: {
                headers: {
                    "Cache-Control": components["headers"]["CacheControlNoStore"];
                    "X-Content-Type-Options": components["headers"]["NoSniff"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["TaskList"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthorized"];
            422: components["responses"]["InvalidQuery"];
            500: components["responses"]["InternalError"];
            502: components["responses"]["UpstreamUnavailable"];
            504: components["responses"]["UpstreamTimeout"];
        };
    };
    createTask: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["CreateTaskRequest"];
            };
        };
        responses: {
            /** @description Tarea creada. Devuelve el recurso completo. */
            201: {
                headers: {
                    "Cache-Control": components["headers"]["CacheControlNoStore"];
                    "X-Content-Type-Options": components["headers"]["NoSniff"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Task"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthorized"];
            413: components["responses"]["PayloadTooLarge"];
            422: components["responses"]["ValidationFailed"];
            500: components["responses"]["InternalError"];
            502: components["responses"]["UpstreamUnavailable"];
            504: components["responses"]["UpstreamTimeout"];
        };
    };
    deleteTask: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /**
                 * @description Identificador de la tarea, el `id` que devolvió `createTask`. Un valor
                 *     con otro formato produce `400`.
                 * @example 7Hq2mXa9PzRtLw3KbN1c
                 */
                id: components["parameters"]["TaskId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Tarea eliminada. Sin cuerpo. */
            204: {
                headers: {
                    "X-Content-Type-Options": components["headers"]["NoSniff"];
                    [name: string]: unknown;
                };
                content?: never;
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthorized"];
            404: components["responses"]["NotFound"];
            500: components["responses"]["InternalError"];
            502: components["responses"]["UpstreamUnavailable"];
            504: components["responses"]["UpstreamTimeout"];
        };
    };
    updateTask: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /**
                 * @description Identificador de la tarea, el `id` que devolvió `createTask`. Un valor
                 *     con otro formato produce `400`.
                 * @example 7Hq2mXa9PzRtLw3KbN1c
                 */
                id: components["parameters"]["TaskId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["UpdateTaskRequest"];
            };
        };
        responses: {
            /** @description Tarea actualizada. Devuelve el recurso completo. */
            200: {
                headers: {
                    "Cache-Control": components["headers"]["CacheControlNoStore"];
                    "X-Content-Type-Options": components["headers"]["NoSniff"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Task"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthorized"];
            404: components["responses"]["NotFound"];
            413: components["responses"]["PayloadTooLarge"];
            422: components["responses"]["ValidationFailed"];
            500: components["responses"]["InternalError"];
            502: components["responses"]["UpstreamUnavailable"];
            504: components["responses"]["UpstreamTimeout"];
        };
    };
}
