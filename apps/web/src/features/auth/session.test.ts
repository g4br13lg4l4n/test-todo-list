import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  clearSession,
  discardAccessToken,
  getAccessToken,
  getSessionSnapshot,
  getSilentAttempts,
  hasHandledUnauthorized,
  isRedirecting,
  markRedirecting,
  markUnauthorizedHandled,
  resetSilentAttempts,
  setAccessToken,
  setNotice,
  setSilentAttempts,
  subscribeSession,
} from './session'

const JWT = 'aaa.bbb.ccc'

describe('sesión en memoria (login.md AC-14, AC-19, AC-21, AC-22, AC-27)', () => {
  beforeEach(() => {
    vi.spyOn(Date, 'now').mockReturnValue(1_000_000)
    clearSession()
  })
  afterEach(() => vi.restoreAllMocks())

  it('AC-14: el JWT vive en una variable de módulo y no en ningún almacenamiento', () => {
    setAccessToken(JWT, 900)

    expect(getAccessToken()).toBe(JWT)
    expect(getSessionSnapshot().authenticated).toBe(true)
    expect(JSON.stringify({ ...window.localStorage })).not.toContain(JWT)
    expect(JSON.stringify({ ...window.sessionStorage })).not.toContain(JWT)
  })

  it('AC-21: sin sesión no hay JWT', () => {
    expect(getAccessToken()).toBeNull()
    expect(getSessionSnapshot().authenticated).toBe(false)
  })

  it('AC-22/AC-23: descartar un JWT aún vigente según el reloj local informa expired=false', () => {
    setAccessToken(JWT, 900)
    vi.spyOn(Date, 'now').mockReturnValue(1_000_000 + 899_000)

    expect(discardAccessToken()).toEqual({ hadToken: true, expired: false })
    expect(getAccessToken()).toBeNull()
    expect(getSessionSnapshot().authenticated).toBe(false)
  })

  it('AC-23: descartar un JWT que superó expires_in informa expired=true', () => {
    setAccessToken(JWT, 900)
    vi.spyOn(Date, 'now').mockReturnValue(1_000_000 + 900_000)

    expect(discardAccessToken()).toEqual({ hadToken: true, expired: true })
  })

  it('AC-23: sin JWT se considera expirado', () => {
    expect(discardAccessToken()).toEqual({ hadToken: false, expired: true })
  })

  it('AC-27: el contador de intentos silenciosos se guarda, se reinicia y se limita a 0..2', () => {
    expect(getSilentAttempts()).toBe(0)
    setSilentAttempts(2)
    expect(getSilentAttempts()).toBe(2)

    resetSilentAttempts()
    expect(getSilentAttempts()).toBe(0)

    expect(() => setSilentAttempts(3)).toThrow()
  })

  it('AC-27: cerrar la sesión en memoria reinicia JWT, contador, aviso y banderas', () => {
    setAccessToken(JWT, 900)
    setSilentAttempts(2)
    setNotice('session_invalid')
    markRedirecting()
    markUnauthorizedHandled()

    clearSession()

    expect(getAccessToken()).toBeNull()
    expect(getSilentAttempts()).toBe(0)
    expect(getSessionSnapshot()).toEqual({ authenticated: false, notice: null, redirecting: false })
    expect(isRedirecting()).toBe(false)
    expect(hasHandledUnauthorized()).toBe(false)
  })

  it('un JWT nuevo reabre el tratamiento de 401 y limpia el aviso', () => {
    setNotice('service')
    markUnauthorizedHandled()

    setAccessToken(JWT, 900)

    expect(hasHandledUnauthorized()).toBe(false)
    expect(getSessionSnapshot().notice).toBeNull()
  })

  it('notifica a los suscriptores solo cuando cambia el estado observable, y permite darse de baja', () => {
    const listener = vi.fn()
    const unsubscribe = subscribeSession(listener)

    setAccessToken(JWT, 900)
    expect(listener).toHaveBeenCalledTimes(1)
    const snapshot = getSessionSnapshot()
    expect(getSessionSnapshot()).toBe(snapshot)

    setSilentAttempts(1)
    expect(listener).toHaveBeenCalledTimes(1)

    unsubscribe()
    discardAccessToken()
    expect(listener).toHaveBeenCalledTimes(1)
  })
})
