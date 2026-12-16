import { afterEach, describe, expect, it } from 'vitest'
import { formatCreatedAt } from './format-date'

const originalTz = process.env.TZ

describe('formatCreatedAt (tasks-list.md AC-06)', () => {
  afterEach(() => {
    if (originalTz === undefined) delete process.env.TZ
    else process.env.TZ = originalTz
  })

  it('AC-06: en UTC, 2026-12-16T09:00:00Z se ve 16-dic-26 y 09:00', () => {
    process.env.TZ = 'UTC'

    expect(formatCreatedAt('2026-12-16T09:00:00Z')).toEqual({ date: '16-dic-26', time: '09:00' })
  })

  it('AC-06: usa la zona horaria del navegador', () => {
    process.env.TZ = 'America/Bogota' // UTC-5, sin horario de verano

    expect(formatCreatedAt('2026-12-16T02:30:00Z')).toEqual({ date: '15-dic-26', time: '21:30' })
  })

  it('AC-06: meses abreviados en español (sep, no sept) y día con cero a la izquierda', () => {
    process.env.TZ = 'UTC'
    const months = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic']

    months.forEach((month, index) => {
      const iso = `2027-${String(index + 1).padStart(2, '0')}-05T07:05:00Z`
      expect(formatCreatedAt(iso)).toEqual({ date: `05-${month}-27`, time: '07:05' })
    })
  })

  it('una fecha inválida no produce "Invalid Date" ni lanza', () => {
    expect(formatCreatedAt('no es una fecha')).toBeNull()
  })
})
