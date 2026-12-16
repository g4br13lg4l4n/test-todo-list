import { createServer, type IncomingHttpHeaders, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'

export interface RecordedRequest {
  method: string
  url: string
  headers: IncomingHttpHeaders
  rawBody: string
  json: unknown
}

export interface FakeReply {
  status: number
  body?: unknown
  /** Cuerpo textual crudo (para respuestas que no son JSON). */
  raw?: string
  headers?: Record<string, string>
  delayMs?: number
}

export interface FakeGo {
  url: string
  requests: RecordedRequest[]
  reply(responder: (request: RecordedRequest) => FakeReply): void
  close(): Promise<void>
}

/** Servicio Go simulado: un servidor HTTP local efímero. Las pruebas nunca llaman a un Go real. */
export async function startFakeGo(): Promise<FakeGo> {
  const requests: RecordedRequest[] = []
  let responder: (request: RecordedRequest) => FakeReply = () => ({ status: 200, body: { items: [] } })

  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => chunks.push(chunk))
    req.on('end', () => {
      const rawBody = Buffer.concat(chunks).toString('utf8')
      let json: unknown
      try {
        json = rawBody ? JSON.parse(rawBody) : undefined
      } catch {
        json = undefined
      }
      const recorded: RecordedRequest = { method: req.method ?? '', url: req.url ?? '', headers: req.headers, rawBody, json }
      requests.push(recorded)
      const reply = responder(recorded)
      const send = (): void => {
        const payload = reply.raw ?? (reply.body === undefined ? '' : JSON.stringify(reply.body))
        res.writeHead(reply.status, { ...(payload && !reply.raw ? { 'content-type': 'application/json' } : {}), ...reply.headers })
        res.end(payload)
      }
      if (reply.delayMs) setTimeout(send, reply.delayMs).unref()
      else send()
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo

  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    reply: (next) => {
      responder = next
    },
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections()
        server.close(() => resolve())
      }),
  }
}
