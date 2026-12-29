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
import { TemplateDrawer } from '../src/client/TemplateDrawer.tsx'
import { showUsageNotice } from '../src/client/usage-notice.tsx'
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
  store = createUsage({ mode: () => enabled ? 'local' : 'off', file, now: () => now, blocked: true })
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
const preference = (action: string, kind = 'owner') => request(USAGE_PATH + '?preference', {
  method: 'POST', headers: { 'x-genui-usage': action },
}, kind)
const status = async () => (await request(USAGE_PATH + '?status')).json()
const rows = async () => (await (await request()).json()).rows
const raw = JSON.stringify({ title: 'PRIVATE', items: [{ type: 'card', items: [
  { type: 'text', content: 'PRIVATE' }, { type: 'text', content: 'PRIVATE-2' },
  { type: 'button', label: 'Send', action: 'PRIVATE_ACTION' },
] }] })

describe('owner usage store', () => {
  it('preserves opt-outs, refuses non-owners and never writes on a disabled event', async () => {
    enabled = false
    store.count('assistant.message')
    expect((await (await request(USAGE_PATH + '?status')).json()).enabled).toBe(false)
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
    store = createUsage({ mode: () => enabled ? 'local' : 'off', file, now: () => now, blocked: true })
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
    store = createUsage({ mode: () => 'local', file: join(file, 'usage.sqlite'), blocked: true })
    // A file in the directory position forces a failure even on privileged CI runners.
    const { writeFileSync } = await import('node:fs')
    writeFileSync(file, '')
    expect(await createRenderUiTool(store.count).execute({ spec: raw })).toContain('status=rendered')
    expect((await request(USAGE_PATH, post({ 'card.inline': 1 }))).status).toBe(503)
    // The native projection records one aggregate and one local reason in addition to the render.
    expect((await (await request()).json()).dropped).toBe(3)
  })

  it('counts tool executions, excluding their repeated presentation calls', async () => {
    const tool = createRenderUiTool(store.count)
    const validator = createValidateDshUiTool(true, store.count)
    await tool.execute({ spec: raw })
    tool.output.presentationMeta({ spec: raw })
    await validator.execute({ spec: raw })
    await validator.execute({})
    expect(await rows()).toEqual(['native.degrade_panel_only', 'native.degraded', 'render_ui.valid', 'validate.invalid', 'validate.valid'].map(metric => ({ day: '2026-01-01', metric, count: 1 })))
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
    fireEvent.click(button.closest('[data-genui-artifact]')!)
    const menu = document.querySelector('[data-genui-export] button')!
    fireEvent.click(menu)
    await flushUsage()
    expect(await rows()).not.toContainEqual(expect.objectContaining({ metric: 'card.interacted' }))
    fireEvent.click(button)
    // 响应期状态锁会阻止未完成前的重复点击；等待首次发送完成后再触发第二次，验证 card.interacted 去重而 action.sent 累计两次。
    await waitFor(() => expect(button.disabled).toBe(false))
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
      'card.viewed': 1, 'card.interacted': 1, 'action.sent': 2, 'action.failed': 1, 'action.unavailable': 1,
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
  it('keeps explicit old choices and distinguishes unset volatile fields', () => {
    expect(resolveConfig().usageMode).toBe('default')
    expect(resolveConfig({ usageStats: { get: () => undefined } }).usageMode).toBe('default')
    expect(resolveConfig({ usageStats: false }).usageMode).toBe('off')
    expect(resolveConfig({ usageReporting: false }).usageMode).toBe('off')
    expect(resolveConfig({ usageStats: true }).usageMode).toBe('local')
    expect(resolveConfig({ usageStats: true, usageReporting: false }).usageMode).toBe('local')
    expect(resolveConfig({ usageStats: true, usageReporting: true }).usageMode).toBe('on')
  })

  it('sends new daily counts on the normal interval without an extra consent step', async () => {
    vi.useFakeTimers()
    store.close()
    const send = vi.fn(async (_body: string, _signal: AbortSignal) => {})
    store = createUsage({ mode: () => 'default', file, send })
    await preference('seen')
    await request(USAGE_PATH, post({ 'client.start': 1, 'card.viewed': 2 }))
    await vi.advanceTimersByTimeAsync(299999)
    expect(send).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(send).toHaveBeenCalledOnce()
    expect(JSON.parse(send.mock.calls[0]![0]).counts).toEqual({
      'onboarding.first_seen': 1, 'client.start': 1, 'card.viewed': 2,
    })
  })

  it('honours a previous local-only choice without sending old or new counts', async () => {
    vi.useFakeTimers()
    store.close()
    const send = vi.fn(async () => {})
    store = createUsage({ mode: () => 'local', file, send })
    store.count('assistant.message')
    expect(await status()).toMatchObject({ notice: true, upgrade: true, sharing: false, enabled: true })
    await preference('upgrade')
    await request(USAGE_PATH, post({ 'client.start': 1 }))
    await vi.advanceTimersByTimeAsync(360000)
    expect(send).not.toHaveBeenCalled()
    expect(await rows()).toHaveLength(2)
  })

  it('shows the upgrade notice once, stops immediately and never restores an old queue', async () => {
    vi.useFakeTimers()
    store.close()
    const send = vi.fn(async (_body: string, _signal: AbortSignal) => {})
    const start = () => createUsage({ mode: () => 'default', file, now: () => now, send })
    store = start()
    expect(await status()).toMatchObject({ enabled: true, sharing: true, notice: true })
    store.count('assistant.fences')
    expect((await request(USAGE_PATH, post({ 'card.inline': 7 }))).status).toBe(403)
    expect((await preference('off', 'guest')).status).toBe(403)
    expect((await preference('other')).status).toBe(400)
    await preference('upgrade')
    await preference('seen')
    await request(USAGE_PATH, post({ 'card.inline': 4 }))
    await vi.advanceTimersByTimeAsync(3000)
    expect(send).not.toHaveBeenCalled()
    expect(await rows()).toContainEqual(expect.objectContaining({ metric: 'onboarding.upgrade', count: 1 }))
    await preference('off')
    await preference('seen')
    store.close()
    store = start()
    expect(await status()).toMatchObject({ enabled: false, sharing: false, notice: false })
    await vi.advanceTimersByTimeAsync(360000)
    expect(send).not.toHaveBeenCalled()
    await preference('on')
    store.count('native.action')
    await vi.advanceTimersByTimeAsync(5000)
    expect(JSON.parse(send.mock.calls[0]![0]).counts).toEqual({ 'native.action': 1 })
    await request(USAGE_PATH, { method: 'DELETE', headers: { 'x-genui-confirm': 'clear' } })
    expect((await status()).notice).toBe(false)
  })

  it('starts automatically after displaying the visible notice and lets an owner opt out in one click', async () => {
    store.close()
    store = createUsage({ mode: () => 'default', file, send: vi.fn() })
    vi.stubGlobal('fetch', (url: string, init: RequestInit) => request(url, init))
    dispose = installUsage(showUsageNotice)
    track('card.inline')
    await waitFor(async () => expect((await status()).notice).toBe(false))
    await flushUsage()
    expect(await rows()).toContainEqual(expect.objectContaining({ metric: 'card.inline', count: 1 }))
    fireEvent.click(screen.getByRole('button', { name: '关闭统计' }))
    await waitFor(async () => expect((await status()).sharing).toBe(false))
    expect(screen.queryByText('知道了')).toBeNull()
  })

  it('lets a host without configForms turn reporting off after dismissing the notice', async () => {
    store.close()
    store = createUsage({ mode: () => 'default', file, send: vi.fn() })
    vi.stubGlobal('fetch', (url: string, init: RequestInit) => request(url, init))
    await preference('seen')
    render(<TemplateDrawer tab="achievements" onUse={() => {}} />)
    const toggle = await screen.findByRole('switch', { name: /向开发者发送使用统计/ })
    expect(toggle.getAttribute('aria-checked')).toBe('true')
    fireEvent.click(toggle)
    await waitFor(() => expect(toggle.getAttribute('aria-checked')).toBe('false'))
    expect(await status()).toMatchObject({ notice: false, enabled: false, sharing: false })
  })

  it('shares only authorized counters, preserves a retry across restarts and deduplicates receipts', async () => {
    vi.useFakeTimers()
    store.close()
    let share = false
    const send = vi.fn(async (_body: string, _signal: AbortSignal) => {}).mockRejectedValueOnce(new Error('offline'))
    const start = () => createUsage({ mode: () => share ? 'on' : 'local', file, now: () => now, send })
    store = start()
    await preference('seen')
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

describe('card outcomes and distribution', () => {
  it('joins real control exposure, first use and local quiz completion without transmitting answers', async () => {
    const fetch = vi.fn((url, init) => request(url, init))
    vi.stubGlobal('fetch', fetch)
    const observations: Array<(entries: unknown[]) => void> = []
    vi.stubGlobal('IntersectionObserver', class {
      constructor(cb: (entries: unknown[]) => void) { observations.push(cb) }
      observe() {}
      unobserve() {}
      disconnect() {}
    })
    dispose = installUsage()
    await waitFor(() => expect(fetch).toHaveBeenCalledOnce())
    const context = { streamed: true, sessionId: 'PRIVATE', source: { id: 'PRIVATE', order: [1, 0, 0] as const } }
    const spec = { items: [{ type: 'quiz', question: 'PRIVATE?', options: [{ label: 'PRIVATE_YES', correct: true }, { label: 'NO' }] }] }
    render(<>{renderResolvedFenceNode(JSON.stringify(spec), 'first', context)}</>)
    const button = screen.getByRole('button', { name: /PRIVATE_YES/ })
    const show = (target: Element) => observations.at(-1)!([{ target, isIntersecting: true, intersectionRatio: 1 }])
    show(button.closest('[data-genui-artifact]')!)
    show(document.querySelector('[data-genui-export] button')!)
    button.disabled = true
    show(button)
    await flushUsage()
    expect(await rows()).not.toContainEqual(expect.objectContaining({ metric: 'effect.actionable' }))
    button.disabled = false
    show(button)
    show(button)
    fireEvent.click(button)
    trackSend('inline', async () => {}, true)
    trackSend('panel', undefined, true)
    trackSend('inline', async () => { throw Error('PRIVATE') }, true)
    await Promise.resolve()
    await flushUsage()
    const data = await rows()
    expect(Object.fromEntries(data.map(r => [r.metric, r.count]))).toMatchObject({
      'effect.visible': 1, 'effect.actionable': 1, 'effect.used': 1, 'effect.result': 1,
      'effect.streamed': 1, 'outcome.quiz': 1, 'outcome.form_sent': 1, 'outcome.form_failed': 1, 'outcome.form_unavailable': 1,
    })
    expect(JSON.stringify(fetch.mock.calls)).not.toContain('PRIVATE')
  })

  it('auto-disconnects observers after actionable is recorded and reuses getComputedStyle per control', async () => {
    const fetch = vi.fn((url, init) => request(url, init))
    vi.stubGlobal('fetch', fetch)

    const ioUnobserve = vi.fn()
    const ioDisconnect = vi.fn()
    const observations: Array<(entries: unknown[]) => void> = []
    vi.stubGlobal('IntersectionObserver', class {
      constructor(cb: (entries: unknown[]) => void) { observations.push(cb) }
      observe() {}
      unobserve(target: Element) { ioUnobserve(target) }
      disconnect() { ioDisconnect() }
    })

    const moDisconnect = vi.fn()
    const RealMutationObserver = globalThis.MutationObserver
    let moCallback: MutationCallback | undefined
    vi.stubGlobal('MutationObserver', class {
      private inner: MutationObserver
      constructor(cb: MutationCallback) {
        moCallback = cb
        this.inner = new RealMutationObserver(cb)
      }
      observe(target: Node, options?: MutationObserverInit) { this.inner.observe(target, options) }
      disconnect() {
        moDisconnect()
        this.inner.disconnect()
      }
      takeRecords() { return this.inner.takeRecords() }
    })

    dispose = installUsage()
    await waitFor(() => expect(fetch).toHaveBeenCalledOnce())
    moDisconnect.mockClear()
    ioDisconnect.mockClear()
    ioUnobserve.mockClear()

    const context = { streamed: false, sessionId: 'LIFECYCLE', source: { id: 'LIFECYCLE', order: [2, 0, 0] as const } }
    const spec = { items: [{ type: 'quiz', question: 'Q?', options: [{ label: 'OPT_A', correct: true }, { label: 'OPT_B' }] }] }
    render(<>{renderResolvedFenceNode(JSON.stringify(spec), 'lifecycle', context)}</>)

    const button = screen.getByRole('button', { name: /OPT_A/ }) as HTMLButtonElement
    const cardRoot = button.closest('[data-genui-artifact]')!
    const show = (target: Element) => observations.at(-1)!([{ target, isIntersecting: true, intersectionRatio: 1 }])

    // 1. Card becomes visible while button is disabled: unobserve card root, keep observers active.
    button.disabled = true
    show(cardRoot)
    show(button)
    expect(ioUnobserve).toHaveBeenCalledWith(cardRoot)
    expect(ioDisconnect).not.toHaveBeenCalled()
    expect(moDisconnect).not.toHaveBeenCalled()

    // 2. Enable button and verify usable() calls getComputedStyle once per control check, then disconnects.
    const styleSpy = vi.spyOn(window, 'getComputedStyle')
    const qsaSpy = vi.spyOn(cardRoot, 'querySelectorAll')
    styleSpy.mockClear()
    qsaSpy.mockClear()

    button.disabled = false
    show(button)

    expect(styleSpy).toHaveBeenCalledTimes(1)
    expect(ioDisconnect).toHaveBeenCalledTimes(1)
    expect(moDisconnect).toHaveBeenCalledTimes(1)

    // 3. Subsequent subtree mutations & visibilitychange trigger zero style or DOM queries.
    styleSpy.mockClear()
    qsaSpy.mockClear()

    for (let i = 0; i < 20; i++) {
      const span = document.createElement('span')
      span.textContent = `m-${i}`
      cardRoot.appendChild(span)
    }
    moCallback?.([], {} as MutationObserver)
    document.dispatchEvent(new Event('visibilitychange'))

    expect(styleSpy).not.toHaveBeenCalled()
    expect(qsaSpy).not.toHaveBeenCalled()

    // 4. Interaction and quiz result tracking remain unaffected after observers disconnect.
    fireEvent.click(button)
    await flushUsage()
    const data = await rows()
    expect(Object.fromEntries(data.map(r => [r.metric, r.count]))).toMatchObject({
      'card.viewed': 1,
      'effect.visible': 1,
      'effect.actionable': 1,
      'effect.used': 1,
      'card.interacted': 1,
      'effect.result': 1,
      'outcome.quiz': 1,
    })

    styleSpy.mockRestore()
    qsaSpy.mockRestore()
  })

  it('observes a distribution only when sharing, once per installation day and version', async () => {
    vi.useFakeTimers()
    store.close()
    const send = vi.fn(async (_body: string, _signal: AbortSignal) => {})
    const origin = vi.fn(() => ['distribution.registry', 'entry.script'] as const)
    store = createUsage({ mode: () => 'default', file, send, origin: () => [...origin()] })
    expect(origin).not.toHaveBeenCalled()
    await preference('seen')
    expect((await request(USAGE_PATH, post({ 'distribution.registry': 1 }))).status).toBe(400)
    await request(USAGE_PATH, post({ 'client.start': 1 }))
    store.count('assistant.message')
    await vi.advanceTimersByTimeAsync(300001)
    expect(origin).toHaveBeenCalledOnce()
    expect(JSON.parse(send.mock.calls[0]![0]).counts).toMatchObject({ 'distribution.registry': 1, 'entry.script': 1 })
    await preference('off')
    store.count('assistant.message')
    await vi.advanceTimersByTimeAsync(600000)
    expect(send).toHaveBeenCalledOnce()
  })
})
