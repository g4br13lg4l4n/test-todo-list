// @vitest-environment node
import { HttpResponse, http } from 'msw'
import { describe, expect, it } from 'vitest'
import { CONTRACT_BASE_URL, contractHandlers, contractResponse } from '../test/msw/contract-handlers'
import { server } from '../test/msw/server'
import { createApiClient } from './client'

describe('cliente de la API (tipado con el schema generado)', () => {
  it('GET /me devuelve el cuerpo tipado del contrato', async () => {
    server.use(...contractHandlers())
    const client = createApiClient({ baseUrl: CONTRACT_BASE_URL, getAccessToken: () => 'a.b.c' })

    const { data, error } = await client.GET('/me')

    expect(error).toBeUndefined()
    expect(data).toEqual({ name: 'Ada Lovelace', email: 'ada@example.com' })
  })

  it('envía Authorization: Bearer con el JWT que le da getAccessToken, y sin credentials: include', async () => {
    let seen: Request | undefined
    server.use(
      http.get(`${CONTRACT_BASE_URL}/me`, ({ request }) => {
        seen = request
        return HttpResponse.json({ name: 'Ada', email: 'ada@example.com' })
      }),
    )
    const client = createApiClient({ baseUrl: CONTRACT_BASE_URL, getAccessToken: () => 'aaa.bbb.ccc' })

    await client.GET('/me')

    expect(seen?.headers.get('authorization')).toBe('Bearer aaa.bbb.ccc')
    expect(seen?.credentials).not.toBe('include')
  })

  it('sin JWT en memoria no envía Authorization', async () => {
    let seen: Request | undefined
    server.use(
      http.get(`${CONTRACT_BASE_URL}/me`, ({ request }) => {
        seen = request
        return HttpResponse.json({ name: 'Ada', email: 'ada@example.com' })
      }),
    )
    const client = createApiClient({ baseUrl: CONTRACT_BASE_URL, getAccessToken: () => null })

    await client.GET('/me')

    expect(seen?.headers.has('authorization')).toBe(false)
  })

  it('un 401 del contrato llega como error con el código estable', async () => {
    server.use(contractResponse('getMe', { status: 401 }))
    const client = createApiClient({ baseUrl: CONTRACT_BASE_URL, getAccessToken: () => 'a.b.c' })

    const { data, error, response } = await client.GET('/me')

    expect(data).toBeUndefined()
    expect(response.status).toBe(401)
    expect(error?.code).toBe('unauthorized')
  })
})
