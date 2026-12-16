export const TITLE_MAX = 200
export const DESCRIPTION_MAX = 2000

/** Longitud en puntos de código Unicode (la que mide el servidor), no en unidades UTF-16. */
export function codePointLength(text: string): number {
  let length = 0
  for (const _ of text) length += 1 // eslint-disable-line @typescript-eslint/no-unused-vars
  return length
}

export type FieldValidation = { ok: true; value: string } | { ok: false }

/** Título recortado de 1 a 200 caracteres Unicode. */
export function validateTitle(raw: string): FieldValidation {
  const value = raw.trim()
  const length = codePointLength(value)
  return length >= 1 && length <= TITLE_MAX ? { ok: true, value } : { ok: false }
}

/** Descripción recortada de hasta 2000 caracteres; vacía tras recortar significa "sin descripción". */
export function validateDescription(raw: string): FieldValidation {
  const value = raw.trim()
  return codePointLength(value) <= DESCRIPTION_MAX ? { ok: true, value } : { ok: false }
}
