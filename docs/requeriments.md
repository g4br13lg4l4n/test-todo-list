Task: Genera el análsis dee los siguientes requerimientos.

contexto: Proyecto de desarrollo, el cual será un app TO-DO List

Espesificaciones: Se creará un monorepo para este proyecto.
El cual tendrá: 
Frontend:
- React latest.
- Backend Nodejs (xpress) como API Gateway
- Servicios en GO. 
DB: GCP-Firestore

Descripción de interfaz:
- SPA
- Login, con botón de login SSO Google
- Header con nombre de usuario logueado

Cuerpo de app: 
- Listado de tareas

Acciones
- Crear, Editar, Eliminar (Marcar tarea completada haciendo click sobre el elemento)

Consideraciones para frontend
- Utilizar Vite 8, TanStck.
- Libería de estilos Taiwind, Iconos: font-awesome.
- Los componentes reutulizables simples deben de estar en una carpeta libs, eso nos ayudará a importarlos de un solo lugar.

Arq del proyecto.
Arquitectura DDD, Clean Arq. Backend
Arq Clean code frontend, TDD.
DB: Driven Adapter

API debe de estar comentadas. Utililizaremos OpenAPI para su documentación y test.

Seguridad:
Utilizará SSO, refresh token y cookies para las sesiones, validar httpOnly para ambiente QA.

Ambientes:
Se tendrá el ambiente QA

Reglas en Git:
No se podrán subir cambios directos en GIT, todos los cambios a QA deben de pasar por un PR.
La rama QA no se podrá eliminar.
Se deben de crear Pipeline para verificar el código y su compilación







FASE 2:
Seguridad
El login tendrá un limite de intentos por IP
Crear pipeline para verificar que las libs utilizadas no contengan vulnerabilidades reportadas.

Ambientes:
Configurar ambiente PROD