const MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'] as const

const pad = (value: number) => String(value).padStart(2, '0')

export interface FormattedDate {
  /** `dd-mmm-yy`, con el mes abreviado en español. */
  date: string
  /** `hh:mm` de 24 horas. */
  time: string
}

/** Fecha de creación en la zona horaria del navegador; `null` si el texto no es una fecha. */
export function formatCreatedAt(iso: string): FormattedDate | null {
  const moment = new Date(iso)
  if (Number.isNaN(moment.getTime())) return null
  return {
    date: `${pad(moment.getDate())}-${MONTHS[moment.getMonth()]}-${pad(moment.getFullYear() % 100)}`,
    time: `${pad(moment.getHours())}:${pad(moment.getMinutes())}`,
  }
}
