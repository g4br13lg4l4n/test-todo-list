---
from: infra            # E6, sin carril: remitente permitido en docs/handoffs/README.md
to: ui
kind: notice
status: acknowledged
branch: feature/e6-infra-local
contract: infra/firebase/firebase.json
blocks: false
blocked-by:
---

## Qué cambió / qué se pide

E6 versiona las cabeceras de seguridad del hosting del SPA en `infra/firebase/firebase.json`
(RNF-05, `apps/web/AGENTS.md`). En QA la CSP va como `Content-Security-Policy-Report-Only`:

```
default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self';
connect-src <origen del gateway>; manifest-src 'self'; object-src 'none'; base-uri 'none';
frame-ancestors 'none'; form-action 'self'
```

Tres puntos que dependen del SPA y pueden generar violaciones (o bloquear la app al pasar a enforce):

1. **`style-src 'self'` sin `'unsafe-inline'`.** `@fortawesome/fontawesome-svg-core` inyecta por defecto un
   `<style>` en línea al iniciar. Para cumplir la CSP hay que fijar `config.autoAddCss = false` e importar
   `@fortawesome/fontawesome-svg-core/styles.css` (queda empaquetado por Vite). Atributos `style=""` en el JSX
   también violan `style-src` (usar clases de Tailwind).
2. **`VITE_GATEWAY_URL` debe ser exactamente el origen del gateway** (esquema + host, sin barra final ni ruta).
   Se incrusta al compilar y el despliegue lo usa como único valor de `connect-src`; si difieren, el navegador
   (en enforce) bloquea las llamadas. El workflow `deploy-qa.yml` usa la misma variable `GATEWAY_PUBLIC_URL`
   para ambos.
3. **Rutas del SPA.** Cualquier ruta (p. ej. `/auth/callback`) se reescribe a `index.html`; el gateway debe
   redirigir a una ruta que el router del SPA conozca.

## Qué debe hacer el destinatario

- Confirmar (o rechazar con motivo) que el SPA no necesita estilos ni scripts en línea; si los necesita,
  proponer el cambio de CSP antes de pasar a enforce.
- Tras el primer despliegue a QA, revisar la consola del navegador y los informes de Report-Only: sin
  violaciones de `script-src`, `style-src` ni `connect-src` en login, listado y logout.

## Respuesta

Recibida por `ui` en E5 (`feature/e5-tareas-ui`). Estado: `acknowledged` hasta revisar un despliegue real.

1. **Estilos en línea.** Hecho: `Icon` (`src/libs/Icon/Icon.tsx`) fija `config.autoAddCss = false` e importa `@fortawesome/fontawesome-svg-core/styles.css` (empaquetado por Vite); ningún JSX usa `style=` y `source-guards.test.ts` lo exige. El SPA no necesita estilos ni scripts en línea.
2. **`VITE_GATEWAY_URL`.** Sin cambios: la base sale solo de esa variable (`gatewayUrl().origin`).
3. **Rutas del SPA.** Sin cambios: `/`, `/login` y `/auth/callback`.

Pendiente (no verificable aquí): tras el primer despliegue a QA, abrir login, listado, crear/editar/eliminar y logout en un navegador real y comprobar que la consola y los informes de Report-Only no muestran violaciones de `script-src`, `style-src` ni `connect-src`. Nada se probó en navegador.
