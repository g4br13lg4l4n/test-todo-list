import { describe, expect, it } from 'vitest'
import {
  STORAGE_KEYS,
  clearLoggedOut,
  clearPkce,
  isLoggedOut,
  markLoggedOut,
  readPkce,
  savePkce,
} from './browser-storage'

const verifier = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk'
const state = 'x7Qe2mLw9RtP4kZs1VbNc8Ya'
// JWT con la forma de `access_token` del contrato (cabecera `eyJ…`).
const jwt =
  'eyJhbGciOiJFUzI1NiIsImtpZCI6InFhLTIwMjYtMTIiLCJ0eXAiOiJKV1QifQ.eyJpc3MiOiJodHRwczovL2dhdGV3YXkucWEuZXhhbXBsZS5jb20ifQ.BwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwc'

const allStoredValues = () =>
  [window.sessionStorage, window.localStorage].flatMap((store) =>
    Array.from({ length: store.length }, (_, i) => store.getItem(store.key(i)!) ?? ''),
  )

describe('guarda del almacenamiento del navegador (ADR 0001)', () => {
  it('state y code_verifier se guardan en sessionStorage y se leen', () => {
    savePkce({ state, codeVerifier: verifier })

    expect(readPkce()).toEqual({ state, codeVerifier: verifier })
    expect(window.sessionStorage.getItem(STORAGE_KEYS.pkceState)).toBe(state)
    expect(window.localStorage.length).toBe(0)
  })

  it('clearPkce los borra: tras el callback no queda state ni code_verifier', () => {
    savePkce({ state, codeVerifier: verifier })

    clearPkce()

    expect(readPkce()).toBeNull()
    expect(window.sessionStorage.length).toBe(0)
  })

  it('readPkce devuelve null si falta alguno de los dos valores', () => {
    window.sessionStorage.setItem(STORAGE_KEYS.pkceState, state)

    expect(readPkce()).toBeNull()
  })

  it('el booleano de logout se marca, se lee y se limpia', () => {
    expect(isLoggedOut()).toBe(false)

    markLoggedOut()
    expect(isLoggedOut()).toBe(true)
    expect(window.sessionStorage.getItem(STORAGE_KEYS.loggedOut)).toBe('1')

    clearLoggedOut()
    expect(isLoggedOut()).toBe(false)
    expect(window.sessionStorage.length).toBe(0)
  })

  it('rechaza guardar un JWT como code_verifier o state, y no deja nada escrito', () => {
    expect(() => savePkce({ state, codeVerifier: jwt })).toThrow()
    expect(() => savePkce({ state: jwt, codeVerifier: verifier })).toThrow()
    expect(window.sessionStorage.length).toBe(0)
  })

  it('rechaza valores que no cumplen el formato PKCE del contrato', () => {
    expect(() => savePkce({ state, codeVerifier: 'corto' })).toThrow()
    expect(() => savePkce({ state: 'corto', codeVerifier: verifier })).toThrow()
    expect(() => savePkce({ state: 'estado con espacios!!', codeVerifier: verifier })).toThrow()
    expect(window.sessionStorage.length).toBe(0)
  })

  it('un verifier aleatorio con dos puntos (válido en RFC 7636) no se confunde con un JWT', () => {
    const verifierWithDots = 'aaaaaaaaaaaaaaaa.bbbbbbbbbbbbbbbbbbbbbb.cccccccccccc'.slice(0, 50)
    expect(() => savePkce({ state, codeVerifier: verifierWithDots })).not.toThrow()
  })

  it('en ningún caso el almacenamiento contiene un JWT', () => {
    savePkce({ state, codeVerifier: verifier })
    markLoggedOut()

    expect(allStoredValues().some((value) => value.includes(jwt) || value.startsWith('eyJ'))).toBe(false)
  })
})
