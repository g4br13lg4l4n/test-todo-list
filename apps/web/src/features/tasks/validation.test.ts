import { describe, expect, it } from 'vitest'
import { DESCRIPTION_MAX, TITLE_MAX, codePointLength, validateDescription, validateTitle } from './validation'

describe('validación de tareas (task-create.md AC-03..AC-06)', () => {
  it('cuenta puntos de código, no unidades UTF-16', () => {
    expect(codePointLength('abc')).toBe(3)
    expect(codePointLength('😀')).toBe(1)
    expect('😀'.length).toBe(2)
  })

  it('AC-06: 200 emojis de un solo punto de código son un título válido; 201, no', () => {
    expect(validateTitle('😀'.repeat(200))).toEqual({ ok: true, value: '😀'.repeat(200) })
    expect(validateTitle('😀'.repeat(201)).ok).toBe(false)
    expect(TITLE_MAX).toBe(200)
  })

  it('AC-03: un título vacío o de solo espacios no es válido', () => {
    expect(validateTitle('').ok).toBe(false)
    expect(validateTitle('   \n\t ').ok).toBe(false)
  })

  it('AC-06: el título válido se devuelve recortado', () => {
    expect(validateTitle('  Comprar leche  ')).toEqual({ ok: true, value: 'Comprar leche' })
  })

  it('AC-04: la longitud del título se mide tras recortar', () => {
    expect(validateTitle(` ${'a'.repeat(200)} `).ok).toBe(true)
    expect(validateTitle('a'.repeat(201)).ok).toBe(false)
  })

  it('AC-05: la descripción admite hasta 2000 caracteres Unicode', () => {
    expect(validateDescription('a'.repeat(2000)).ok).toBe(true)
    expect(validateDescription('a'.repeat(2001)).ok).toBe(false)
    expect(validateDescription('😀'.repeat(2000)).ok).toBe(true)
    expect(DESCRIPTION_MAX).toBe(2000)
  })

  it('S-1: la descripción se recorta y una descripción vacía tras recortar no tiene valor', () => {
    expect(validateDescription('  Entera, 2 litros \n')).toEqual({ ok: true, value: 'Entera, 2 litros' })
    expect(validateDescription('   ')).toEqual({ ok: true, value: '' })
    expect(validateDescription('')).toEqual({ ok: true, value: '' })
  })
})
