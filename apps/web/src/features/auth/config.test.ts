import { afterEach, describe, expect, it, vi } from 'vitest'
import { gatewayUrl } from './config'

describe('configuración del gateway (login.md AC-28)', () => {
  afterEach(() => vi.stubEnv('VITE_GATEWAY_URL', 'http://localhost:3000'))

  it('AC-28: la base sale solo del origen de VITE_GATEWAY_URL', () => {
    vi.stubEnv('VITE_GATEWAY_URL', 'https://gateway.otro.example:8443/ignorado?x=1')

    expect(gatewayUrl().origin).toBe('https://gateway.otro.example:8443')
    expect(gatewayUrl('/auth/google').href).toBe('https://gateway.otro.example:8443/auth/google')
  })

  it('AC-28: sin la variable falla de forma explícita, sin una dirección por defecto', () => {
    vi.stubEnv('VITE_GATEWAY_URL', '')

    expect(() => gatewayUrl()).toThrow(/VITE_GATEWAY_URL/)
  })

  it('AC-28: un valor que no es una URL falla de forma explícita', () => {
    vi.stubEnv('VITE_GATEWAY_URL', 'no es una url')

    expect(() => gatewayUrl()).toThrow(/VITE_GATEWAY_URL/)
  })
})
