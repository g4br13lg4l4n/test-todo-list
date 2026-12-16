/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Origen del gateway (único origen permitido por `connect-src`). Ver .env.example. */
  readonly VITE_GATEWAY_URL: string
}
