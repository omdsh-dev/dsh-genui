import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { GenuiBlock } from '../src/client/GenuiBlock.tsx'
import { GENUI_LIMITS } from '../src/client/genui-runtime/limits.ts'
import { processGenuiSpec } from '../src/client/guard.ts'
import { VISUAL_LOAD_TIMEOUT_MS } from '../src/client/blocks/visual.tsx'
import { VISUAL_BRIDGE } from '../src/client/blocks/visual-document.ts'
import { createGenuiArtifact } from '../src/client/artifact/create.ts'
import { createStandaloneHtmlDocument } from '../src/client/artifact/html.ts'
import { artifactFromDocument, cspFromDocument, parseHtml } from './helpers/standalone.ts'
import { MarkdownText } from './genui-markdown.tsx'
import type { GenuiSpec } from '../src/client/spec.ts'

afterEach(() => {
  vi.useRealTimers()
  cleanup()
})

const html = '<details><summary>Seat 12</summary><p>South gate</p></details>'
const spec = (source: string, title = 'Ticket'): GenuiSpec => ({ items: [{ type: 'visual', title, html: source }] })
const frameIn = (container: HTMLElement) => container.querySelector<HTMLIFrameElement>('[data-genui-visual] > iframe')!

describe('freeform visual', () => {
  it('never accepts an unsupported src in place of a renderable inline fragment', () => {
    const src = '/example.html'
    const sibling = { type: 'text', content: 'Before' }
    for (const fields of [{ src }, { src, html: 'x'.repeat(GENUI_LIMITS.maxCode + 1) }]) {
      const result = processGenuiSpec({ items: [sibling, { type: 'visual', ...fields }] })
      expect(result.errors.some(message => message.includes('items[1].html'))).toBe(true)
      expect(result.spec?.items).toEqual([sibling])
    }
    const repaired = processGenuiSpec({ items: [{ type: 'visual', src, html }] })
    expect(repaired.spec?.items).toEqual([{ type: 'visual', html }])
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
})
