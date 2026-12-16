import { Spinner } from '@libs'

/** Pantalla completa con `Spinner` y texto, sin contenido de la app (restaurando / canjeando). */
export function FullScreenStatus({ text }: { text: string }) {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-3 text-gray-700">
      <Spinner label={text} className="size-6" />
      <p>{text}</p>
    </main>
  )
}
