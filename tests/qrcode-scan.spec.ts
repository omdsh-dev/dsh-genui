import { Readable } from 'node:stream'
import { describe, expect, it, vi } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import {
  QrScanTokenStore,
  createQrMintHandler,
  createQrScanHandler,
  deliverQrScanMessage,
  normalizePublicOrigin,
  requestOrigin,
  type QrScanRecord,
  type QrScanRouteDeps,
} from '../src/plugin/qr-scan.ts'

interface Reply {
  status: number
  headers: Record<string, string>
  body: string
}

type Handler = (req: never, res: never) => Promise<void> | void

/** Run one route handler against a readable request and a minimal response recorder. */
async function call(
  handler: Handler,
  options: { method?: string; url?: string; headers?: Record<string, string>; body?: unknown } = {},
): Promise<Reply> {
  const payload = options.body === undefined
    ? []
    : [Buffer.from(typeof options.body === 'string' ? options.body : JSON.stringify(options.body))]
  const req = Readable.from(payload) as unknown as {
    method: string
    url: string
    headers: Record<string, string>
    socket: { encrypted?: boolean }
  }
  req.method = options.method ?? 'GET'
  req.url = options.url ?? '/'
  req.headers = { host: 'dsh.example.com:3080', 'content-type': 'application/json', ...options.headers }
  req.socket = {}
  const reply: Reply = { status: 0, headers: {}, body: '' }
  const res = {
    writeHead(status: number, headers?: Record<string, string>) {
      reply.status = status
      reply.headers = headers ?? {}
      return res
    },
    end(body?: unknown) {
      reply.body = body === undefined ? '' : String(body)
    },
  }
  await handler(req as never, res as never)
  return reply
}

/** Build the pair of handlers with a controllable delivery stub and clock. */
function setup(options: { publicOrigin?: string; baseUrl?: string; ttlMs?: number; now?: () => number; deliver?: (record: QrScanRecord) => Promise<void>; agentIdOf?: (sessionId: string) => string | undefined } = {}) {
  const store = new QrScanTokenStore(options.ttlMs ?? 60_000, options.now ?? (() => 1_000))
  const deliver = vi.fn(options.deliver ?? (async () => {}))
  const deps: QrScanRouteDeps = {
    store,
    ...(options.publicOrigin === undefined ? {} : { publicOrigin: options.publicOrigin }),
    ...(options.baseUrl === undefined ? {} : { baseUrl: options.baseUrl }),
    ...(options.agentIdOf === undefined ? {} : { agentIdOf: options.agentIdOf }),
    deliver,
  }
  return {
    store,
    deliver,
    mint: createQrMintHandler(deps),
    scan: createQrScanHandler(deps),
  }
}

/** Mint one token through the public handler and return its URL and token. */
async function mintToken(mint: Handler, body: Record<string, unknown>, headers: Record<string, string> = {}): Promise<{ url: string; token: string }> {
  const reply = await call(mint, { method: 'POST', url: '/api/genui/qr/mint', headers, body })
  expect(reply.status).toBe(200)
  const { url } = JSON.parse(reply.body) as { url: string }
  const token = url.slice(url.lastIndexOf('/') + 1)
  return { url, token }
}

describe('qr scan token lifecycle', () => {
  it('mints a token bound to session, message, once flag and agent id', async () => {
    const { store, mint } = setup({ publicOrigin: 'https://dsh.example.com', agentIdOf: sessionId => `agent-${sessionId}` })
    const { url, token } = await mintToken(mint, { sessionId: 'session-1', message: '帮我总结', once: false })
    expect(url).toBe(`https://dsh.example.com/api/genui/qr/scan/${token}`)
    expect(store.size).toBe(1)
    const record = store.claim(token)
    expect(record).toEqual({
      status: 'ok',
      record: expect.objectContaining({
        token,
        sessionId: 'session-1',
        agentId: 'agent-session-1',
        message: '帮我总结',
        once: false,
        createdAt: 1_000,
        expiresAt: 61_000,
      }),
    })
  })

  it('derives the origin from the mint request and honors a reverse proxy', async () => {
    const { mint } = setup()
    const { url } = await mintToken(mint, { sessionId: 'session-1', message: 'hi' }, {
      host: 'localhost:3080',
      'x-forwarded-host': 'public.example.com',
      'x-forwarded-proto': 'https',
    })
    expect(url.startsWith('https://public.example.com/api/genui/qr/scan/')).toBe(true)
  })

  it('prefixes the scan link with an absolute baseUrl, ignores a relative one, and rejects an invalid one', async () => {
    const absolute = await mintToken(setup({ baseUrl: 'https://gw.example.com/ws-1/' }).mint, { sessionId: 's', message: 'm' })
    expect(absolute.url).toBe(`https://gw.example.com/ws-1/api/genui/qr/scan/${absolute.token}`)

    // An absolute baseUrl wins over publicOrigin for the scan link.
    const both = await mintToken(setup({ publicOrigin: 'https://dsh.example.com', baseUrl: 'https://gw.example.com/ws-1' }).mint, { sessionId: 's', message: 'm' })
    expect(both.url).toBe(`https://gw.example.com/ws-1/api/genui/qr/scan/${both.token}`)

    const missingHost = await mintToken(setup({ baseUrl: 'https://gw.example.com/ws-1' }).mint, { sessionId: 's', message: 'm' }, { host: '' })
    expect(missingHost.url).toBe(`https://gw.example.com/ws-1/api/genui/qr/scan/${missingHost.token}`)
    const invalidOrigin = await mintToken(setup({ publicOrigin: 'https://dsh.example.com/old', baseUrl: 'https://gw.example.com/ws-1' }).mint, { sessionId: 's', message: 'm' })
    expect(invalidOrigin.url).toBe(`https://gw.example.com/ws-1/api/genui/qr/scan/${invalidOrigin.token}`)

    // The Host cannot resolve a relative base, so the link stays origin-derived.
    const relative = await mintToken(setup({ baseUrl: 'ws-1' }).mint, { sessionId: 's', message: 'm' })
    expect(relative.url).toBe(`http://dsh.example.com:3080/api/genui/qr/scan/${relative.token}`)

    for (const baseUrl of ['javascript:alert(1)', '/ws-1']) {
      const invalid = await call(setup({ baseUrl }).mint, {
        method: 'POST', url: '/api/genui/qr/mint', body: { sessionId: 's', message: 'm' },
      })
      expect(invalid.status).toBe(400)
      expect(JSON.parse(invalid.body)).toMatchObject({ error: 'invalid-base-url' })
    }
  })

  it('rejects invalid mint requests', async () => {
    const { mint, store } = setup()
    expect((await call(mint, { method: 'GET', url: '/api/genui/qr/mint' })).status).toBe(405)
    expect((await call(mint, { method: 'POST', body: { sessionId: 's', message: '' } })).status).toBe(400)
    expect((await call(mint, { method: 'POST', body: { sessionId: '', message: 'hi' } })).status).toBe(400)
    expect((await call(mint, { method: 'POST', body: { sessionId: 's', message: 'x'.repeat(2001) } })).status).toBe(400)
    expect((await call(mint, { method: 'POST', body: { sessionId: 's', message: 'hi', once: 'yes' } })).status).toBe(400)
    expect((await call(mint, { method: 'POST', body: '{bad json' })).status).toBe(400)
    expect((await call(mint, { method: 'POST', body: { sessionId: 's', message: 'hi' }, headers: { host: '' } })).status).toBe(400)
    expect(store.size).toBe(0)
  })

  it('does not consume the code on HEAD, a link preview or an unconfirmed POST', async () => {
    const { mint, scan, deliver } = setup()
    const { url } = await mintToken(mint, { sessionId: 's', message: 'PRIVATE' })
    const preview = await call(scan, { url })
    expect(preview.body).toContain('<form method="post">')
    expect(preview.body).not.toContain('PRIVATE')
    expect(preview.headers['referrer-policy']).toBe('no-referrer')
    expect(await call(scan, { url, method: 'HEAD' })).toMatchObject({ status: 200, body: '' })
    expect((await call(scan, { url, method: 'POST' })).status).toBe(403)
    expect((await call(scan, { url, method: 'POST', headers: { 'sec-fetch-site': 'cross-site' }, body: 'confirm=send' })).status).toBe(403)
    expect(deliver).not.toHaveBeenCalled()
    const submit = () => call(scan, { url, method: 'POST', body: 'confirm=send' })
    const results = await Promise.all([submit(), submit()])
    expect(results.map(r => r.status).sort()).toEqual([200, 410])
    expect(deliver).toHaveBeenCalledTimes(1)
  })

  it('delivers one message on the first scan and refuses a second scan of a once token', async () => {
    const { mint, scan, deliver } = setup({ publicOrigin: 'https://dsh.example.com' })
    const { token } = await mintToken(mint, { sessionId: 'session-1', message: '继续' })
    const first = await call(scan, { url: `/api/genui/qr/scan/${token}`, method: 'POST', body: 'confirm=send' })
    expect(first.status).toBe(200)
    expect(first.headers['content-type']).toContain('text/html')
    expect(first.body).toContain('已完成，可关闭此页')
    expect(deliver).toHaveBeenCalledTimes(1)
    expect(deliver.mock.calls[0]?.[0]).toMatchObject({ sessionId: 'session-1', message: '继续', once: true })
    const second = await call(scan, { url: `/api/genui/qr/scan/${token}`, method: 'POST', body: 'confirm=send' })
    expect(second.status).toBe(410)
    expect(second.body).toContain('已经使用过')
    expect(deliver).toHaveBeenCalledTimes(1)
  })

  it('allows repeated scans when once is false', async () => {
    const { mint, scan, deliver } = setup({ publicOrigin: 'https://dsh.example.com' })
    const { token } = await mintToken(mint, { sessionId: 'session-1', message: '继续', once: false })
    expect((await call(scan, { url: `/api/genui/qr/scan/${token}`, method: 'POST', body: 'confirm=send' })).status).toBe(200)
    expect((await call(scan, { url: `/api/genui/qr/scan/${token}`, method: 'POST', body: 'confirm=send' })).status).toBe(200)
    expect(deliver).toHaveBeenCalledTimes(2)
  })

  it('answers expired and unknown tokens without delivering', async () => {
    let now = 1_000
    const { mint, scan, deliver } = setup({ publicOrigin: 'https://dsh.example.com', ttlMs: 5_000, now: () => now })
    const { token } = await mintToken(mint, { sessionId: 'session-1', message: 'hi' })
    now = 6_001
    const expired = await call(scan, { url: `/api/genui/qr/scan/${token}`, method: 'POST', body: 'confirm=send' })
    expect(expired.status).toBe(410)
    expect(expired.body).toContain('已过期')
    expect(deliver).not.toHaveBeenCalled()

    const unknown = await call(scan, { url: '/api/genui/qr/scan/AAAAAAAAAAAAAAAAAAAAAA' })
    expect(unknown.status).toBe(404)
    expect(unknown.body).toContain('二维码无效')
    const malformed = await call(scan, { url: '/api/genui/qr/scan/short' })
    expect(malformed.status).toBe(404)
    expect((await call(scan, { method: 'PUT', url: '/api/genui/qr/scan/x' })).status).toBe(405)
  })

  it('releases a once token when delivery fails so the scan can be retried', async () => {
    const deliver = vi.fn<(...args: [QrScanRecord]) => Promise<void>>()
      .mockRejectedValueOnce(new Error('session busy'))
      .mockResolvedValueOnce(undefined)
    const { mint, scan } = setup({ publicOrigin: 'https://dsh.example.com', deliver })
    const { token } = await mintToken(mint, { sessionId: 'session-1', message: 'hi' })
    const failed = await call(scan, { url: `/api/genui/qr/scan/${token}`, method: 'POST', body: 'confirm=send' })
    expect(failed.status).toBe(500)
    expect(failed.body).toContain('发送失败')
    const retried = await call(scan, { url: `/api/genui/qr/scan/${token}`, method: 'POST', body: 'confirm=send' })
    expect(retried.status).toBe(200)
    expect(deliver).toHaveBeenCalledTimes(2)
  })
})

describe('qr scan delivery', () => {
  it('queues a user prompt into the bound session through the session controller', async () => {
    const prompt = vi.fn(async () => ({ accepted: true as const }))
    const ctx = { get: (name: string) => (name === 'sessionController' ? { prompt } : undefined) } as unknown as Context
    const record: QrScanRecord = {
      token: 't', sessionId: 'session-9', message: '看看进度', createdAt: 1, expiresAt: 2, once: true,
    }
    await deliverQrScanMessage(ctx, record)
    expect(prompt).toHaveBeenCalledTimes(1)
    const [request, signal] = prompt.mock.calls[0] as unknown as [
      { requestId: string; sessionId: string; mode: string; content: Array<{ type: string; text: string }> },
      AbortSignal,
    ]
    expect(request).toMatchObject({
      sessionId: 'session-9',
      mode: 'queue',
      content: [{ type: 'text', text: '扫码成功：看看进度' }],
    })
    expect(request.requestId).toMatch(/^[0-9a-f-]{36}$/u)
    expect(signal).toBeInstanceOf(AbortSignal)
  })

  it('fails loudly when the host has no session controller', async () => {
    const ctx = { get: () => undefined } as unknown as Context
    await expect(deliverQrScanMessage(ctx, {
      token: 't', sessionId: 's', message: 'm', createdAt: 1, expiresAt: 2, once: true,
    })).rejects.toThrow('sessionController')
  })
})

describe('qr origin helpers', () => {
  it('normalizes origins and rejects paths or credentials', () => {
    expect(normalizePublicOrigin('https://dsh.example.com/')).toBe('https://dsh.example.com')
    expect(() => normalizePublicOrigin('https://user:pass@dsh.example.com')).toThrow('publicOrigin')
    expect(() => normalizePublicOrigin('https://dsh.example.com/path')).toThrow('publicOrigin')
    expect(() => normalizePublicOrigin('ftp://dsh.example.com')).toThrow('publicOrigin')
    expect(() => normalizePublicOrigin('not a url')).toThrow('publicOrigin')
  })

  it('reads origin headers and rejects host values that could break the URL', () => {
    const plain = { headers: { host: 'localhost:3080' }, socket: {} } as never
    expect(requestOrigin(plain)).toBe('http://localhost:3080')
    const tls = { headers: { host: 'dsh.example.com', 'x-forwarded-proto': 'https' }, socket: {} } as never
    expect(requestOrigin(tls)).toBe('https://dsh.example.com')
    const bad = { headers: { host: 'evil.com/path' }, socket: {} } as never
    expect(requestOrigin(bad)).toBeUndefined()
  })
})

describe('qr volatile config hot-reload', () => {
  it('picks up updated publicOrigin and qrScanTtlMs per request without mutating existing tokens', async () => {
    let now = 10_000
    let ttlMs = 30_000
    let origin: string | undefined = 'https://first.example.com'
    const store = new QrScanTokenStore(() => ttlMs, () => now)
    const mint = createQrMintHandler({
      store,
      publicOrigin: () => origin,
      deliver: async () => {},
    })

    const first = await mintToken(mint, { sessionId: 's1', message: 'm1' })
    expect(first.url).toBe(`https://first.example.com/api/genui/qr/scan/${first.token}`)
    expect(store.inspect(first.token)).toMatchObject({ status: 'ok', record: { expiresAt: 40_000 } })

    // Live-update both publicOrigin and qrScanTtlMs.
    origin = 'https://second.example.com/'
    ttlMs = 120_000
    const second = await mintToken(mint, { sessionId: 's1', message: 'm2' })
    expect(second.url).toBe(`https://second.example.com/api/genui/qr/scan/${second.token}`)
    expect(store.inspect(second.token)).toMatchObject({ status: 'ok', record: { expiresAt: 130_000 } })
    // Existing token keeps its original expiresAt.
    expect(store.inspect(first.token)).toMatchObject({ status: 'ok', record: { expiresAt: 40_000 } })

    // Clearing publicOrigin falls back to request origin.
    origin = ''
    const fallback = await mintToken(mint, { sessionId: 's1', message: 'm3' }, { host: 'fallback.example.com:8080' })
    expect(fallback.url).toBe(`http://fallback.example.com:8080/api/genui/qr/scan/${fallback.token}`)

    // Invalid publicOrigin returns HTTP 400 JSON instead of crashing.
    origin = 'https://bad.example.com/with-path'
    const invalid = await call(mint, { method: 'POST', url: '/api/genui/qr/mint', body: { sessionId: 's1', message: 'm4' } })
    expect(invalid.status).toBe(400)
    expect(JSON.parse(invalid.body)).toMatchObject({ error: 'invalid-public-origin' })
  })
})
