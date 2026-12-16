import { afterEach, describe, expect, it, vi } from 'vitest'
import { deriveCodeChallenge, generateCodeVerifier, generateState, parseStateAttempt } from './pkce'

describe('PKCE (login.md AC-06)', () => {
  afterEach(() => vi.restoreAllMocks())

  it('AC-06: code_verifier de 43 a 128 caracteres de [A-Za-z0-9-._~], distinto en cada llamada', () => {
    const a = generateCodeVerifier()
    const b = generateCodeVerifier()

    expect(a).toMatch(/^[A-Za-z0-9\-._~]{43,128}$/)
    expect(b).toMatch(/^[A-Za-z0-9\-._~]{43,128}$/)
    expect(a).not.toBe(b)
  })

  it('AC-06: usa crypto.getRandomValues (no Math.random)', () => {
    const random = vi.spyOn(Math, 'random')
    const getRandomValues = vi.spyOn(crypto, 'getRandomValues')

    generateCodeVerifier()
    generateState(0)

    expect(getRandomValues).toHaveBeenCalled()
    expect(random).not.toHaveBeenCalled()
  })

  it('AC-06: code_challenge = BASE64URL(SHA-256(verifier)) de 43 caracteres sin relleno (vector de RFC 7636)', async () => {
    const challenge = await deriveCodeChallenge('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')

    expect(challenge).toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM')
    expect(challenge).toMatch(/^[A-Za-z0-9_-]{43}$/)
  })

  it('AC-06: el code_challenge de un verifier generado tiene 43 caracteres base64url', async () => {
    expect(await deriveCodeChallenge(generateCodeVerifier())).toMatch(/^[A-Za-z0-9_-]{43}$/)
  })

  it('AC-06 y AC-29: state = parte aleatoria de al menos 22 caracteres + sufijo -n<k>', () => {
    for (const attempt of [0, 1, 2]) {
      const state = generateState(attempt)

      expect(state).toMatch(new RegExp(`^[A-Za-z0-9_-]{22,}-n${attempt}$`))
      expect(state.length).toBeGreaterThanOrEqual(16)
      expect(state.length).toBeLessThanOrEqual(128)
      expect(state).toMatch(/^[A-Za-z0-9_-]{16,128}$/)
    }
    expect(generateState(0)).not.toBe(generateState(0))
  })

  it('AC-29: rechaza un contador fuera de 0 a 2', () => {
    expect(() => generateState(3)).toThrow()
    expect(() => generateState(-1)).toThrow()
    expect(() => generateState(1.5)).toThrow()
  })

  it('AC-29: parseStateAttempt lee k del sufijo y rechaza lo demás', () => {
    expect(parseStateAttempt(`${'a'.repeat(30)}-n0`)).toBe(0)
    expect(parseStateAttempt(`${'a'.repeat(30)}-n1`)).toBe(1)
    expect(parseStateAttempt(`${'a'.repeat(30)}-n2`)).toBe(2)
    expect(parseStateAttempt(`${'a'.repeat(30)}-n3`)).toBeNull()
    expect(parseStateAttempt(`${'a'.repeat(30)}-n`)).toBeNull()
    expect(parseStateAttempt(`${'a'.repeat(30)}`)).toBeNull()
    expect(parseStateAttempt(`${'a'.repeat(30)}-n12`)).toBeNull()
  })
})
