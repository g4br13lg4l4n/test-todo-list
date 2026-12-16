export interface Logger {
  error(message: string, meta?: Record<string, unknown>): void
}

/** Registro en JSON por stderr (Cloud Run lo recoge). Nunca recibe tokens, cabeceras ni cuerpos. */
export const stderrLogger: Logger = {
  error(message, meta) {
    process.stderr.write(`${JSON.stringify({ severity: 'ERROR', message, ...meta })}\n`)
  },
}
