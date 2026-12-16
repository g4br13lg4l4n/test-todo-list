import cors from 'cors'
import helmet from 'helmet'
import type { RequestHandler } from 'express'

/** CSP de una API JSON: no carga nada ni se puede enmarcar. */
export function apiHelmet(): RequestHandler {
  return helmet({
    contentSecurityPolicy: {
      useDefaults: false,
      directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] },
    },
  })
}

/** CSP propia de Swagger UI (solo QA/local): scripts y estilos propios, sin comodines ni scripts inline. */
export function docsHelmet(): RequestHandler {
  return helmet({
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'none'"],
        scriptSrc: ["'self'"],
        // Swagger UI aplica estilos en línea desde su bundle; los scripts siguen sin 'unsafe-inline'.
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:'],
        fontSrc: ["'self'", 'data:'],
        connectSrc: ["'self'"],
        baseUri: ["'none'"],
        formAction: ["'none'"],
        frameAncestors: ["'none'"],
      },
    },
  })
}

/** Solo el origen exacto del SPA; sin credentials (no hay cookies) ni comodines. */
export function spaCors(spaOrigin: string): RequestHandler {
  return cors({
    origin: (origin, callback) => callback(null, origin === spaOrigin ? spaOrigin : false),
    methods: ['GET', 'POST', 'PATCH', 'DELETE'],
    allowedHeaders: ['Authorization', 'Content-Type'],
    credentials: false,
    maxAge: 600,
    optionsSuccessStatus: 204,
  })
}
