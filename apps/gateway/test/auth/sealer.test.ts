import { describe, expect, it } from 'vitest'
import { loadConfig } from '../../src/config.js'
import { createKeyStore } from '../../src/modules/auth/keys.js'
import { createSealer, SealError } from '../../src/modules/auth/sealer.js'
import { testEnv } from '../helpers/env.js'

const T0 = new Date('2026-12-16T12:00:00Z')

async function setup() {
  const keys = createKeyStore(loadConfig(await testEnv()))
  let now = T0
  const sealer = createSealer({ keys, clock: () => now })
  return { keys, sealer, advance: (seconds: number) => (now = new Date(now.getTime() + seconds * 1000)) }
}

describe('Sealer (código de canje y state firmados, sin estado en servidor)', () => {
  it('abre lo que selló dentro de su vigencia', async () => {
    const { sealer } = await setup()
    const sealed = await sealer.seal({ cc: 'abc', sub: '1' }, 'code', 60)
    expect(await sealer.open(sealed, 'code')).toMatchObject({ cc: 'abc', sub: '1' })
  })

  it('es opaco y apto para un fragmento de URL y para el esquema del contrato', async () => {
    const { sealer } = await setup()
    const sealed = await sealer.seal({ email: 'ada@example.com', name: 'Ada Lovelace', cc: 'x' }, 'code', 60)

    expect(sealed).toMatch(/^[A-Za-z0-9._-]+$/)
    expect(sealed.length).toBeLessThanOrEqual(2048)
    expect(sealed).not.toContain('ada')
    const decoded = Buffer.from(sealed.split('.').join(''), 'base64url').toString('utf8')
    expect(decoded).not.toContain('ada@example.com')
  })

  it('caduca a los 60 s', async () => {
    const { sealer, advance } = await setup()
    const sealed = await sealer.seal({ cc: 'abc' }, 'code', 60)

    advance(59)
    await expect(sealer.open(sealed, 'code')).resolves.toBeDefined()
    advance(2)
    await expect(sealer.open(sealed, 'code')).rejects.toBeInstanceOf(SealError)
  })

  it('puede abrirse más de una vez dentro de su vigencia (código reutilizable)', async () => {
    const { sealer } = await setup()
    const sealed = await sealer.seal({ cc: 'abc' }, 'code', 60)
    await expect(sealer.open(sealed, 'code')).resolves.toBeDefined()
    await expect(sealer.open(sealed, 'code')).resolves.toBeDefined()
  })

  it('no se puede usar para otro propósito (state como code y viceversa)', async () => {
    const { sealer } = await setup()
    const state = await sealer.seal({ cc: 'abc' }, 'state', 600)
    await expect(sealer.open(state, 'code')).rejects.toBeInstanceOf(SealError)
  })

  it('rechaza un valor manipulado, truncado o ajeno', async () => {
    const { sealer } = await setup()
    const sealed = await sealer.seal({ cc: 'abc' }, 'code', 60)
    const tampered = `${sealed.slice(0, -4)}AAAA`
    const foreign = await (await setup()).sealer.seal({ cc: 'abc' }, 'code', 60)

    for (const bad of [tampered, sealed.slice(0, 40), foreign, '', 'a.b.c', 'a.b.c.d.e']) {
      await expect(sealer.open(bad, 'code')).rejects.toBeInstanceOf(SealError)
    }
  })
})
