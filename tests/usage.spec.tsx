// @vitest-environment jsdom
import { mkdtempSync, existsSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { StrictMode } from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createUsage } from '../src/plugin/usage.ts'
import { createRenderUiTool, createValidateDshUiTool } from '../src/plugin/tool.ts'
import { resolveConfig } from '../src/plugin/config.ts'
import { installUsage, flushUsage, track, trackSend } from '../src/client/usage.ts'
import { GenuiActionContext } from '../src/client/action-context.ts'
import { renderResolvedFenceNode } from '../src/client/fence-render.tsx'
import { UsageSummary } from '../src/client/UsageSummary.tsx'
import { USAGE_PATH } from '../src/shared/usage.ts'

let store: ReturnType<typeof createUsage>
let dir: string
let file: string
let enabled = false
let now = Date.UTC(2026, 0, 1)
let dispose: (() => void) | undefined

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'genui-usage-'))
  file = join(dir, 'usage.sqlite')
  enabled = true
  now = Date.UTC(2026, 0, 1)
  store = createUsage(() => enabled, file, () => now)
})
afterEach(() => {
  cleanup()
  dispose?.()
  dispose = undefined
  vi.unstubAllGlobals()
  store.close()
  rmSync(dir, { recursive: true, force: true })
})

async function request(url = USAGE_PATH, init: RequestInit = {}, kind = 'owner') {
  const req = Object.assign(Readable.from(init.body ? [Buffer.from(String(init.body))] : []), {
    method: init.method ?? 'GET', url, headers: init.headers ?? {},
  })
  let status = 0
  let headers: Record<string, string> = {}
  let body = ''
  const res = {
    writeHead(code: number, values: Record<string, string>) { status = code; headers = values },
    end(value: string) { body = value },
  }
  await store.handler(req as never, res as never, { principal: { kind } })
  return { status, headers, body, ok: status === 200, json: async () => JSON.parse(body) }
}

const post = (counts: unknown, extra = {}) => ({
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ counts, id: 'a'.repeat(32), ...extra }),
})
const rows = async () => (await (await request()).json()).rows
const raw = JSON.stringify({ title: 'PRIVATE', items: [{ type: 'card', items: [
  { type: 'text', content: 'PRIVATE' }, { type: 'text', content: 'PRIVATE-2' },
  { type: 'button', label: 'Send', action: 'PRIVATE_ACTION' },
] }] })

describe('owner usage store', () => {
  it('defaults off, refuses non-owners and never writes on a disabled event', async () => {
    enabled = resolveConfig().usageStats
    expect(enabled).toBe(false)
    store.count('assistant.message')
    expect((await request(USAGE_PATH + '?status')).body).toBe('{"enabled":false}')
    expect((await request(USAGE_PATH, post({ 'client.start': 1 }))).status).toBe(403)
    for (const method of ['GET', 'POST', 'DELETE']) expect((await request(USAGE_PATH, { method }, 'guest')).status).toBe(403)
    expect(await rows()).toEqual([])
    store.close()
    expect(existsSync(file)).toBe(false)
  })

  it('rejects free text, malformed, oversized and host-only counters atomically', async () => {
    for (const value of [{ 'component.PRIVATE': 1 }, { 'feedback.repair': 1 }, { 'card.tool': 0.1 }, { 'card.tool': -1 }, { 'card.tool': 10001 }, { 'card.tool': '1' }]) {
      expect((await request(USAGE_PATH, post({ 'client.start': 1, ...value }))).status).toBe(400)
    }
    expect((await request(USAGE_PATH, post({ 'card.tool': 1 }, { note: 'PRIVATE' }))).status).toBe(400)
    expect((await request(USAGE_PATH, post({ 'card.tool': 1 }, { id: 'PRIVATE' }))).status).toBe(400)
    expect((await request(USAGE_PATH, { ...post({}), body: 'x'.repeat(16385) })).status).toBe(413)
    expect((await request(USAGE_PATH, { ...post({}), headers: {} })).status).toBe(415)
    expect((await request(USAGE_PATH + '?days=31')).status).toBe(400)
    expect(await rows()).toEqual([])
  })

  it('deduplicates retries across restarts and exports only the retained UTC days', async () => {
    const batch = post({ 'card.tool': 3 })
    expect((await request(USAGE_PATH, batch)).status).toBe(200)
    store.close()
    store = createUsage(() => enabled, file, () => now)
    await request(USAGE_PATH, batch)
    expect(await rows()).toEqual([{ day: '2026-01-01', metric: 'card.tool', count: 3 }])
    now += 29 * 86400000
    store.count('feedback.repair')
    expect((await request(USAGE_PATH + '?days=1&format=csv')).body).toBe('day,metric,count\r\n2026-01-30,feedback.repair,1\r\n')
    expect(await rows()).toHaveLength(2)
    now += 86400000
    expect(await rows()).toHaveLength(1)
    expect((await request(USAGE_PATH, { method: 'DELETE' })).status).toBe(400)
    await request(USAGE_PATH, { method: 'DELETE', headers: { 'x-genui-confirm': 'clear' } })
    expect(await rows()).toEqual([])
  })

  it('keeps tool execution available and signals failed writes when storage is unavailable', async () => {
    store = createUsage(() => true, join(file, 'usage.sqlite'))
    // A file in the directory position forces a failure even on privileged CI runners.
    const { writeFileSync } = await import('node:fs')
    writeFileSync(file, '')
    expect(await createRenderUiTool(store.count).execute({ spec: raw })).toContain('status=rendered')
    expect((await request(USAGE_PATH, post({ 'card.inline': 1 }))).status).toBe(503)
    expect((await (await request()).json()).dropped).toBe(1)
  })

  it('counts tool executions, excluding their repeated presentation calls', async () => {
    const tool = createRenderUiTool(store.count)
    const validator = createValidateDshUiTool(true, store.count)
    await tool.execute({ spec: raw })
    tool.output.presentationMeta({ spec: raw })
    await validator.execute({ spec: raw })
    await validator.execute({})
    expect(await rows()).toEqual(['render_ui.valid', 'validate.invalid', 'validate.valid'].map(metric => ({ day: '2026-01-01', metric, count: 1 })))
  })
})

describe('browser to SQLite', () => {
  it('counts settled cards, nested types, sends and fallbacks without data or replay leakage', async () => {
    const fetch = vi.fn((url, init) => request(url, init))
    vi.stubGlobal('fetch', fetch)
    dispose = installUsage()
    await waitFor(() => expect(fetch).toHaveBeenCalledOnce())
    const context = { sessionId: 'PRIVATE_SESSION', source: { id: 'PRIVATE_SOURCE', order: [1, 0, 0] as const } }
    const card = () => <StrictMode><GenuiActionContext.Provider value={() => trackSend('inline', async () => {})}>
      {renderResolvedFenceNode(raw, 'a', context)}
    </GenuiActionContext.Provider></StrictMode>
    renderResolvedFenceNode('{"items":[', 'a', { sessionId: context.sessionId })
    renderResolvedFenceNode('bad', 'a', context)
    const view = render(card())
    view.rerender(card())
    const button = screen.getByRole('button', { name: 'Send' })
    fireEvent.click(button)
    fireEvent.click(button)
    track('PRIVATE')
    trackSend('panel', async () => { throw new Error('PRIVATE') })
    trackSend('sidechat')
    await Promise.resolve()
    await flushUsage()
    const data = await rows()
    const counts = Object.fromEntries(data.map(r => [r.metric, r.count]))
    expect(counts).toMatchObject({
      'client.start': 1, 'fence.inline': 1, 'fence.invalid_json': 1, 'card.inline': 1,
      'component.card': 1, 'component.text': 1, 'component.button': 1,
      'card.interacted': 1, 'action.sent': 2, 'action.failed': 1, 'action.unavailable': 1,
    })
    expect(JSON.stringify(fetch.mock.calls)).not.toContain('PRIVATE')
    expect(JSON.stringify(data)).not.toContain('PRIVATE')
    render(<UsageSummary writable />)
    fireEvent.click(screen.getByRole('button', { name: '查看统计' }))
    expect(await screen.findByText(/常用组件/)).toBeTruthy()
    expect(screen.getByText('导出 CSV').getAttribute('href')).toBe(USAGE_PATH + '?format=csv')
    fireEvent.click(screen.getByText('清除统计'))
    fireEvent.click(screen.getByText('确认永久清除'))
    await waitFor(async () => expect(await rows()).toEqual([]))
  })

  it('discards pending counts on opt-out and stops sending events', async () => {
    const fetch = vi.fn((url, init) => request(url, init))
    vi.stubGlobal('fetch', fetch)
    dispose = installUsage()
    await new Promise(resolve => setTimeout(resolve, 1))
    track('panel.expand')
    enabled = false
    window.dispatchEvent(new Event('genui:usage-changed'))
    track('panel.collapse')
    await flushUsage()
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([USAGE_PATH + '?status', USAGE_PATH + '?status'])
    expect(await rows()).toEqual([])
  })

  it('retries a lost acknowledgement once with the same id and retains newly arriving events', async () => {
    let fail = true
    vi.stubGlobal('fetch', async (url, init) => {
      const response = await request(url, init)
      if (init.method === 'POST' && fail) { fail = false; throw new Error('ack lost') }
      return response
    })
    dispose = installUsage()
    await new Promise(resolve => setTimeout(resolve, 1))
    await flushUsage()
    track('panel.expand')
    await flushUsage()
    await flushUsage()
    expect(await rows()).toEqual(['client.start', 'panel.expand'].map(metric => ({ day: '2026-01-01', metric, count: 1 })))
  })
})

describe('developer reporting', () => {
  afterEach(() => vi.useRealTimers())
  it('shares only authorized counters, preserves a retry across restarts and deduplicates receipts', async () => {
    vi.useFakeTimers()
    store.close()
    let share = resolveConfig({ usageStats: true }).usageReporting
    const send = vi.fn(async (_body: string, _signal: AbortSignal) => {}).mockRejectedValueOnce(new Error('offline'))
    const start = () => createUsage(() => enabled, file, () => now, () => share, send)
    store = start()
    await request(USAGE_PATH, post({ 'card.tool': 8 }))
    store.count('assistant.message')
    share = true
    await vi.advanceTimersByTimeAsync(5000)
    expect(send).not.toHaveBeenCalled()
    const batch = post({ 'card.inline': 3, 'component.button': 2 }, { id: 'b'.repeat(32) })
    expect((await request(USAGE_PATH, batch)).status).toBe(200)
    await request(USAGE_PATH, batch)
    store.count('assistant.with_fence')
    await vi.advanceTimersByTimeAsync(3000)
    expect(send).toHaveBeenCalledTimes(1)
    const first = JSON.parse(send.mock.calls[0]![0])
    expect(first).toEqual({ v: 1, day: '2026-01-01', install_id: expect.stringMatching(/^[a-f0-9-]{36}$/),
      version: expect.stringMatching(/^\d+\.\d+\.\d+/), os: expect.stringMatching(/^(win|mac|linux|other)$/),
      counts: { 'assistant.with_fence': 1, 'card.inline': 3, 'component.button': 2 } })
    store.close()
    store = start()
    await vi.advanceTimersByTimeAsync(3000)
    expect(JSON.parse(send.mock.calls[1]![0])).toEqual(first)
    store.count('assistant.fences')
    await vi.advanceTimersByTimeAsync(1200)
    share = false
    await vi.advanceTimersByTimeAsync(360000)
    expect(send).toHaveBeenCalledTimes(2)
    expect((await request(USAGE_PATH, { method: 'DELETE', headers: { 'x-genui-confirm': 'clear' } })).status).toBe(200)
    share = true
    store.count('assistant.message')
    await vi.advanceTimersByTimeAsync(5000)
    const last = JSON.parse(send.mock.calls[2]![0])
    expect(last.install_id).not.toBe(first.install_id)
    expect(last.counts).toEqual({ 'assistant.message': 1 })
  })
})
