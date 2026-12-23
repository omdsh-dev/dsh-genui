// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { GenuiBlock } from '../src/client/GenuiBlock.tsx'
import { GenuiActionContext } from '../src/client/action-context.ts'
import { setLocale } from '../src/client/i18n/index.ts'
import { serializeStandaloneSvg } from '../src/client/blocks/chart-export.ts'
import { inlineStandaloneVisuals, MAX_STANDALONE_VISUAL_BYTES } from '../src/client/artifact/media.ts'
import { createStandaloneHtmlDocument } from '../src/client/artifact/html.ts'
import { createGenuiArtifact } from '../src/client/artifact/create.ts'
import { setGenuiVisualOverrides } from '../src/client/media-overrides.ts'
import type { GenuiSpec } from '../src/client/spec.ts'

beforeEach(() => {
  setLocale('zh-CN')
  setGenuiVisualOverrides(undefined)
  if (typeof HTMLDialogElement !== 'undefined') {
    HTMLDialogElement.prototype.showModal = vi.fn(function (this: HTMLDialogElement) {
      this.setAttribute('open', '')
    })
    HTMLDialogElement.prototype.close = vi.fn(function (this: HTMLDialogElement) {
      this.removeAttribute('open')
    })
  }
})

afterEach(() => {
  setGenuiVisualOverrides(undefined)
  cleanup()
  vi.restoreAllMocks()
})

describe('Solution 1: social post one-click copy', () => {
  it('copies individual X post and full X thread cleanly', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })

    const spec: GenuiSpec = {
      items: [
        {
          type: 'x-post',
          author: { name: 'GenUI', handle: 'dsh_genui', verified: true },
          posts: [
            { text: 'First post in thread' },
            { text: 'Second post in thread' },
          ],
        },
      ],
    }

    render(<GenuiBlock spec={spec} />)
    const postCopyButtons = screen.getAllByRole('button', { name: '复制正文' })
    expect(postCopyButtons).toHaveLength(2)

    fireEvent.click(postCopyButtons[0]!)
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('First post in thread'))

    const threadBtn = screen.getByRole('button', { name: '复制整串' })
    fireEvent.click(threadBtn)
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('First post in thread\n\nSecond post in thread'))
  })

  it('copies full LinkedIn post text even while collapsed', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })

    const longText = `${'Paragraph one with rich details. '.repeat(14)}FINAL_SENTENCE_VISIBLE_ON_COPY`
    const spec: GenuiSpec = {
      items: [
        {
          type: 'linkedin-post',
          author: { name: 'Alice', headline: 'Staff Engineer' },
          text: longText,
        },
      ],
    }

    render(<GenuiBlock spec={spec} />)
    const copyBtn = screen.getByRole('button', { name: '复制正文' })
    fireEvent.click(copyBtn)
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(longText))
  })
})

describe('Solution 1: unified zoom and SVG/PNG export across diagram & chart', () => {
  it('renders zoom trigger and export buttons for diagram and chart nodes', () => {
    const spec: GenuiSpec = {
      items: [
        {
          type: 'diagram',
          kind: 'flowchart',
          title: 'Service Flow',
          nodes: [
            { id: 'a', label: 'Client', x: 10, y: 10, w: 100, h: 40 },
            { id: 'b', label: 'Server', x: 160, y: 10, w: 100, h: 40 },
          ],
          edges: [{ from: 'a', to: 'b' }],
        },
        {
          type: 'chart',
          kind: 'bar',
          title: 'Monthly Revenue',
          data: [
            { label: 'Jan', value: 120 },
            { label: 'Feb', value: 180 },
          ],
        },
      ],
    }

    const { container } = render(<GenuiBlock spec={spec} />)
    const zoomButtons = container.querySelectorAll('button[aria-label="放大查看图表"]')
    expect(zoomButtons.length).toBe(2)

    fireEvent.click(zoomButtons[0]!)
    expect(screen.getAllByRole('button', { name: '导出 SVG' }).length).toBeGreaterThanOrEqual(1)
    expect(screen.getAllByRole('button', { name: '导出 PNG' }).length).toBeGreaterThanOrEqual(1)
  })

  it('serializes standalone SVG with xmlns and explicit background rect', () => {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    svg.setAttribute('viewBox', '0 0 320 180')
    svg.setAttribute('width', '320')
    svg.setAttribute('height', '180')
    const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect')
    rect.setAttribute('width', '40')
    rect.setAttribute('height', '40')
    svg.appendChild(rect)

    const result = serializeStandaloneSvg(svg, '#ffffff')
    expect(result.width).toBe(320)
    expect(result.height).toBe(180)
    expect(result.markup).toContain('xmlns="http://www.w3.org/2000/svg"')
    expect(result.markup).toContain('fill="#ffffff"')
  })
})

describe('Solution 1: multi-quiz wrong-answer summary & AI explain', () => {
  const twoQuizSpec: GenuiSpec = {
    title: 'System Design Check',
    items: [
      {
        type: 'quiz',
        question: 'Which HTTP status indicates Too Many Requests?',
        options: [
          { label: '403' },
          { label: '429', correct: true },
          { label: '503' },
        ],
      },
      {
        type: 'quiz',
        question: 'Which data structure gives O(1) average lookup?',
        options: [
          { label: 'Hash Table', correct: true },
          { label: 'Linked List' },
          { label: 'Binary Tree' },
        ],
      },
    ],
  }

  it('aggregates wrong answers across quizzes and sends structured explain action', () => {
    const onAction = vi.fn()
    render(
      <GenuiActionContext.Provider value={onAction}>
        <GenuiBlock spec={twoQuizSpec} />
      </GenuiActionContext.Provider>,
    )

    // Answer Q1 wrong (403) and Q2 right (Hash Table)
    fireEvent.click(screen.getByText('403'))
    fireEvent.click(screen.getByText('Hash Table'))

    // Multi-quiz summary bar appears with explain-all button
    const explainAll = screen.getByRole('button', { name: '让 AI 讲解 1 道错题' })
    fireEvent.click(explainAll)
    expect(onAction).toHaveBeenCalledTimes(1)
    expect(onAction).toHaveBeenCalledWith('explain_wrong_answers', expect.objectContaining({
      type: 'quiz-explain',
      wrong: [
        expect.objectContaining({
          question: 'Which HTTP status indicates Too Many Requests?',
          answer: '403',
          correctAnswer: '429',
        }),
      ],
    }))

    // Retry Q1 and pick correct answer -> summary updates live and explain button disappears
    const retryButtons = screen.getAllByRole('button', { name: '重新作答' })
    fireEvent.click(retryButtons[0]!)
    fireEvent.click(screen.getByText('429'))
    expect(screen.queryByRole('button', { name: /让 AI 讲解.*道错题/ })).toBeNull()
  })

  it('hides explain action button when onAction is absent', () => {
    render(<GenuiBlock spec={twoQuizSpec} />)
    fireEvent.click(screen.getByText('403'))
    expect(screen.queryByRole('button', { name: /让 AI 讲解/ })).toBeNull()
  })
})

describe('Solution 1: file-based visual offline HTML inlining', () => {
  it('inlines same-origin HTML within 512 KiB, skips cross-origin and oversized responses', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.endsWith('/ok.html')) {
        return new Response('<html><body><h1>Inline OK</h1><script>var x="</script>"</script></body></html>', {
          status: 200,
          headers: { 'content-type': 'text/html; charset=utf-8' },
        })
      }
      if (url.endsWith('/huge.html')) {
        return new Response('x'.repeat(MAX_STANDALONE_VISUAL_BYTES + 128), {
          status: 200,
          headers: { 'content-type': 'text/html' },
        })
      }
      return new Response('not found', { status: 404 })
    })

    const spec: GenuiSpec = {
      items: [
        { type: 'visual', title: 'Local OK', src: '/ok.html' },
        { type: 'visual', title: 'Too Big', src: '/huge.html' },
        { type: 'visual', title: 'Cross Origin', src: 'https://external.example.com/embed.html' },
      ],
    }

    const { visuals, skipped } = await inlineStandaloneVisuals(spec, 'http://localhost:3000/chat', fetchMock as unknown as typeof fetch)
    expect(visuals.get('/ok.html')).toContain('Inline OK')
    expect(visuals.get('/huge.html')).toBeUndefined()
    expect(visuals.get('https://external.example.com/embed.html')).toBeUndefined()
    expect(skipped.some(s => s.src === '/huge.html' && s.reason === 'too-large')).toBe(true)
    expect(skipped.some(s => s.src === 'https://external.example.com/embed.html' && s.reason === 'cross-origin')).toBe(true)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(fetchMock).toHaveBeenCalledWith('http://localhost:3000/ok.html', expect.objectContaining({ credentials: 'same-origin' }))

    // Verify standalone HTML escapes </script> inside #genui-visuals
    const artifact = createGenuiArtifact(spec)
    const bundles = new Map<string, Uint8Array>([
      ['standalone-runtime.js', new TextEncoder().encode('/* stub */')],
      ['standalone-runtime.css', new TextEncoder().encode('')],
    ])
    const html = createStandaloneHtmlDocument(artifact, bundles, 'http://localhost:3000/chat', undefined, visuals)
    expect(html).toContain('id="genui-visuals"')
    expect(html).not.toContain('var x="</script>"')
  })

  it('renders embedded visual HTML or graceful offline degradation notice when unavailable', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))
    setGenuiVisualOverrides(new Map([['/ok.html', '<!doctype html><p>Hello offline</p>']]))
    const spec: GenuiSpec = {
      items: [
        { type: 'visual', title: 'Embedded Widget', src: '/ok.html' },
        { type: 'visual', title: 'Missing Widget', src: '/missing.html' },
      ],
    }

    const { container } = render(<GenuiBlock spec={spec} />)
    const iframes = container.querySelectorAll('iframe')
    expect(iframes).toHaveLength(1)
    expect(iframes[0]?.getAttribute('srcdoc')).toContain('Hello offline')
    await waitFor(() => {
      expect(container.querySelector('[data-genui-visual-degraded]')).toBeTruthy()
    })
  })
})
