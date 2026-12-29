import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { GenuiBlock } from '../src/client/GenuiBlock.tsx'
import { setGenuiBaseUrl } from '../src/client/base-url.ts'
import { GenuiActionContext } from '../src/client/action-context.ts'
import { GENUI_LIMITS } from '../src/client/genui-runtime/limits.ts'
import { processGenuiSpec } from '../src/client/guard.ts'
import { VISUAL_LOAD_TIMEOUT_MS } from '../src/client/blocks/visual.tsx'
import { VISUAL_BRIDGE } from '../src/client/blocks/visual-document.ts'
import { parseGenuiArtifact } from '../src/client/artifact/parse.ts'
import { loadBlockState } from '../src/client/interaction-store.ts'
import {
  VISUAL_MAX_ACTION_PAYLOAD_BYTES,
  VISUAL_MAX_STATE_BYTES,
  visualStateSlot,
} from '../src/client/blocks/visual-state.ts'
import { createGenuiArtifact } from '../src/client/artifact/create.ts'
import { createStandaloneHtmlDocument } from '../src/client/artifact/html.ts'
import { VisualFileError } from '../src/client/visual-file.ts'
import { extractSanitizedStateSummary } from '../src/client/state-summary.ts'
import { artifactFromDocument, cspFromDocument, parseHtml } from './helpers/standalone.ts'
import { MarkdownText } from './genui-markdown.tsx'
import type { GenuiSpec } from '../src/client/spec.ts'

afterEach(() => {
  vi.useRealTimers()
  cleanup()
  localStorage.clear()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const html = '<details><summary>Seat 12</summary><p>South gate</p></details>'
const spec = (source: string, title = 'Ticket'): GenuiSpec => ({ items: [{ type: 'visual', title, html: source }] })
const frameIn = (container: HTMLElement) => container.querySelector<HTMLIFrameElement>('[data-genui-visual] > iframe')!

describe('freeform visual', () => {
  it('accepts same-origin relative src while rejecting external URLs and oversize inline html', () => {
    const sibling = { type: 'text', content: 'Before' }
    // Cross-origin / protocol-relative / javascript URLs are still rejected.
    for (const badSrc of ['https://evil.example/app.html', '//evil.example/app.html', 'javascript:alert(1)']) {
      const result = processGenuiSpec({ items: [sibling, { type: 'visual', src: badSrc }] })
      expect(result.errors.some(message => message.includes('items[1].src') || message.includes('items[1].html'))).toBe(true)
      expect(result.spec?.items).toEqual([sibling])
    }
    // Same-origin relative src (including long /api/file paths > 60 chars) is accepted without truncation.
    const longSrc = '/api/file?path=reports/2026/quarter-three/deeply-nested/interactive-dashboard-v2.html'
    expect(longSrc.length).toBeGreaterThan(60)
    const okFile = processGenuiSpec({ items: [{ type: 'visual', src: longSrc }] })
    expect(okFile.errors).toEqual([])
    expect(okFile.spec?.items).toEqual([{ type: 'visual', src: longSrc }])
    // Oversize inline html without valid src is rejected.
    const oversize = processGenuiSpec({ items: [sibling, { type: 'visual', html: 'x'.repeat(GENUI_LIMITS.maxCode + 1) }] })
    expect(oversize.errors.some(message => message.includes('items[1].html'))).toBe(true)
    expect(oversize.spec?.items).toEqual([sibling])
  })

  it('keeps complete source verbatim, and diagnoses an invalid fragment without truncating executable text', () => {
    const exact = html.padEnd(GENUI_LIMITS.maxCode)
    expect(processGenuiSpec(spec(exact)).spec?.items).toEqual(spec(exact).items)
    for (const bad of ['', '  ', exact + ' ', 12]) {
      const result = processGenuiSpec({ items: [{ type: 'text', content: 'Before' }, { type: 'visual', html: bad }] })
      expect(result.errors.some(error => error.includes('items[1].html'))).toBe(true)
      expect(result.spec?.items).toEqual([{ type: 'text', content: 'Before' }])
    }
  })

  it('mounts the freeform document between paragraphs only after a complete node is available', () => {
    const fence = (body: string) => 'Before\n\n```dsh-ui\n' + body + '\n```\n\nAfter'
    const body = JSON.stringify(spec(html))
    const view = render(<MarkdownText streaming text={fence(body.slice(0, body.indexOf('</details>')))} />)
    expect(frameIn(view.container)).toBeNull()
    view.rerender(<MarkdownText text={fence(body)} />)
    const outer = frameIn(view.container)
    expect(outer.title).toBe('Ticket')
    expect(view.container.textContent).toMatch(/Before[\s\S]*Ticket[\s\S]*After/)
    expect(view.container.querySelector('summary')).toBeNull()
    const shell = parseHtml(outer.srcdoc)
    const inner = shell.querySelector('iframe')!
    for (const frame of [outer, inner]) {
      expect(frame.getAttribute('sandbox')).toBe('allow-scripts')
      expect(frame.getAttribute('referrerpolicy')).toBe('no-referrer')
    }
    expect(cspFromDocument(shell)['frame-src']).toEqual(['about:'])
    const content = parseHtml(inner.getAttribute('srcdoc')!)
    expect(content.querySelector('details')?.textContent).toBe('Seat 12South gate')
    expect(cspFromDocument(content)['connect-src']).toEqual(["'none'"])
    expect(cspFromDocument(content)['frame-src']).toEqual(["'none'"])
  })

  it('accepts local frame sizing and errors only from its own frame, then resets on source replacement', () => {
    const view = render(<GenuiBlock spec={spec(html)} />)
    const frame = frameIn(view.container)
    function notify(source: Window | null, type: string, value: unknown, origin = 'null') {
      fireEvent(window, new MessageEvent('message', { source, origin, data: { bridge: VISUAL_BRIDGE, type, value } }))
    }
    notify(window, 'height', 80)
    notify(frame.contentWindow, 'height', 90, 'https://example.com')
    expect(frame.style.height).toBe('')
    notify(frame.contentWindow, 'height', 101.4)
    expect(frame.style.height).toBe('102px')
    notify(frame.contentWindow, 'height', 41)
    expect(frame.style.height).toBe('41px')
    view.rerender(<GenuiBlock spec={spec(html, 'New title')} />)
    expect(frameIn(view.container)).toBe(frame)
    notify(frame.contentWindow, 'error', 'Invalid drawing coordinate')
    expect(view.getByRole('alert').textContent).toContain('Invalid drawing coordinate')
    view.rerender(<GenuiBlock spec={spec('<p>Updated</p>')} />)
    expect(frameIn(view.container)).not.toBe(frame)
    expect(view.queryByRole('alert')).toBeNull()
  })

  it('exports nested visuals with only local frames enabled and preserves the original fragment', () => {
    const artifact = createGenuiArtifact({ items: [{ type: 'tabs', tabs: [{ label: 'Ticket', items: spec(html).items }] }] })
    const bundles = new Map([['standalone-runtime.js', new Uint8Array()]])
    const doc = parseHtml(createStandaloneHtmlDocument(artifact, bundles))
    expect(artifactFromDocument(doc)).toEqual(artifact)
    expect(cspFromDocument(doc)['frame-src']).toEqual(['about:'])
    const ordinary = createGenuiArtifact({ items: [{ type: 'text', content: 'Hi' }] })
    expect(cspFromDocument(parseHtml(createStandaloneHtmlDocument(ordinary, bundles)))['frame-src']).toBeUndefined()
  })

  it('validates visual id and actions (including allowedActions alias) while preserving sandbox and zero-egress CSP', () => {
    const processed = processGenuiSpec({
      items: [{
        type: 'visual',
        id: 'canvas-1',
        title: 'Sketch',
        html,
        allowedActions: ['apply_filter', 'reset', 'apply_filter'],
      }],
    })
    expect(processed.errors).toEqual([])
    expect(processed.spec?.items[0]).toEqual({
      type: 'visual',
      id: 'canvas-1',
      title: 'Sketch',
      html,
      actions: ['apply_filter', 'reset'],
    })

    const view = render(<GenuiBlock spec={processed.spec!} />)
    const outer = frameIn(view.container)
    const shell = parseHtml(outer.srcdoc)
    const inner = shell.querySelector('iframe')!
    expect(outer.getAttribute('sandbox')).toBe('allow-scripts')
    expect(inner.getAttribute('sandbox')).toBe('allow-scripts')
    const csp = cspFromDocument(parseHtml(inner.getAttribute('srcdoc')!))
    expect(csp['connect-src']).toEqual(["'none'"])
    expect(csp['form-action']).toEqual(["'none'"])
    expect(csp['frame-src']).toEqual(["'none'"])
  })

  it('drops invalid identifiers without turning a shared prefix into a state key or action', () => {
    const tooLong = 'a'.repeat(65)
    const processed = processGenuiSpec({
      items: [{ type: 'visual', html, id: tooLong, actions: ['apply', tooLong, ' ', 'save '] }],
    })
    expect(processed.errors.some(message => message.includes('items[0].id'))).toBe(true)
    expect(processed.errors.some(message => message.includes('items[0].actions'))).toBe(true)
    expect(processed.spec?.items).toEqual([{ type: 'visual', html, actions: ['apply'] }])
  })

  it('supports opt-in saveState / restoreState keyed by id@htmlFingerprint and rejects oversize or deep state', () => {
    const visualSpec: GenuiSpec = {
      items: [{ type: 'visual', id: 'board', title: 'Board', html }],
    }
    const snapshots: Array<Record<string, string> | undefined> = []
    const view = render(
      <GenuiBlock
        spec={visualSpec}
        stateKey="visual-test-key"
        onStateSnapshot={s => snapshots.push(s.visualStates)}
      />,
    )
    const frame = frameIn(view.container)
    function send(type: string, value: unknown) {
      fireEvent(window, new MessageEvent('message', {
        source: frame.contentWindow,
        origin: 'null',
        data: { bridge: VISUAL_BRIDGE, type, value },
      }))
    }

    // Valid saveState persists under id@fingerprint and flows into public state snapshots
    // (when-hidden visuals remain excluded, and sensitive keys are scrubbed in state-summary).
    send('saveState', { zoom: 1.5, selected: ['a', 'b'] })
    const slot = visualStateSlot('board', html)
    expect(snapshots.length).toBeGreaterThan(0)
    expect(snapshots.at(-1)?.[slot]).toBe(JSON.stringify({ zoom: 1.5, selected: ['a', 'b'] }))

    // Over-deep state (> 4) is rejected
    send('saveState', { a: { b: { c: { d: { e: 1 } } } } })
    expect(view.getByRole('alert')).toBeTruthy()

    // Oversize state (> 16 KiB) is rejected
    send('saveState', { big: 'x'.repeat(VISUAL_MAX_STATE_BYTES + 100) })
    expect(view.getByRole('alert')).toBeTruthy()

    // On remount with same stateKey + same html, ready triggers restoreState
    view.unmount()
    expect(loadBlockState('visual-test-key')?.visualStates?.[slot]).toBe(JSON.stringify({ zoom: 1.5, selected: ['a', 'b'] }))
    const view2 = render(<GenuiBlock spec={visualSpec} stateKey="visual-test-key" />)
    const frame2 = frameIn(view2.container)
    const postSpy2 = vi.spyOn(frame2.contentWindow!, 'postMessage')
    fireEvent(window, new MessageEvent('message', {
      source: frame2.contentWindow,
      origin: 'null',
      data: { bridge: VISUAL_BRIDGE, type: 'ready' },
    }))
    expect(postSpy2).toHaveBeenCalledWith(
      { bridge: VISUAL_BRIDGE, type: 'restoreState', value: { zoom: 1.5, selected: ['a', 'b'] } },
      '*',
    )

    // Changing html invalidates the fingerprint so stale state is NOT restored
    view2.unmount()
    const updatedSpec: GenuiSpec = {
      items: [{ type: 'visual', id: 'board', title: 'Board', html: '<p>Changed</p>' }],
    }
    const view3 = render(<GenuiBlock spec={updatedSpec} stateKey="visual-test-key" />)
    const frame3 = frameIn(view3.container)
    const postSpy3 = vi.spyOn(frame3.contentWindow!, 'postMessage')
    fireEvent(window, new MessageEvent('message', {
      source: frame3.contentWindow,
      origin: 'null',
      data: { bridge: VISUAL_BRIDGE, type: 'ready' },
    }))
    expect(postSpy3.mock.calls.some(call => (call[0] as { type?: string })?.type === 'restoreState')).toBe(false)
  })

  it('enforces emitAction allowlist, user activation, rate limiting, and payload ceiling', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))

    const onAction = vi.fn()
    const visualSpec: GenuiSpec = {
      items: [{ type: 'visual', id: 'sim', title: 'Sim', html, actions: ['apply_params'] }],
    }
    const view = render(
      <GenuiActionContext.Provider value={onAction}>
        <GenuiBlock spec={visualSpec} />
      </GenuiActionContext.Provider>,
    )
    const frame = frameIn(view.container)

    function emit(value: unknown) {
      fireEvent(window, new MessageEvent('message', {
        source: frame.contentWindow,
        origin: 'null',
        data: { bridge: VISUAL_BRIDGE, type: 'emitAction', value },
      }))
    }

    // 1. Background / non-user-activated call is ignored
    emit({ action: 'apply_params', payload: { x: 1 }, userActivated: false })
    expect(onAction).not.toHaveBeenCalled()

    // 2. Undeclared action is ignored
    emit({ action: 'steal_data', payload: { x: 1 }, userActivated: true })
    expect(onAction).not.toHaveBeenCalled()

    // Inactive panels cannot stage a request for a later tab visit.
    frame.parentElement!.setAttribute('inert', '')
    emit({ action: 'apply_params', payload: { x: 1 }, userActivated: true })
    expect(view.container.querySelector('[data-genui-visual-request]')).toBeNull()
    frame.parentElement!.removeAttribute('inert')

    // A valid request can only open a host confirmation. It never sends on its own.
    emit({ action: 'apply_params', payload: { rate: 3.5 }, userActivated: true })
    expect(onAction).not.toHaveBeenCalled()
    const preview = view.container.querySelector('[data-genui-visual-request]')!
    expect(preview.querySelector('dt')?.textContent).toBe('rate')
    expect(preview.querySelector('dd')?.textContent).toBe('3.5')
    fireEvent.click(preview.querySelector('button:last-child')!)
    expect(onAction).toHaveBeenCalledTimes(1)
    expect(onAction).toHaveBeenLastCalledWith('apply_params', {
      type: 'visual',
      id: 'sim',
      payload: { rate: 3.5 },
    })

    // 4. Rapid repeat (< 1500ms) is rate-limited
    vi.advanceTimersByTime(500)
    emit({ action: 'apply_params', payload: { rate: 4.0 }, userActivated: true })
    expect(onAction).toHaveBeenCalledTimes(1)
    expect(view.getByRole('alert')).toBeTruthy()

    // 5. After 1500ms, oversized payload (> 4 KiB) is rejected
    vi.advanceTimersByTime(1500)
    emit({
      action: 'apply_params',
      payload: { blob: 'z'.repeat(VISUAL_MAX_ACTION_PAYLOAD_BYTES + 10) },
      userActivated: true,
    })
    expect(onAction).toHaveBeenCalledTimes(1)

    // A subsequent request may be cancelled without sending anything.
    vi.advanceTimersByTime(1500)
    emit({ action: 'apply_params', payload: { rates: [5, 6] }, userActivated: true })
    expect(JSON.parse(view.container.querySelector('pre')!.textContent!)).toEqual({ rates: [5, 6] })
    fireEvent.click(view.container.querySelector('[data-genui-visual-request] button')!)
    expect(onAction).toHaveBeenCalledTimes(1)
    expect(view.container.querySelector('[data-genui-visual-request]')).toBeNull()
  })

  it('does not restart the load timeout when a parent recreates the same allowlist', () => {
    vi.useFakeTimers()
    const card = () => <GenuiBlock spec={{ items: [{ type: 'visual', html, actions: ['apply'] }] }} />
    const view = render(card())
    const frame = frameIn(view.container)
    fireEvent(window, new MessageEvent('message', {
      source: frame.contentWindow, origin: 'null', data: { bridge: VISUAL_BRIDGE, type: 'ready' },
    }))
    view.rerender(card())
    act(() => { vi.advanceTimersByTime(VISUAL_LOAD_TIMEOUT_MS + 1) })
    expect(frameIn(view.container)).toBe(frame)
    expect(view.queryByRole('alert')).toBeNull()
  })

  it('binds the frame and unsent preview to the visual id, including identical HTML', () => {
    const onAction = vi.fn()
    const renderCard = (id: string) => (
      <GenuiActionContext.Provider value={onAction}>
        <GenuiBlock spec={{ items: [{ type: 'visual', html, id, actions: ['apply'] }] }} stateKey="same" />
      </GenuiActionContext.Provider>
    )
    const view = render(renderCard('one'))
    const first = frameIn(view.container)
    fireEvent(window, new MessageEvent('message', {
      source: first.contentWindow, origin: 'null',
      data: { bridge: VISUAL_BRIDGE, type: 'emitAction', value: { action: 'apply', payload: { qty: 4 }, userActivated: true } },
    }))
    expect(view.container.querySelector('[data-genui-visual-request]')).toBeTruthy()
    view.rerender(renderCard('two'))
    expect(frameIn(view.container)).not.toBe(first)
    expect(view.container.querySelector('[data-genui-visual-request]')).toBeNull()
    expect(onAction).not.toHaveBeenCalled()
  })

  it('keeps pending data stable, locks while sending and retries the exact confirmed request', async () => {
    let finish!: (value: { status: 'failed' }) => void
    const onAction = vi.fn().mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
      .mockResolvedValue({ status: 'sent' })
    const view = render(
      <GenuiActionContext.Provider value={onAction}>
        <GenuiBlock spec={{ items: [{ type: 'visual', html, actions: ['choose'] }] }} />
      </GenuiActionContext.Provider>,
    )
    const sendRequest = (qty: number) => fireEvent(window, new MessageEvent('message', {
      source: frameIn(view.container).contentWindow, origin: 'null',
      data: { bridge: VISUAL_BRIDGE, type: 'emitAction', value: { action: 'choose', payload: { qty }, userActivated: true } },
    }))
    sendRequest(4)
    sendRequest(8)
    const button = view.container.querySelector<HTMLButtonElement>('[data-genui-visual-request] button:last-child')!
    fireEvent.click(button)
    expect(button.disabled).toBe(true)
    fireEvent.click(button)
    expect(onAction).toHaveBeenCalledTimes(1)
    await act(async () => finish({ status: 'failed' }))
    expect(view.getByRole('alert')).toBeTruthy()
    await act(async () => { fireEvent.click(view.getByRole('alert').querySelector('button')!) })
    expect(onAction.mock.calls).toEqual(Array(2).fill(['choose', { type: 'visual', payload: { qty: 4 } }]))
    expect(view.container.querySelector('[data-genui-visual-request]')).toBeNull()
    expect(view.queryByRole('alert')).toBeNull()
  })

  it('strips sensitive keys recursively and exports only visible, matching visual slots', () => {
    const card: GenuiSpec = { stateId: 'board', items: [
      { type: 'visual', id: 'one', html },
      { type: 'switch', id: 'show', label: 'Show' },
      { type: 'visual', id: 'hidden', html, when: { field: 'show', op: 'eq', value: 'true' } },
    ] }
    const state = { fields: { show: 'false' }, visualStates: {
      'one@stable': JSON.stringify({ step: 2, token: 'PRIVATE', cards: [{ title: 'ok', api_key: 'PRIVATE' }] }),
      [visualStateSlot('one', html)]: '{"old":"PRIVATE"}',
      'unknown@stable': '{"removed":"PRIVATE"}',
      'hidden@stable': '{"invisible":"PRIVATE"}',
    } }
    const snapshot = createGenuiArtifact(card, state)
    expect(snapshot.state?.visualStates).toEqual({ 'one@stable': '{"step":2,"cards":[{"title":"ok"}]}' })
    const page = createStandaloneHtmlDocument(snapshot, new Map([['standalone-runtime.js', new Uint8Array()]]))
    expect(JSON.stringify(artifactFromDocument(parseHtml(page)))).not.toContain('PRIVATE')
    expect(parseGenuiArtifact({ ...snapshot, state })?.state).toEqual(snapshot.state)
    expect(state.visualStates['one@stable']).toContain('PRIVATE')
  })

  it('passes validated visualStates through drafts, JSON, and parsed artifacts while scrubbing sensitive keys and unmatched slots', () => {
    const card: GenuiSpec = { items: [{ type: 'visual', id: 'one', title: 'Calc', html }] }
    const slot = visualStateSlot('one', html)
    const state = { visualStates: { [slot]: '{"step":2,"apiKey":"secret-token","note":"ready"}' } }
    const summary = extractSanitizedStateSummary(card, state)
    expect(summary.count).toBeGreaterThan(0)
    expect(summary.text).toContain('step')
    expect(summary.text).toContain('ready')
    expect(summary.text).not.toContain('secret-token')
    expect(summary.text).not.toContain('apiKey')
    // Unmatched visual spec without id does not expose unrelated visualStates in summary.
    expect(extractSanitizedStateSummary(spec('other'), state).count).toBe(0)
    // Validated visualStates survive artifact creation and parsing; malformed/oversize entries are dropped.
    const artifact = createGenuiArtifact(card, {
      visualStates: {
        [slot]: '{"step":2}',
        'bad@slot': 'not-json',
        'deep@slot': '{"a":{"b":{"c":{"d":{"e":1}}}}}',
      },
    })
    expect(artifact.state?.visualStates).toEqual({ [slot]: '{"step":2}' })
    expect(parseGenuiArtifact(artifact)?.state?.visualStates).toEqual({ [slot]: '{"step":2}' })
  })

  it.each(['not JSON', JSON.stringify({ note: '字'.repeat(6200) }), '{"a":{"b":{"c":{"d":{"e":1}}}}}'])(
    'refuses malformed, oversized UTF-8 or excessively nested snapshots on restore',
    value => {
      const slot = visualStateSlot('one', html)
      const view = render(<GenuiBlock spec={{ items: [{ type: 'visual', id: 'one', html }] }} initialState={{ visualStates: { [slot]: value } }} />)
      const frame = frameIn(view.container)
      const post = vi.spyOn(frame.contentWindow!, 'postMessage')
      fireEvent(window, new MessageEvent('message', {
        source: frame.contentWindow, origin: 'null', data: { bridge: VISUAL_BRIDGE, type: 'ready' },
      }))
      expect(post.mock.calls.some(call => (call[0] as { type?: string })?.type === 'restoreState')).toBe(false)
    },
  )

  it('excludes when-hidden visual nodes from state summary', () => {
    const specWithHiddenVisual: GenuiSpec = {
      items: [
        { type: 'choices', group: 'show', title: '显示', items: [{ label: 'no' }, { label: 'yes' }] },
        { type: 'visual', id: 'secret-vis', title: 'Hidden Visual', html, when: { field: 'show', op: 'eq', value: 'yes' } },
      ],
    }
    const slot = visualStateSlot('secret-vis', html)
    const summary = extractSanitizedStateSummary(specWithHiddenVisual, {
      answers: { show: 'no' },
      visualStates: { [slot]: '{"x":1}' },
    })
    expect(summary.text).not.toContain('Hidden Visual')
    expect(summary.text).not.toContain('"x":1')
  })

  it('marks the frame pending before the first height arrives and clears pending state on resize', () => {
    const view = render(<GenuiBlock spec={spec(html)} />)
    const frame = frameIn(view.container)
    expect(frame.hasAttribute('data-genui-visual-pending')).toBe(true)
    expect(frame.style.height).toBe('')
    fireEvent(window, new MessageEvent('message', {
      source: frame.contentWindow,
      origin: 'null',
      data: { bridge: VISUAL_BRIDGE, type: 'height', value: 41 },
    }))
    expect(frame.hasAttribute('data-genui-visual-pending')).toBe(false)
    expect(frame.style.height).toBe('41px')
  })

  it('shows a localized timeout alert if neither ready nor height arrives within the timeout window', () => {
    vi.useFakeTimers()
    const view = render(<GenuiBlock spec={spec(html)} />)
    expect(view.queryByRole('alert')).toBeNull()
    act(() => { vi.advanceTimersByTime(VISUAL_LOAD_TIMEOUT_MS - 1) })
    expect(view.queryByRole('alert')).toBeNull()
    act(() => { vi.advanceTimersByTime(1) })
    expect(view.getByRole('alert').textContent).toMatch(/超时|too long/i)

    // Receiving a late height clears the timeout alert.
    const frame = frameIn(view.container)
    fireEvent(window, new MessageEvent('message', {
      source: frame.contentWindow,
      origin: 'null',
      data: { bridge: VISUAL_BRIDGE, type: 'height', value: 120 },
    }))
    expect(view.queryByRole('alert')).toBeNull()
    expect(frame.style.height).toBe('120px')
  })

  it('does not show a timeout alert once ready is received from the frame', () => {
    vi.useFakeTimers()
    const view = render(<GenuiBlock spec={spec(html)} />)
    const frame = frameIn(view.container)
    fireEvent(window, new MessageEvent('message', {
      source: frame.contentWindow,
      origin: 'null',
      data: { bridge: VISUAL_BRIDGE, type: 'ready' },
    }))
    act(() => { vi.advanceTimersByTime(VISUAL_LOAD_TIMEOUT_MS + 1000) })
    expect(view.queryByRole('alert')).toBeNull()
  })

  it('reloads a file under the committed gateway prefix and discards the old request', async () => {
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => new Response('<p>From gateway</p>'))
    vi.stubGlobal('fetch', fetchMock)
    try {
      setGenuiBaseUrl('https://example.test/ws-1')
      const view = render(<GenuiBlock spec={{ items: [{ type: 'visual', file: 'poster.html' }] }} />)
      const path = '/plugins/@changfenhuang/dsh-genui/visual/poster.html'
      expect(fetchMock.mock.calls[0]?.[0]).toBe('https://example.test/ws-1' + path)
      act(() => setGenuiBaseUrl('https://example.test/ws-2'))
      expect(fetchMock.mock.calls[0]?.[1].signal?.aborted).toBe(true)
      expect(fetchMock.mock.calls[1]?.[0]).toBe('https://example.test/ws-2' + path)
      await waitFor(() => expect(frameIn(view.container).srcdoc).toContain('From gateway'))
      view.unmount()
    } finally {
      act(() => setGenuiBaseUrl(''))
    }
  })

  it('loads a file-backed visual from the plugin route into the sandboxed frame', async () => {
    const fetchMock = vi.fn(async () => ({ ok: true, status: 200, text: async () => '<p>From file</p>' }) as Response)
    vi.stubGlobal('fetch', fetchMock)
    const view = render(<GenuiBlock spec={{ items: [{ type: 'visual', title: 'Poster', file: 'poster.html' }] }} />)
    expect(view.getByRole('status').textContent).toMatch(/…|Loading/i)
    const frame = await waitFor(() => {
      const found = frameIn(view.container)
      expect(found).toBeTruthy()
      return found
    })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(String(fetchMock.mock.calls[0]![0])).toBe('/plugins/@changfenhuang/dsh-genui/visual/poster.html')
    expect((fetchMock.mock.calls[0]![1] as RequestInit).cache).toBe('no-store')
    expect(frame.title).toBe('Poster')
    const shell = parseHtml(frame.srcdoc)
    const inner = shell.querySelector('iframe')!
    expect(inner.getAttribute('sandbox')).toBe('allow-scripts')
    expect(parseHtml(inner.getAttribute('srcdoc')!).querySelector('p')?.textContent).toBe('From file')
  })

  it('shows the unified error notice for a missing visual file without mounting a frame', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 404, text: async () => '' }) as Response))
    const view = render(<GenuiBlock spec={{ items: [{ type: 'visual', file: 'missing.html' }] }} />)
    await waitFor(() => expect(view.getByRole('alert')).toBeTruthy())
    const alert = view.getByRole('alert')
    expect(alert.textContent).toContain('missing.html')
    expect(alert.textContent).toContain('404')
    expect(frameIn(view.container)).toBeNull()
  })

  it('shows the friendly offline notice for a file-backed visual when no host is available', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new VisualFileError(0, 'offline') }))
    const view = render(<GenuiBlock spec={{ items: [{ type: 'visual', title: 'Poster', file: 'poster.html' }] }} />)
    await waitFor(() => expect(view.getByRole('alert')).toBeTruthy())
    const alert = view.getByRole('alert')
    expect(alert.textContent).toMatch(/离线|standalone HTML/i)
    expect(alert.textContent).not.toMatch(/HTTP 503/)
    expect(alert.textContent).toContain('poster.html')
  })

  it('times out an unanswered file read with the shared timeout notice', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('fetch', vi.fn((_url: string, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')))
    })))
    const view = render(<GenuiBlock spec={{ items: [{ type: 'visual', file: 'slow.html' }] }} />)
    await act(async () => { vi.advanceTimersByTime(VISUAL_LOAD_TIMEOUT_MS) })
    await act(async () => { await Promise.resolve() })
    expect(view.getByRole('alert').textContent).toMatch(/超时|too long/i)
    expect(view.getByRole('alert').textContent).toContain('slow.html')
    expect(frameIn(view.container)).toBeNull()
  })

  it('lets file-backed visuals grow past the inline 4096px ceiling up to 20000px', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, text: async () => '<p>Tall</p>' }) as Response))
    const view = render(<GenuiBlock spec={{ items: [{ type: 'visual', file: 'tall.html' }] }} />)
    const frame = await waitFor(() => {
      const found = frameIn(view.container)
      expect(found).toBeTruthy()
      return found
    })
    function notify(type: string, value: unknown) {
      fireEvent(window, new MessageEvent('message', { source: frame.contentWindow, origin: 'null', data: { bridge: VISUAL_BRIDGE, type, value } }))
    }
    notify('height', 6000)
    expect(frame.style.height).toBe('6000px')
    notify('height', 25000.2)
    expect(frame.style.height).toBe(`${GENUI_LIMITS.maxVisualFileHeight}px`)

    cleanup()
    const inlineView = render(<GenuiBlock spec={spec(html)} />)
    const inlineFrame = frameIn(inlineView.container)
    fireEvent(window, new MessageEvent('message', { source: inlineFrame.contentWindow, origin: 'null', data: { bridge: VISUAL_BRIDGE, type: 'height', value: 5000 } }))
    expect(inlineFrame.style.height).toBe('4096px')
  })

  it('saves and restores file-backed visual state under the file-version slot', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, text: async () => '<p>File board</p>' }) as Response))
    const fileSpec: GenuiSpec = { items: [{ type: 'visual', id: 'board', title: 'Board', file: 'board-v1.html' }] }
    const snapshots: Array<Record<string, string> | undefined> = []
    const view = render(
      <GenuiBlock
        spec={fileSpec}
        stateKey="file-visual-test-key"
        onStateSnapshot={snapshot => snapshots.push(snapshot.visualStates)}
      />,
    )
    const frame = await waitFor(() => {
      const found = frameIn(view.container)
      expect(found).toBeTruthy()
      return found
    })
    fireEvent(window, new MessageEvent('message', {
      source: frame.contentWindow,
      origin: 'null',
      data: { bridge: VISUAL_BRIDGE, type: 'saveState', value: { zoom: 2, tab: 'flow' } },
    }))
    const slot = visualStateSlot('board', 'file:board-v1.html')
    expect(snapshots.at(-1)?.[slot]).toBe(JSON.stringify({ zoom: 2, tab: 'flow' }))
    view.unmount()
    expect(loadBlockState('file-visual-test-key')?.visualStates?.[slot]).toBe(JSON.stringify({ zoom: 2, tab: 'flow' }))

    // Reopening the same file reference restores state into the loaded frame.
    const view2 = render(<GenuiBlock spec={fileSpec} stateKey="file-visual-test-key" />)
    const frame2 = await waitFor(() => {
      const found = frameIn(view2.container)
      expect(found).toBeTruthy()
      return found
    })
    const postSpy = vi.spyOn(frame2.contentWindow!, 'postMessage')
    fireEvent(window, new MessageEvent('message', {
      source: frame2.contentWindow,
      origin: 'null',
      data: { bridge: VISUAL_BRIDGE, type: 'ready' },
    }))
    expect(postSpy).toHaveBeenCalledWith(
      { bridge: VISUAL_BRIDGE, type: 'restoreState', value: { zoom: 2, tab: 'flow' } },
      '*',
    )
    view2.unmount()

    // A new file version is a new slot: stale state is NOT restored.
    const nextSpec: GenuiSpec = { items: [{ type: 'visual', id: 'board', title: 'Board', file: 'board-v2.html' }] }
    const view3 = render(<GenuiBlock spec={nextSpec} stateKey="file-visual-test-key" />)
    const frame3 = await waitFor(() => {
      const found = frameIn(view3.container)
      expect(found).toBeTruthy()
      return found
    })
    const postSpy3 = vi.spyOn(frame3.contentWindow!, 'postMessage')
    fireEvent(window, new MessageEvent('message', {
      source: frame3.contentWindow,
      origin: 'null',
      data: { bridge: VISUAL_BRIDGE, type: 'ready' },
    }))
    expect(postSpy3.mock.calls.some(call => (call[0] as { type?: string })?.type === 'restoreState')).toBe(false)
  })

  it('binds a file-backed frame and pending action preview to the visual id', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, text: async () => '<p>File frame</p>' }) as Response))
    const onAction = vi.fn()
    const renderCard = (id: string) => (
      <GenuiActionContext.Provider value={onAction}>
        <GenuiBlock spec={{ items: [{ type: 'visual', file: 'poster.html', id, actions: ['apply'] }] }} />
      </GenuiActionContext.Provider>
    )
    const view = render(renderCard('one'))
    const first = await waitFor(() => {
      const found = frameIn(view.container)
      expect(found).toBeTruthy()
      return found
    })
    fireEvent(window, new MessageEvent('message', {
      source: first.contentWindow,
      origin: 'null',
      data: { bridge: VISUAL_BRIDGE, type: 'emitAction', value: { action: 'apply', payload: { qty: 4 }, userActivated: true } },
    }))
    expect(view.container.querySelector('[data-genui-visual-request]')).toBeTruthy()
    view.rerender(renderCard('two'))
    expect(frameIn(view.container)).not.toBe(first)
    expect(view.container.querySelector('[data-genui-visual-request]')).toBeNull()
    expect(onAction).not.toHaveBeenCalled()
  })

  it('announces confirm/sent via permanent StatusAnnouncer, focuses cancel on open, and restores iframe focus on Escape', () => {
    vi.useFakeTimers()
    const sent: Array<[string, Record<string, unknown>]> = []
    const visualSpec: GenuiSpec = {
      items: [{ type: 'visual', id: 'v-a11y', title: 'Actionable', html, actions: ['apply'] }],
    }
    const view = render(
      <GenuiActionContext.Provider value={(action, payload) => { sent.push([action, payload]); return true }}>
        <GenuiBlock spec={visualSpec} />
      </GenuiActionContext.Provider>,
    )
    const frame = frameIn(view.container)
    fireEvent(window, new MessageEvent('message', {
      source: frame.contentWindow,
      origin: 'null',
      data: { bridge: VISUAL_BRIDGE, type: 'ready' },
    }))
    // StatusAnnouncer is permanently mounted even before any action is emitted.
    const statusRegion = view.getByRole('status')
    expect(statusRegion.textContent).toBe('')

    const emit = () => {
      fireEvent(window, new MessageEvent('message', {
        source: frame.contentWindow,
        origin: 'null',
        data: { bridge: VISUAL_BRIDGE, type: 'emitAction', value: { action: 'apply', payload: { ok: true }, userActivated: true } },
      }))
    }

    emit()
    const requestEl = view.container.querySelector<HTMLElement>('[data-genui-visual-request]')!
    expect(requestEl).not.toBeNull()
    const cancelBtn = view.getByRole('button', { name: /取消|Cancel/i })
    expect(document.activeElement).toBe(cancelBtn)
    expect(statusRegion.textContent).toContain('apply')

    // Pressing Escape inside the confirmation bar cancels and returns focus to the iframe.
    fireEvent.keyDown(requestEl, { key: 'Escape' })
    expect(view.container.querySelector('[data-genui-visual-request]')).toBeNull()
    expect(document.activeElement).toBe(frame)

    // Trigger again after rate-limit interval and confirm send -> announces sent receipt via permanent StatusAnnouncer.
    act(() => { vi.advanceTimersByTime(5000) })
    emit()
    const sendBtn = view.getByRole('button', { name: /发送|Send/i })
    sendBtn.focus()
    fireEvent.click(sendBtn)
    expect(sent).toHaveLength(1)
    expect(statusRegion.textContent).toMatch(/已发送|Sent|已触发|Triggered/i)
    expect(document.activeElement).toBe(frame)
  })
})
