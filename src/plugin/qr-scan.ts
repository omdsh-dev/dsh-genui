/**
 * Scan plumbing for the `qrcode` component's `scan` trigger.
 *
 * The authenticated web client asks `POST /api/genui/qr/mint` for a short
 * random token bound to its session and message; the returned URL is encoded
 * in the QR code. Opening `GET /api/genui/qr/scan/<token>` (typically from a
 * phone) only displays a confirmation page. An explicit POST delivers the
 * message through the session controller.
 *
 * Tokens live only in this plugin instance (no persistence), expire after the
 * configured TTL, and by default are single-use.
 * @module @changfenhuang/dsh-genui/plugin/qr-scan
 */
import type { IncomingMessage, ServerResponse } from 'node:http'
import { randomBytes, randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import { GENUI_LIMITS } from '../client/genui-runtime/limits.ts'
import { DEFAULT_QR_SCAN_TTL_MS, normalizePublicOrigin } from '../shared/qr-config.ts'
import { isAbsoluteBaseUrl, normalizeBaseUrl } from '../shared/base-url.ts'

export { DEFAULT_QR_SCAN_TTL_MS, normalizePublicOrigin }

/** Authenticated endpoint that mints a scan token for the current session. */
export const QR_MINT_ROUTE_PATH = '/api/genui/qr/mint'
/** Anonymous prefix whose suffix is the token embedded in the QR code. */
export const QR_SCAN_ROUTE_PREFIX = '/api/genui/qr/scan'
const TOKEN_BYTES = 16
const MAX_TOKENS = 256
const TOKEN_RE = /^[A-Za-z0-9_-]{16,64}$/u
const JSON_BODY_LIMIT = 16 * 1024
const DELIVERY_TIMEOUT_MS = 15_000

/** One minted scan token bound to a session and its pending message. */
export interface QrScanRecord {
  readonly token: string
  readonly sessionId: string
  readonly agentId?: string
  readonly message: string
  readonly createdAt: number
  readonly expiresAt: number
  /** Default true; false allows repeated scans to deliver again until expiry. */
  readonly once: boolean
  /** Set when a once-only token has been claimed by a scan. */
  usedAt?: number
}

/** Result of claiming one token for a scan. */
export type QrScanClaim =
  | { readonly status: 'ok'; readonly record: QrScanRecord }
  | { readonly status: 'unknown' }
  | { readonly status: 'expired' }
  | { readonly status: 'used' }

/** In-memory scan token table owned by one plugin instance. */
export class QrScanTokenStore {
  private readonly tokens = new Map<string, QrScanRecord>()
  private readonly ttlSource: number | (() => number)

  /**
   * @param ttlMs - positive token lifetime in milliseconds, or a live getter read on each mint.
   * @param now - clock injection for tests; defaults to `Date.now`.
   */
  constructor(ttlMs: number | (() => number) = DEFAULT_QR_SCAN_TTL_MS, private readonly now: () => number = () => Date.now()) {
    if (typeof ttlMs === 'number' && (!Number.isFinite(ttlMs) || ttlMs <= 0)) {
      throw new Error('genui: qrScanTtlMs must be a positive finite number of milliseconds')
    }
    this.ttlSource = ttlMs
  }

  /** Effective token lifetime in milliseconds for the next mint. */
  get ttlMs(): number {
    if (typeof this.ttlSource === 'number') return this.ttlSource
    try {
      const current = this.ttlSource()
      return typeof current === 'number' && Number.isFinite(current) && current > 0 ? current : DEFAULT_QR_SCAN_TTL_MS
    } catch {
      return DEFAULT_QR_SCAN_TTL_MS
    }
  }

  /** Mint one token bound to a session and message, pruning expired entries. */
  mint(input: { readonly sessionId: string; readonly agentId?: string; readonly message: string; readonly once: boolean }): QrScanRecord {
    this.prune()
    if (this.tokens.size >= MAX_TOKENS) this.tokens.delete(this.tokens.keys().next().value!)
    const token = randomBytes(TOKEN_BYTES).toString('base64url')
    const createdAt = this.now()
    const record: QrScanRecord = {
      token,
      sessionId: input.sessionId,
      ...(input.agentId === undefined ? {} : { agentId: input.agentId }),
      message: input.message,
      createdAt,
      expiresAt: createdAt + this.ttlMs,
      once: input.once,
    }
    this.tokens.set(token, record)
    return record
  }

  /** Inspect without reserving a message. Link previews must be read-only. */
  inspect(token: string): QrScanClaim {
    const record = this.tokens.get(token)
    if (record === undefined) return { status: 'unknown' }
    const now = this.now()
    if (record.expiresAt <= now) return { status: 'expired' }
    if (record.once && record.usedAt !== undefined) return { status: 'used' }
    return { status: 'ok', record }
  }

  /** Reserve a single-use token before awaiting admission. */
  claim(token: string): QrScanClaim {
    const result = this.inspect(token)
    if (result.status === 'ok' && result.record.once) result.record.usedAt = this.now()
    return result
  }

  /** Undo the once-only claim after delivery failed, so the scan can be retried. */
  release(token: string): void {
    const record = this.tokens.get(token)
    if (record !== undefined) delete record.usedAt
  }

  /** Drop expired tokens; the map is bounded by the number of live codes. */
  prune(): void {
    const now = this.now()
    for (const [token, record] of this.tokens) {
      if (record.expiresAt <= now) this.tokens.delete(token)
    }
  }

  /** Number of retained tokens (live and expired-but-not-pruned). */
  get size(): number {
    return this.tokens.size
  }
}

/** Structural view of the host session controller used for prompt admission. */
interface SessionPromptFace {
  prompt?(request: {
    readonly requestId: string
    readonly sessionId: string
    readonly mode: 'queue'
    readonly content: readonly { readonly type: 'text'; readonly text: string }[]
  }, signal: AbortSignal): Promise<{ readonly accepted: boolean }>
}

/**
 * Deliver one scanned message into its session as an ordinary user message.
 * Uses the session controller so a cold session is resumed and an idle agent
 * is woken by the queued prompt.
 * @param ctx - plugin context carrying optional host services.
 * @param record - claimed scan token record.
 */
export async function deliverQrScanMessage(ctx: Context, record: QrScanRecord): Promise<void> {
  const controller = ctx.get('sessionController') as SessionPromptFace | undefined
  if (controller?.prompt === undefined) throw new Error('sessionController service is unavailable')
  const receipt = await controller.prompt({
    requestId: randomUUID(),
    sessionId: record.sessionId,
    mode: 'queue',
    content: [{ type: 'text', text: `扫码成功：${record.message}` }],
  }, AbortSignal.timeout(DELIVERY_TIMEOUT_MS))
  if (receipt.accepted !== true) throw new Error('the session did not accept the scanned message')
}

/** Derive the browser-visible origin from the incoming mint request, honoring a reverse proxy. */
export function requestOrigin(req: IncomingMessage): string | undefined {
  const first = (name: string): string | undefined => {
    const value = req.headers[name]
    const raw = Array.isArray(value) ? value[0] : value
    return raw?.split(',')[0]?.trim()
  }
  const host = first('x-forwarded-host') ?? first('host')
  if (host === undefined || host === '' || !/^[A-Za-z0-9.\-:[\]]+$/u.test(host)) return undefined
  const forwardedProto = first('x-forwarded-proto')?.toLowerCase()
  const encrypted = (req.socket as { readonly encrypted?: boolean } | undefined)?.encrypted === true
  const protocol = forwardedProto === 'https' || forwardedProto === 'http' ? forwardedProto : encrypted ? 'https' : 'http'
  return `${protocol}://${host}`
}

/** Dependencies shared by the mint and scan route handlers. */
export interface QrScanRouteDeps {
  readonly store: QrScanTokenStore
  /** Fixed or live-read origin configured as `publicOrigin`; empty/omitted derives it from the mint request. */
  readonly publicOrigin?: string | (() => string | undefined)
  /** Fixed or live-read prefix configured as `baseUrl`; only an absolute http(s) value prefixes the scan link, ahead of `publicOrigin`. */
  readonly baseUrl?: string | (() => string | undefined)
  /** Resolve the live agent id for a session when available (stored on the token). */
  readonly agentIdOf?: (sessionId: string) => string | undefined
  /** Deliver one claimed scan; resolves after the session accepts the message. */
  readonly deliver: (record: QrScanRecord) => Promise<void>
}

function sendJson(res: ServerResponse, status: number, body: unknown, extraHeaders: Record<string, string> = {}): void {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...extraHeaders })
  res.end(JSON.stringify(body))
}

function sendHtml(res: ServerResponse, status: number, html: string, head: boolean): void {
  res.writeHead(status, {
    'content-type': 'text/html; charset=utf-8',
    'cache-control': 'no-store',
    'x-robots-tag': 'noindex',
    'referrer-policy': 'no-referrer',
    'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  })
  res.end(head ? undefined : html)
}

function htmlPage(title: string, message: string, ok: boolean, confirm = false): string {
  const form = confirm ? '<form method="post"><button type="submit" name="confirm" value="send">确认发送</button></form>' : ''
  const color = ok ? '#15803d' : '#b91c1c'
  const dot = ok ? '#dcfce7' : '#fee2e2'
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${title}</title><style>html,body{height:100%;margin:0}body{display:flex;align-items:center;justify-content:center;padding:24px;box-sizing:border-box;background:#f6f7f9;color:#111827;font:16px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif}.card{width:100%;max-width:420px;padding:28px 24px;box-sizing:border-box;border-radius:14px;background:#fff;box-shadow:0 8px 30px rgb(0 0 0 / .08);text-align:center}.dot{display:flex;align-items:center;justify-content:center;width:44px;height:44px;margin:0 auto 14px;border-radius:50%;background:${dot};color:${color};font-size:24px;font-weight:700}h1{margin:0 0 8px;font-size:19px}p{margin:0;color:#4b5563}button{margin-top:18px;background:#15803d;color:white;border:0;border-radius:8px;padding:12px 24px;font:inherit}</style></head><body><main class="card"><div class="dot">${ok ? '✓' : '!'}</div><h1>${title}</h1><p>${message}</p>${form}</main></body></html>`
}

/** Read one bounded JSON request body. */
async function readJsonBody(req: IncomingMessage): Promise<{ ok: true; value: unknown } | { ok: false; status: 400 | 413 }> {
  const chunks: Buffer[] = []
  let size = 0
  try {
    for await (const chunk of req) {
      const buffer = typeof chunk === 'string' ? Buffer.from(chunk) : chunk as Buffer
      size += buffer.length
      if (size > JSON_BODY_LIMIT) return { ok: false, status: 413 }
      chunks.push(buffer)
    }
    return { ok: true, value: JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown }
  } catch {
    return { ok: false, status: 400 }
  }
}

/**
 * Build the authenticated mint handler (`POST /api/genui/qr/mint`).
 * Request body: `{ sessionId, message, once? }`; response: `{ url, expiresAt }`.
 * @param deps - token store, origin configuration, and agent lookup.
 * @returns Node HTTP handler.
 */
export function createQrMintHandler(deps: QrScanRouteDeps): (req: IncomingMessage, res: ServerResponse) => Promise<void> {
  return async (req, res) => {
    if (req.method !== 'POST') {
      sendJson(res, 405, { error: 'method-not-allowed', message: 'use POST' }, { allow: 'POST' })
      return
    }
    if (req.headers['content-type']?.toString().split(';')[0]?.trim().toLowerCase() !== 'application/json') {
      sendJson(res, 415, { error: 'expected-json' })
      return
    }
    const body = await readJsonBody(req)
    if (!body.ok) {
      sendJson(res, body.status, {
        error: body.status === 413 ? 'body-too-large' : 'invalid-json',
        message: body.status === 413 ? 'request body is too large' : 'request body must be JSON',
      })
      return
    }
    const record = typeof body.value === 'object' && body.value !== null ? body.value as Record<string, unknown> : undefined
    const sessionId = record?.sessionId
    const message = record?.message
    const once = record?.once
    if (typeof sessionId !== 'string' || sessionId.trim() === '' || sessionId.length > 200) {
      sendJson(res, 400, { error: 'invalid-session', message: 'sessionId must be a non-empty string' })
      return
    }
    if (typeof message !== 'string' || message.trim() === '') {
      sendJson(res, 400, { error: 'invalid-message', message: 'message must be a non-empty string' })
      return
    }
    if (message.length > GENUI_LIMITS.maxString) {
      sendJson(res, 400, { error: 'message-too-long', message: `message exceeds ${String(GENUI_LIMITS.maxString)} characters` })
      return
    }
    if (once !== undefined && typeof once !== 'boolean') {
      sendJson(res, 400, { error: 'invalid-once', message: 'once must be a boolean when present' })
      return
    }
    let configuredBase: string | undefined
    try {
      const rawBase = typeof deps.baseUrl === 'function' ? deps.baseUrl() : deps.baseUrl
      const trimmed = typeof rawBase === 'string' ? rawBase.trim() : ''
      const normalized = trimmed === '' ? '' : normalizeBaseUrl(trimmed)
      // The Host cannot resolve a relative base, so it keeps the origin-derived link.
      configuredBase = isAbsoluteBaseUrl(normalized) ? normalized : undefined
    } catch (error) {
      sendJson(res, 400, {
        error: 'invalid-base-url',
        message: error instanceof Error ? error.message : 'baseUrl must be an absolute http(s) URL or a path prefix',
      })
      return
    }
    if (configuredBase === undefined) {
      let configuredOrigin: string | undefined
      try {
        const rawOrigin = typeof deps.publicOrigin === 'function' ? deps.publicOrigin() : deps.publicOrigin
        const trimmed = typeof rawOrigin === 'string' ? rawOrigin.trim() : ''
        configuredOrigin = trimmed === '' ? undefined : normalizePublicOrigin(trimmed)
      } catch (error) {
        sendJson(res, 400, {
          error: 'invalid-public-origin',
          message: error instanceof Error ? error.message : 'publicOrigin must be an absolute http(s) origin',
        })
        return
      }
      configuredBase = configuredOrigin ?? requestOrigin(req)
      if (configuredBase === undefined) {
        sendJson(res, 400, { error: 'origin-unavailable', message: 'cannot determine the public origin; configure publicOrigin' })
        return
      }
    }
    const agentId = deps.agentIdOf?.(sessionId)
    const minted = deps.store.mint({ sessionId, ...(agentId === undefined ? {} : { agentId }), message, once: once !== false })
    sendJson(res, 200, {
      url: `${configuredBase}${QR_SCAN_ROUTE_PREFIX}/${minted.token}`,
      expiresAt: minted.expiresAt,
    })
  }
}

async function confirmed(req: IncomingMessage): Promise<boolean> {
  try {
    let body = ''
    for await (const chunk of req) {
      body += chunk.toString()
      if (body.length > 12) return false
    }
    return body === 'confirm=send'
  } catch {
    return false
  }
}

/**
 * Build the anonymous token-gated scan handler (`GET /api/genui/qr/scan/<token>`).
 * Claims the token, delivers the bound message into its session, and answers
 * with a small mobile-friendly HTML page.
 * @param deps - token store and delivery implementation.
 * @returns Node HTTP handler.
 */
export function createQrScanHandler(deps: QrScanRouteDeps): (req: IncomingMessage, res: ServerResponse) => Promise<void> {
  const page = (res: ServerResponse, status: number, title: string, message: string, ok: boolean, head: boolean): void => {
    sendHtml(res, status, htmlPage(title, message, ok), head)
  }
  return async (req, res) => {
    const head = req.method === 'HEAD'
    if (req.method !== 'POST' && req.method !== 'GET' && !head) {
      sendJson(res, 405, { error: 'method-not-allowed', message: 'use GET or POST' }, { allow: 'GET, HEAD, POST' })
      return
    }
    let pathname: string
    try {
      pathname = new URL(req.url ?? '/', 'http://x').pathname
    } catch {
      page(res, 404, '二维码无效', '此链接无效，请确认二维码是否完整。', false, head)
      return
    }
    const suffix = pathname.startsWith(`${QR_SCAN_ROUTE_PREFIX}/`) ? pathname.slice(QR_SCAN_ROUTE_PREFIX.length + 1) : ''
    let token: string
    try {
      token = decodeURIComponent(suffix)
    } catch {
      token = ''
    }
    if (!TOKEN_RE.test(token)) {
      page(res, 404, '二维码无效', '此链接无效，请确认二维码是否完整。', false, head)
      return
    }
    const submit = req.method === 'POST'
    if (submit) {
      const site = req.headers['sec-fetch-site']
      if ((site && site !== 'same-origin') || !await confirmed(req)) {
        page(res, 403, '请确认发送', '请重新打开扫码链接并确认。', false, false)
        return
      }
    }
    const claim = submit ? deps.store.claim(token) : deps.store.inspect(token)
    if (claim.status === 'unknown') {
      page(res, 404, '二维码无效', '此链接无效，请确认二维码是否完整。', false, head)
      return
    }
    if (claim.status === 'expired') {
      page(res, 410, '二维码已过期', '此二维码已过期，请在会话中重新生成。', false, head)
      return
    }
    if (claim.status === 'used') {
      page(res, 410, '二维码已使用', '此二维码已经使用过，请在会话中重新生成。', false, head)
      return
    }
    if (!submit) {
      sendHtml(res, 200, htmlPage('确认发送消息？', '确认后会向生成此码的会话发送预设消息，并可能唤醒智能体。', true, true), head)
      return
    }
    try {
      await deps.deliver(claim.record)
    } catch {
      deps.store.release(token)
      page(res, 500, '发送失败', '消息未能发送到会话，请稍后重试。', false, head)
      return
    }
    page(res, 200, '已完成', '已完成，可关闭此页。', true, head)
  }
}
