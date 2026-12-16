/** Navegación completa del navegador (no `fetch`) hacia el gateway. Aislada para poder sustituirla en pruebas. */
export function redirectTo(url: string): void {
  window.location.assign(url)
}
