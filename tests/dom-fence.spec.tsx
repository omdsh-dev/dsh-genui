// @vitest-environment jsdom
// DOM render channel: plugin-owned fence rendering in DSH conversation DOM.
// Builds the stock CodeBlock surface (`.md-code-block` + banner label div +
// `<pre>`) inside a conversation row and drives the observer pipeline.
import { cleanup, fireEvent } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import type { Context } from '@deepseek-ai/cordis'
import { cancelSwapTransition, installDomFenceRenderer, setDomRootFactory, sourceLanguageOf, swapWithTransition } from '../src/client/dom-fence.tsx'
import { inject } from '../src/client/index.tsx'
import { clearSessionPanel, getPanelSpec } from '../src/client/panel-store.ts'

const VALID_SPEC = '{"title":"卡片","items":[{"type":"text","content":"你好，世界"}]}'
const BUTTON_SPEC = '{"items":[{"type":"button","label":"刷新","action":"refresh"}]}'
const PANEL_SPEC = '{"panel":true,"title":"面板A","items":[{"type":"text","content":"A"}]}'
const BROKEN_SPEC = '{"items":[{"type":"text","content":'
const TIER2_SCHEMA_FAILURE = '{"items":[{"type":"stat","value":"好"'

function makeCtx(sessionId: string | undefined, send: ReturnType<typeof vi.fn>): Context {
  return {
    sessions: {
      list: { getSnapshot: () => ({ ids: sessionId === undefined ? [] : [sessionId] }) },
      retainInfo: (id: string) => ({ getSnapshot: () => ({ retainedBy: id === sessionId ? { mainView: 1 } : {} }) }),
    },
  } as unknown as Context
}

function makeModernCtx(sessionId: string): Context {
  return {
    sessions: {
      list: {
        getSnapshot: () => ({
          ids: ['sidebar-session', sessionId],
          byId: {
            'sidebar-session': { id: 'sidebar-session' },
            [sessionId]: { id: sessionId },
          },
          phase: 'ready',
          projectionsBySession: {},
        }),
      },
      retainInfo: (id: string) => ({
        getSnapshot: () => ({ retainedBy: id === sessionId ? { mainView: 1 } : { sidebar: 1 } }),
      }),
    },
  } as unknown as Context
}

function makeSourceCtx(sessionId: string, getChat: () => unknown, subscribe: (listener: () => void) => () => void): Context {
  const base = makeModernCtx(sessionId) as unknown as Record<string, unknown>
  return {
    ...base,
    get: (name: string) => name === 'uiConversation' ? {
      binding: () => ({ target: () => ({ getSnapshot: getChat, subscribe }) }),
    } : undefined,
  } as unknown as Context
}

/** Stock CodeBlock surface: wrapper.md-code-block > banner > label div + pre. */
function stockCodeBlock(raw: string, lang: string): HTMLElement {
  const block = document.createElement('div')
  block.className = 'md-code-block'
  const banner = document.createElement('div')
  const label = document.createElement('div')
  label.textContent = lang
  banner.appendChild(label)
  const pre = document.createElement('pre')
  const code = document.createElement('code')
  code.textContent = raw
  pre.appendChild(code)
  block.appendChild(banner)
  block.appendChild(pre)
  return block
}

/** 构造 DSH 0.1.7 仅显示通用标签的 CodeToolbar DOM 测试结构。 */
function genericCodeBlock(raw: string, label = '代码块'): HTMLElement {
  const block = stockCodeBlock(raw, label)
  block.querySelector('div')?.setAttribute('data-code-block-banner', '')
  return block
}

/** 宿主保留语义属性、但包装类名发生变化时的真实 CodeBlock 结构（#275）。 */
function semanticCodeBlock(raw: string, label: string): HTMLElement {
  const block = genericCodeBlock(raw, label)
  block.className = 'host-code-surface'
  const content = document.createElement('div')
  content.setAttribute('data-code-block-content', '')
  content.append(block.querySelector('pre')!)
  block.append(content)
  return block
}

/** Deepsuite-style fence surface (issue #6): `.code-block` / span language
 * label + copy button in the banner, body wrapped in a content div. */
function deepsuiteCodeBlock(raw: string, lang: string, cls = 'code-block'): HTMLElement {
  const block = document.createElement('div')
  block.className = cls
  const banner = document.createElement('div')
  const label = document.createElement('span')
  label.textContent = lang
  const copy = document.createElement('button')
  copy.textContent = '复制'
  banner.appendChild(label)
  banner.appendChild(copy)
  const content = document.createElement('div')
  const pre = document.createElement('pre')
  const code = document.createElement('code')
  code.textContent = raw
  pre.appendChild(code)
  content.appendChild(pre)
  block.appendChild(banner)
  block.appendChild(content)
  return block
}

function assistantRow(anchorKey: string, streaming = false): HTMLElement {
  const row = document.createElement('div')
  row.setAttribute('data-chat-anchor-key', anchorKey)
  row.setAttribute('data-chat-flow-kind', 'assistant-step')
  row.setAttribute('data-chat-node-key', anchorKey)
  if (streaming) row.setAttribute('data-streaming', '')
  return row
}

async function tick(ms = 40): Promise<void> {
  await new Promise(resolve => setTimeout(resolve, ms))
}

/** Poll instead of a single fixed wait: the rAF sweep can land late under a
 *  loaded parallel test run, which made the growth assertion flaky. */
async function waitFor(predicate: () => boolean, ms = 1500): Promise<boolean> {
  const start = Date.now()
  while (Date.now() - start < ms) {
    if (predicate()) return true
    await tick(30)
  }
  return predicate()
}

afterEach(() => {
  cleanup()
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

describe('installDomFenceRenderer', () => {
  it('discovers stock fences added to a sidebar conversation after install', async () => {
    const sidebar = document.createElement('div')
    sidebar.setAttribute('data-sidebar-chat', '')
    document.body.append(sidebar)
    const dispose = installDomFenceRenderer(makeModernCtx('sidebar-session'), () => {})
    try {
      const row = assistantRow('sidebar-response')
      row.append(stockCodeBlock(VALID_SPEC, 'dsh-ui'))
      sidebar.append(row)
      expect(await waitFor(() => sidebar.querySelector('.genui-dom-fence')?.textContent?.includes('你好，世界') === true)).toBe(true)
    } finally { dispose() }
  })

  it('observes the outermost transcript root and ignores unrelated page mutations', async () => {
    const transcript = document.createElement('div')
    transcript.setAttribute('data-chat-flow', '')
    const firstGroup = document.createElement('div')
    firstGroup.setAttribute('data-chat-flow', '')
    const secondGroup = document.createElement('div')
    secondGroup.setAttribute('data-chat-flow', '')
    const firstRow = assistantRow('outer-root-first')
    const firstBlock = stockCodeBlock(VALID_SPEC, 'dsh-ui')
    firstRow.append(firstBlock)
    firstGroup.append(firstRow)
    const secondRow = assistantRow('outer-root-second')
    secondGroup.append(secondRow)
    transcript.append(firstGroup, secondGroup)
    const independentTranscript = document.createElement('div')
    independentTranscript.setAttribute('data-chat-flow', '')
    const independentRow = assistantRow('independent-transcript-root')
    independentTranscript.append(independentRow)
    const unrelated = document.createElement('div')
    document.body.append(transcript, independentTranscript, unrelated)

    const dispose = installDomFenceRenderer(makeModernCtx('outer-root-session'), () => {})
    try {
      expect(await waitFor(() => firstRow.querySelector('.genui-dom-fence')?.textContent?.includes('你好，世界') === true)).toBe(true)
      await tick(80)
      const frames = vi.spyOn(window, 'requestAnimationFrame')
      unrelated.textContent = 'toast updated'
      await tick(80)
      expect(frames).not.toHaveBeenCalled()

      const secondBlock = stockCodeBlock(VALID_SPEC, 'dsh-ui')
      secondRow.append(secondBlock)
      expect(await waitFor(() => secondRow.querySelector('.genui-dom-fence')?.textContent?.includes('你好，世界') === true)).toBe(true)

      const independentBlock = stockCodeBlock(VALID_SPEC.replace('你好，世界', '独立根节点'), 'dsh-ui')
      independentRow.append(independentBlock)
      expect(await waitFor(() => independentRow.querySelector('.genui-dom-fence')?.textContent?.includes('独立根节点') === true)).toBe(true)
      expect(frames).toHaveBeenCalled()
    } finally { dispose() }
  })

  it('rebinds the observer and discovers fences when the transcript root is replaced', async () => {
    const firstRoot = document.createElement('div')
    firstRoot.setAttribute('data-chat-flow', '')
    const firstRow = assistantRow('replaced-root-first')
    const firstBlock = stockCodeBlock(VALID_SPEC, 'dsh-ui')
    firstRow.append(firstBlock)
    firstRoot.append(firstRow)
    document.body.append(firstRoot)

    const dispose = installDomFenceRenderer(makeModernCtx('replaced-root-session'), () => {})
    try {
      expect(await waitFor(() => firstRow.querySelector('.genui-dom-fence')?.textContent?.includes('你好，世界') === true)).toBe(true)

      const nextRoot = document.createElement('div')
      nextRoot.setAttribute('data-chat-flow', '')
      const nextRow = assistantRow('replaced-root-second')
      const nextBlock = stockCodeBlock(VALID_SPEC.replace('你好，世界', '新会话围栏'), 'dsh-ui')
      nextRow.append(nextBlock)
      nextRoot.append(nextRow)
      firstRoot.replaceWith(nextRoot)

      expect(await waitFor(() => nextRow.querySelector('.genui-dom-fence')?.textContent?.includes('新会话围栏') === true)).toBe(true)
      expect(await waitFor(() => firstBlock.style.display === '' && !firstBlock.hasAttribute('data-genui-rendered'))).toBe(true)
    } finally { dispose() }
  })

  it('discovers standalone sidebar assistant rows while a main transcript root exists', async () => {
    const transcript = document.createElement('div')
    transcript.setAttribute('data-chat-flow', '')
    const sidebar = document.createElement('div')
    sidebar.setAttribute('data-sidebar-chat', '')
    document.body.append(transcript, sidebar)

    const dispose = installDomFenceRenderer(makeModernCtx('sidebar-root-session'), () => {})
    try {
      const row = assistantRow('sidebar-outside-transcript')
      row.append(stockCodeBlock(VALID_SPEC, 'dsh-ui'))
      sidebar.append(row)
      expect(await waitFor(() => row.querySelector('.genui-dom-fence')?.textContent?.includes('你好，世界') === true)).toBe(true)
    } finally { dispose() }
  })

  it('discovers a fence outside every transcript root while a root is observed', async () => {
    // The e2e smoke fixtures prepend a bare `.md-code-block` straight to
    // `body`: no chat row above it and no observed transcript root around it.
    // A root-only observer never receives a record for that mutation (the
    // node is outside every observed subtree), so the fixture stayed a stock
    // code block until the 15s maintenance sweep.
    const transcript = document.createElement('div')
    transcript.setAttribute('data-chat-flow', '')
    const row = assistantRow('outside-root-existing')
    row.append(stockCodeBlock(VALID_SPEC, 'dsh-ui'))
    transcript.append(row)
    document.body.append(transcript)

    const dispose = installDomFenceRenderer(makeModernCtx('outside-root-session'), () => {})
    try {
      expect(await waitFor(() => row.querySelector('.genui-dom-fence')?.textContent?.includes('你好，世界') === true)).toBe(true)
      // Deep body churn outside the transcript must cost no document query.
      const queries = vi.spyOn(document, 'querySelectorAll')
      const chrome = document.createElement('div')
      const unrelated = document.createElement('section')
      unrelated.className = 'outside-root-unrelated'
      unrelated.append(...Array.from({ length: 24 }, (_, index) => {
        const cell = document.createElement('div')
        cell.textContent = `page chrome ${index}`
        return cell
      }))
      chrome.append(unrelated)
      document.body.append(chrome)
      await tick(80)
      expect(queries.mock.calls).toEqual([])
      queries.mockRestore()

      const fixture = document.createElement('div')
      fixture.setAttribute('data-external-fixture', '')
      fixture.append(stockCodeBlock(VALID_SPEC.replace('你好，世界', '外部围栏'), 'dsh-ui'))
      document.body.prepend(fixture)
      expect(await waitFor(() => fixture.querySelector('.genui-dom-fence')?.textContent?.includes('外部围栏') === true)).toBe(true)
    } finally { dispose() }
  })

  it.each(['characterData', 'childList'] as const)('does not revisit mounted fences for composer-only %s changes, but handles mixed batches', async (mutation) => {
    const row = assistantRow('composer-isolation')
    const block = stockCodeBlock(VALID_SPEC, 'dsh-ui')
    row.append(block)
    const composer = document.createElement('div')
    composer.setAttribute('data-composer-seat', '')
    const input = document.createElement('div')
    input.setAttribute('data-composer-input', '')
    const draft = document.createTextNode('草稿')
    input.append(draft)
    composer.append(input)
    document.body.append(row, composer)
    const dispose = installDomFenceRenderer(makeModernCtx('composer-session'), () => {})
    try {
      expect(await waitFor(() => row.querySelector('.genui-dom-fence')?.textContent?.includes('你好，世界') === true)).toBe(true)
      await tick(80)
      const frames = vi.spyOn(window, 'requestAnimationFrame')
      const fenceReads = vi.spyOn(block, 'querySelectorAll')
      if (mutation === 'characterData') draft.data += '继续输入'
      else input.append(document.createTextNode('继续输入'))
      await tick(80)
      expect(frames).not.toHaveBeenCalled()
      expect(fenceReads).not.toHaveBeenCalled()
      // A simultaneous real fence update must still pass the gate.
      draft.data += '混合批次'
      block.querySelector('code')!.firstChild!.textContent = VALID_SPEC.replace('你好，世界', '正文已经更新')
      expect(await waitFor(() => row.querySelector('.genui-dom-fence')?.textContent?.includes('正文已经更新') === true)).toBe(true)
    } finally { dispose() }
  })

  it.each([
    ['uppercase banner with canonical source', 'DSH-UI', 'dsh-ui', false, false],
    ['noisy banner without source while streaming', 'dsh-ui>', undefined, false, true],
    ['noisy unknown surface with source', 'dsh-ui>', 'dsh-ui>', true, false],
  ] as const)('normalizes %s before discovery and first takeover', async (_name, label, sourceLabel, unknownSurface, streaming) => {
    const row = assistantRow('normalized-label', streaming)
    const block = stockCodeBlock(VALID_SPEC, label)
    if (unknownSurface) block.className = 'unlisted-host-code-surface'
    row.appendChild(block)
    document.body.appendChild(row)
    const ctx = sourceLabel === undefined ? makeModernCtx('normalized-session') : makeSourceCtx('normalized-session', () => ({
      nodes: new Map([['normalized-label', {
        kind: 'assistant-step',
        data: { blocks: [{ kind: 'text', text: `\`\`\`${sourceLabel}\n${VALID_SPEC}\n\`\`\`` }] },
      }]]),
    }), () => () => {})
    const dispose = installDomFenceRenderer(ctx, () => {})
    try {
      expect(await waitFor(() => block.hasAttribute('data-genui-rendered'))).toBe(true)
      expect(await waitFor(() => row.querySelector('.genui-dom-fence')?.textContent?.includes('你好，世界') === true)).toBe(true)
      row.removeAttribute('data-streaming')
      block.querySelector('div > div')!.textContent = 'DSH-UI>'
      await tick()
      expect(block.hasAttribute('data-genui-rendered')).toBe(true)
    } finally { dispose() }
  })

  it.each(['dsh-ui-special', 'dsh-ui-dark', 'json', 'typescript'])('does not take over an explicit %s banner without source', async label => {
    const row = assistantRow('other-language')
    const block = genericCodeBlock(VALID_SPEC, label)
    row.appendChild(block)
    document.body.appendChild(row)
    const dispose = installDomFenceRenderer(makeModernCtx('other-language-session'), () => {})
    try {
      await tick()
      expect(block.hasAttribute('data-genui-rendered')).toBe(false)
      expect(row.querySelector('.genui-dom-fence')).toBeNull()
    } finally { dispose() }
  })

  it('renders a Desktop tag-text fence and restores the original text on disposal', async () => {
    const row = assistantRow('desktop-tag')
    const prose = document.createElement('span')
    prose.textContent = '回答正文'
    const tag = document.createElement('span')
    tag.className = '_plainRun_fbulu_6'
    tag.textContent = `<dsh-ui>\r\n${VALID_SPEC}\r\n</dsh-ui>`
    row.append(prose, tag)
    document.body.appendChild(row)
    const dispose = installDomFenceRenderer(makeModernCtx('desktop-session'), () => {})
    try {
      expect(await waitFor(() => row.querySelector('.genui-dom-fence')?.textContent?.includes('你好，世界') === true)).toBe(true)
      expect(tag.style.display).toBe('none')
      expect(prose.textContent).toBe('回答正文')
    } finally { dispose() }
    expect(tag.style.display).toBe('')
    expect(tag.textContent).toContain(VALID_SPEC)
  })

  it('updates a tag-text fence as its content changes', async () => {
    const row = assistantRow('desktop-stream', true)
    const tag = document.createElement('span')
    tag.textContent = `<dsh-ui>\n${VALID_SPEC}\n</dsh-ui>`
    row.appendChild(tag)
    document.body.appendChild(row)
    const dispose = installDomFenceRenderer(makeModernCtx('desktop-stream-session'), () => {})
    try {
      expect(await waitFor(() => row.querySelector('.genui-dom-fence')?.textContent?.includes('你好，世界') === true)).toBe(true)
      tag.textContent = '<dsh-ui>\n{"title":"更新","items":[{"type":"text","content":"更新内容"}]}\n</dsh-ui>'
      row.removeAttribute('data-streaming')
      expect(await waitFor(() => row.querySelector('.genui-dom-fence')?.textContent?.includes('更新内容') === true)).toBe(true)
    } finally { dispose() }
  })

  it('renders tag text when the host omits the conversation row attributes', async () => {
    const tag = document.createElement('span')
    tag.textContent = `<dsh-ui>\n${VALID_SPEC}\n</dsh-ui>`
    document.body.appendChild(tag)
    const dispose = installDomFenceRenderer(makeModernCtx('desktop-no-row-session'), () => {})
    try {
      expect(await waitFor(() => document.querySelector('.genui-dom-fence')?.textContent?.includes('你好，世界') === true)).toBe(true)
      expect(tag.style.display).toBe('none')
    } finally { dispose() }
  })

  it('leaves non-assistant and incomplete tag text visible', async () => {
    const userRow = document.createElement('div')
    userRow.setAttribute('data-chat-flow-kind', 'user')
    const userTag = document.createElement('span')
    userTag.textContent = `<dsh-ui>${VALID_SPEC}</dsh-ui>`
    userRow.appendChild(userTag)
    const assistant = assistantRow('desktop-incomplete')
    const incomplete = document.createElement('span')
    incomplete.textContent = `<dsh-ui>${VALID_SPEC}`
    assistant.appendChild(incomplete)
    document.body.append(userRow, assistant)
    const dispose = installDomFenceRenderer(makeModernCtx('desktop-filter-session'), () => {})
    try {
      await tick()
      expect(document.querySelector('.genui-dom-fence')).toBeNull()
      expect(userTag.style.display).toBe('')
      expect(incomplete.style.display).toBe('')
    } finally { dispose() }
  })

  it.each(['Code', 'Code block', '代码块', 'Код', 'Código', 'Codice', 'Kode'])('renders canonical GenUI from a generic %s banner', async label => {
    // 标签集合刻意跨语系：本地化通用标题是宿主呈现文案，不是语言（issue #258）——
    // 旧白名单只列英/中，俄语等 locale 下同一份围栏永远停在代码块。
    const row = assistantRow('generic-valid')
    const block = genericCodeBlock(VALID_SPEC, label)
    row.appendChild(block)
    document.body.appendChild(row)
    const dispose = installDomFenceRenderer(makeModernCtx('generic-session'), () => {})
    try {
      expect(await waitFor(() => block.hasAttribute('data-genui-rendered'))).toBe(true)
      expect(await waitFor(() => row.querySelector('.genui-dom-fence')?.textContent?.includes('你好，世界') === true)).toBe(true)
    } finally { dispose() }
  })

  it('continues DOM scans while sessions context is inactive and resumes after recovery', async () => {
    const row = assistantRow('inactive-sessions')
    const block = genericCodeBlock(VALID_SPEC)
    row.appendChild(block)
    document.body.appendChild(row)
    const ctx = makeModernCtx('inactive-session')
    const sessions = ctx.sessions
    let inactive = false
    Object.defineProperty(ctx, 'sessions', {
      get: () => {
        if (inactive) throw new Error('cannot get required service "sessions" in inactive context')
        return sessions
      },
    })
    const uncaught: unknown[] = []
    const captureError = (event: ErrorEvent) => {
      uncaught.push(event.error)
      event.preventDefault()
    }
    window.addEventListener('error', captureError)
    const dispose = installDomFenceRenderer(ctx, () => {})
    let disposed = false
    try {
      expect(await waitFor(() => block.hasAttribute('data-genui-rendered'))).toBe(true)

      inactive = true
      expect(sourceLanguageOf(ctx, block)).toBeUndefined()
      block.querySelector('code')!.textContent = '{"items":[{"type":"text","content":"会话不可用期间更新"}]}'
      expect(await waitFor(() => row.querySelector('.genui-dom-fence')?.textContent?.includes('会话不可用期间更新') === true)).toBe(true)
      expect(uncaught).toEqual([])

      inactive = false
      block.querySelector('code')!.textContent = '{"items":[{"type":"text","content":"会话恢复后更新"}]}'
      expect(await waitFor(() => row.querySelector('.genui-dom-fence')?.textContent?.includes('会话恢复后更新') === true)).toBe(true)
      expect(uncaught).toEqual([])

      dispose()
      disposed = true
      block.querySelector('code')!.textContent = '{"items":[{"type":"text","content":"卸载后不再扫描"}]}'
      await tick()
      expect(row.querySelector('.genui-dom-fence')).toBeNull()
      expect(uncaught).toEqual([])
    } finally {
      if (!disposed) dispose()
      window.removeEventListener('error', captureError)
    }
  })

  it('preserves a ChatSnapshot-mounted streaming fence while sessions context is inactive', async () => {
    const currentSpec = JSON.stringify({
      items: [{ type: 'table', columns: ['状态'], rows: [['进行中']], details: [[{ type: 'text', content: '初始详情' }]] }],
    })
    const inactiveSpec = JSON.stringify({
      items: [{ type: 'table', columns: ['状态'], rows: [['进行中']], details: [[{ type: 'text', content: '失效期间更新' }]] }],
    })
    const recoveredSpec = JSON.stringify({
      items: [{ type: 'table', columns: ['状态'], rows: [['已恢复']], details: [[{ type: 'text', content: '恢复后更新' }]] }],
    })
    let sourceMarkdown = `\`\`\`dsh-ui\n${currentSpec}\n\`\`\``
    const chat = {
      nodes: {
        get: () => ({ kind: 'assistant-step', data: { blocks: [{ kind: 'text', text: sourceMarkdown }] } }),
      },
    }
    const sourceCtx = makeSourceCtx('streaming-inactive-session', () => chat, () => () => {})
    const sessions = sourceCtx.sessions
    let inactive = false
    Object.defineProperty(sourceCtx, 'sessions', {
      get: () => {
        if (inactive) throw new Error('cannot get required service "sessions" in inactive context')
        return sessions
      },
    })
    const row = assistantRow('streaming-inactive-source', true)
    const block = genericCodeBlock(currentSpec)
    row.appendChild(block)
    document.body.appendChild(row)
    expect(sourceLanguageOf(sourceCtx, block)).toBe('dsh-ui')
    const dispose = installDomFenceRenderer(sourceCtx, () => {})
    try {
      expect(await waitFor(() => block.hasAttribute('data-genui-rendered'))).toBe(true)
      expect(await waitFor(() => row.querySelector('[class*="detailToggle"]') !== null)).toBe(true)
      fireEvent.click(row.querySelector('[class*="detailToggle"]')!)
      expect(await waitFor(() => row.querySelector('[class*="detailRow"]')?.textContent?.includes('初始详情') === true)).toBe(true)
      const mountedDetailRow = row.querySelector('[class*="detailRow"]')

      inactive = true
      block.querySelector('code')!.textContent = inactiveSpec
      expect(await waitFor(() => row.querySelector('[class*="detailRow"]')?.textContent?.includes('失效期间更新') === true)).toBe(true)
      expect(row.querySelector('[class*="detailRow"]')).toBe(mountedDetailRow)

      sourceMarkdown = `\`\`\`dsh-ui\n${recoveredSpec}\n\`\`\``
      inactive = false
      block.querySelector('code')!.textContent = recoveredSpec
      expect(await waitFor(() => row.querySelector('[class*="detailRow"]')?.textContent?.includes('恢复后更新') === true)).toBe(true)
      expect(row.querySelector('[class*="detailRow"]')).toBe(mountedDetailRow)
      expect(row.querySelector('[class*="detailToggle"]')?.getAttribute('aria-expanded')).toBe('true')
    } finally { dispose() }
  })

  it('takes over a generic banner whose body only needs tier-1 punctuation repairs', async () => {
    // Real session (seq 40530): the model finally emitted the fence in the body,
    // but one value carried unescaped half-width quotes. The host hides the
    // `dsh-ui` language (unsupported by its highlighter) and the ChatSnapshot
    // language source was unavailable for that row, so content recognition was
    // the only path left — and it demanded a raw JSON.parse, so a perfectly
    // renderable fence stayed a code block. Recognition now runs the same tier-1
    // repair as the labelled path.
    const repairable = '{"items":[{"type":"keyvalue","pairs":[{"key":"备注","value":"他说"可以"了 ✓"}]}]}'
    expect(() => JSON.parse(repairable)).toThrow()
    const row = assistantRow('generic-repairable')
    const block = genericCodeBlock(repairable)
    row.appendChild(block)
    document.body.appendChild(row)
    const dispose = installDomFenceRenderer(makeModernCtx('generic-session'), () => {})
    try {
      expect(await waitFor(() => block.hasAttribute('data-genui-rendered'))).toBe(true)
      expect(await waitFor(() => row.querySelector('.genui-dom-fence')?.textContent?.includes('可以') === true)).toBe(true)
    } finally { dispose() }
  })

  it('keeps a generic fence visible when its JSON has unconsumed trailing content', async () => {
    // Real sample: the model leaked its tool-call template after the JSON and
    // never closed the fence, so the host rendered everything as one code block.
    // Content recognition can identify the spec, but must not hide its tail.
    const body = '{"items":[{"type":"table","columns":["观察项"],"rows":[["RL3b 转 pass"]]}]}'
    const leaker = `${body}\n</x> parameter>\n</x> invoke>\n</x> calls>`
    const row = assistantRow('generic-trailing-junk')
    const block = genericCodeBlock(leaker)
    row.appendChild(block)
    document.body.appendChild(row)
    const dispose = installDomFenceRenderer(makeModernCtx('generic-session'), () => {})
    try {
      expect(await waitFor(() => row.querySelector('[role=alert]') !== null)).toBe(true)
      expect(block.style.display).not.toBe('none')
      expect(block.textContent).toContain(leaker)
      expect(row.querySelector('.genui-dom-fence')).toBeNull()
    } finally { dispose() }
  })

  it.each([
    '{"name":"ordinary","items":[]}',
    '{"items":[{"type":"text","content":',
    '{"items":[{"type":"button"}]}',
    '{"items":[{"type":"text","content":"你好","unknown":true}]}',
    '{"items":[{"type":"text","text":"别名"}]}',
  ])('keeps invalid or ordinary JSON in a generic CodeBlock: %s', async raw => {
    const row = assistantRow('generic-rejected')
    const block = genericCodeBlock(raw)
    row.appendChild(block)
    document.body.appendChild(row)
    const dispose = installDomFenceRenderer(makeModernCtx('generic-session'), () => {})
    try {
      await tick()
      expect(block.hasAttribute('data-genui-rendered')).toBe(false)
      expect(block.style.display).toBe('')
      expect(row.querySelector('.genui-dom-fence')).toBeNull()
      expect(row.querySelector('.genui-dom-fence-diagnostic')).toBeNull()
    } finally { dispose() }
  })

  it.each(['json', 'javascript'])('honors explicit %s over GenUI-shaped content', async language => {
    const row = assistantRow(`explicit-${language}`)
    const block = stockCodeBlock(VALID_SPEC, language)
    row.appendChild(block)
    document.body.appendChild(row)
    const dispose = installDomFenceRenderer(makeModernCtx('explicit-session'), () => {})
    try {
      await tick()
      expect(block.hasAttribute('data-genui-rendered')).toBe(false)
      expect(row.querySelector('.genui-dom-fence')).toBeNull()
    } finally { dispose() }
  })

  it.each(['json', 'JSON', 'python'])('keeps a banner-labeled %s block even with the generic banner marker', async language => {
    // 反转后的 domLanguageOf（#258）：banner 标注了已知真实语言 ⇒ 明确不是通用块，
    // 即使宿主同时给了 data-code-block-banner 也不内容接管（大小写不敏感）。
    const row = assistantRow(`banner-language-${language}`)
    const block = genericCodeBlock(VALID_SPEC, language)
    row.appendChild(block)
    document.body.appendChild(row)
    const dispose = installDomFenceRenderer(makeModernCtx('banner-language-session'), () => {})
    try {
      await tick()
      expect(block.hasAttribute('data-genui-rendered')).toBe(false)
      expect(row.querySelector('.genui-dom-fence')).toBeNull()
    } finally { dispose() }
  })

  it('keeps a generic CodeBlock outside assistant conversation rows', async () => {
    const block = genericCodeBlock(VALID_SPEC)
    document.body.appendChild(block)
    const dispose = installDomFenceRenderer(makeModernCtx('sidebar-session'), () => {})
    try {
      await tick()
      expect(block.hasAttribute('data-genui-rendered')).toBe(false)
      expect(block.style.display).toBe('')
      expect(document.querySelector('.genui-dom-fence')).toBeNull()
    } finally { dispose() }
  })

  it('keeps explicit dsh-ui and earlier host language labels on the existing path', async () => {
    const row = assistantRow('explicit-genui')
    const block = stockCodeBlock(VALID_SPEC, 'dsh-ui')
    row.appendChild(block)
    document.body.appendChild(row)
    const dispose = installDomFenceRenderer(makeModernCtx('explicit-session'), () => {})
    try {
      expect(await waitFor(() => block.hasAttribute('data-genui-rendered'))).toBe(true)
      expect(await waitFor(() => row.querySelector('.genui-dom-fence')?.textContent?.includes('你好，世界') === true)).toBe(true)
    } finally { dispose() }
  })

  it.each([
    ['<!--\n~~~js\nexample()\n~~~\n-->', false],
    ['~~~md\n> ~~~\n~~~', true],
  ] as const)('keeps the next generic host block aligned after %s', async (prefix, visibleSample) => {
    const row = assistantRow('literal-container')
    if (visibleSample) row.append(stockCodeBlock('> ~~~', 'md'))
    const block = genericCodeBlock(VALID_SPEC)
    row.append(block)
    document.body.append(row)
    const text = prefix + '\n\n~~~dsh-ui\n' + VALID_SPEC + '\n~~~'
    const chat = { nodes: { get: () => ({ kind: 'assistant-step', data: { blocks: [{ kind: 'text', text }] } }) } }
    const ctx = makeSourceCtx('source-session', () => chat, () => () => {})
    expect(sourceLanguageOf(ctx, block)).toBe('dsh-ui')
    const dispose = installDomFenceRenderer(ctx, () => {})
    try {
      expect(await waitFor(() => block.hasAttribute('data-genui-rendered'))).toBe(true)
    } finally { dispose() }
  })

  it('restores dsh-ui from ChatSnapshot when DSH shows a generic Code banner', async () => {
    const row = assistantRow('source-genui')
    const block = genericCodeBlock(VALID_SPEC)
    row.append(block)
    document.body.append(row)
    const chat = {
      nodes: {
        get: (key: string) => key === 'source-genui' ? {
          kind: 'assistant-step',
          data: { blocks: [{ kind: 'text', text: `\`\`\`dsh-ui\n${VALID_SPEC}\n\`\`\`` }] },
        } : undefined,
      },
    }
    const sourceCtx = makeSourceCtx('source-session', () => chat, () => () => {})
    expect(sourceLanguageOf(sourceCtx, block)).toBe('dsh-ui')
    const dispose = installDomFenceRenderer(sourceCtx, () => {})
    try {
      expect(await waitFor(() => block.hasAttribute('data-genui-rendered'))).toBe(true)
      expect(await waitFor(() => row.querySelector('.genui-dom-fence')?.textContent?.includes('你好，世界') === true)).toBe(true)
    } finally { dispose() }
  })

  it.each([false, true])('reads source languages across semantic code surfaces when class names change (streaming=%s, #275)', async streaming => {
    const row = assistantRow('semantic-source', streaming)
    const prose = document.createElement('p')
    prose.innerHTML = '说明里提到 <code>dsh-ui</code>，不能隐藏整条消息'
    const aliasSpec = '{"items":[{"type":"text","text":"275 别名内容"}]}'
    const blocks = [
      semanticCodeBlock('print("保持普通代码")', 'python'),
      semanticCodeBlock(VALID_SPEC, 'json'),
      semanticCodeBlock(VALID_SPEC, 'Code block'),
      semanticCodeBlock(aliasSpec, 'Code block'),
    ]
    row.append(prose, ...blocks)
    document.body.append(row)
    const markdown = ['python', 'json', '', 'dsh-ui'].map((language, index) =>
      `\`\`\`${language}\n${blocks[index]!.querySelector('pre')!.textContent}\n\`\`\``).join('\n')
    const chat = { nodes: { get: () => ({ kind: 'assistant-step', data: { blocks: [{ kind: 'text', text: markdown }] } }) } }
    const sourceCtx = makeSourceCtx('semantic-session', () => chat, () => () => {})
    expect(blocks.map(block => sourceLanguageOf(sourceCtx, block))).toEqual(['python', 'json', null, 'dsh-ui'])
    const dispose = installDomFenceRenderer(sourceCtx, () => {})
    try {
      expect(await waitFor(() => row.querySelector('.genui-dom-fence')?.textContent?.includes('275 别名内容') === true)).toBe(true)
      expect(row.querySelectorAll('.genui-dom-fence')).toHaveLength(1)
      expect(blocks[3]!.style.display).toBe('none')
      for (const block of blocks.slice(0, 3)) expect(block.style.display).toBe('')
      expect(prose.isConnected).toBe(true)
      expect(row.style.display).toBe('')
    } finally { dispose() }
    expect(blocks[3]!.style.display).toBe('')
  })

  it('parses each assistant Markdown source once after the opening language is stable', async () => {
    const row = assistantRow('cached-source')
    const block = genericCodeBlock(VALID_SPEC)
    row.append(block)
    document.body.append(row)
    let sourceReads = 0
    const data = Object.defineProperty({}, 'blocks', {
      get: () => {
        sourceReads += 1
        return [{ kind: 'text', text: `\`\`\`dsh-ui\n${VALID_SPEC}\n\`\`\`` }]
      },
    })
    const chat = { nodes: { get: () => ({ kind: 'assistant-step', data }) } }
    const dispose = installDomFenceRenderer(makeSourceCtx('source-session', () => chat, () => () => {}), () => {})
    try {
      expect(await waitFor(() => block.hasAttribute('data-genui-rendered'))).toBe(true)
      await tick(1100)
      expect(sourceReads).toBe(1)
    } finally { dispose() }
  })

  it('keeps rendering when the current session has no ChatSnapshot binding', async () => {
    const row = assistantRow('inactive-source')
    const block = genericCodeBlock(VALID_SPEC)
    row.append(block)
    document.body.append(row)
    const ctx = {
      ...makeModernCtx('inactive-session'),
      get: (name: string) => name === 'uiConversation' ? {
        binding: () => { throw new Error('session is inactive') },
      } : undefined,
    } as unknown as Context
    const dispose = installDomFenceRenderer(ctx, () => {})
    try {
      expect(await waitFor(() => block.hasAttribute('data-genui-rendered'))).toBe(true)
    } finally { dispose() }
  })

  it('retries the ChatSnapshot subscription after an unavailable session binding recovers', async () => {
    let available = false
    let subscriptions = 0
    const ctx = {
      ...makeModernCtx('recovering-session'),
      get: (name: string) => name === 'uiConversation' ? {
        binding: () => {
          if (!available) throw new Error('session is inactive')
          return { target: () => ({
            getSnapshot: () => undefined,
            subscribe: () => {
              subscriptions += 1
              return () => {}
            },
          }) }
        },
      } : undefined,
    } as unknown as Context
    const dispose = installDomFenceRenderer(ctx, () => {})
    try {
      await tick(40)
      expect(subscriptions).toBe(0)
      available = true
      expect(await waitFor(() => subscriptions === 1, 1500)).toBe(true)
    } finally { dispose() }
  })

  it.each([
    ['json', '```json'],
    ['foobar', '```foobar'],
    ['no language', '```'],
  ])('does not treat source %s as GenUI when the DOM is generic', async (_description, openingFence) => {
    const row = assistantRow(`source-other-${_description}`)
    const block = genericCodeBlock(VALID_SPEC)
    row.append(block)
    document.body.append(row)
    const chat = {
      nodes: {
        get: () => ({
          kind: 'assistant-step',
          data: { blocks: [{ kind: 'text', text: `${openingFence}\n${VALID_SPEC}\n\`\`\`` }] },
        }),
      },
    }
    const dispose = installDomFenceRenderer(makeSourceCtx('source-session', () => chat, () => () => {}), () => {})
    try {
      await tick()
      expect(block.hasAttribute('data-genui-rendered')).toBe(false)
      expect(row.querySelector('.genui-dom-fence')).toBeNull()
    } finally { dispose() }
  })

  it('uses the ChatSnapshot subscription when the DOM appears before source data', async () => {
    const row = assistantRow('late-source', true)
    const partial = '{"items":[{"type":"text","content":"hel'
    const block = genericCodeBlock(partial)
    row.append(block)
    document.body.append(row)
    let chat: unknown = { nodes: { get: () => undefined } }
    let update: (() => void) | undefined
    const dispose = installDomFenceRenderer(makeSourceCtx('source-session', () => chat, listener => {
      update = listener
      return () => { update = undefined }
    }), () => {})
    try {
      await tick()
      expect(block.hasAttribute('data-genui-rendered')).toBe(false)
      chat = {
        nodes: {
          get: () => ({ kind: 'assistant-step', data: { blocks: [{ kind: 'text', text: `\`\`\`dsh-ui\n${partial}` }] } }),
        },
      }
      update?.()
      expect(await waitFor(() => block.hasAttribute('data-genui-rendered'))).toBe(true)
      expect(row.querySelector('.genui-dom-fence')).not.toBeNull()
      block.querySelector('code')!.textContent = VALID_SPEC
      chat = {
        nodes: {
          get: () => ({ kind: 'assistant-step', data: { blocks: [{ kind: 'text', text: `\`\`\`dsh-ui\n${VALID_SPEC}\n\`\`\`` }] } }),
        },
      }
      update?.()
      expect(await waitFor(() => row.querySelector('.genui-dom-fence')?.textContent?.includes('你好，世界') === true)).toBe(true)
      expect(row.querySelector('.genui-dom-fence')?.textContent).toContain('你好，世界')
    } finally { dispose() }
  })

  it('resolves source data that arrives before its DOM CodeBlock', async () => {
    const row = assistantRow('source-first')
    const chat = {
      nodes: {
        get: () => ({ kind: 'assistant-step', data: { blocks: [{ kind: 'text', text: `\`\`\`dsh-ui\n${VALID_SPEC}\n\`\`\`` }] } }),
      },
    }
    const dispose = installDomFenceRenderer(makeSourceCtx('source-session', () => chat, () => () => {}), () => {})
    try {
      const block = genericCodeBlock(VALID_SPEC)
      row.append(block)
      document.body.append(row)
      expect(await waitFor(() => block.hasAttribute('data-genui-rendered'))).toBe(true)
      expect(await waitFor(() => row.querySelector('.genui-dom-fence')?.textContent?.includes('你好，世界') === true)).toBe(true)
    } finally { dispose() }
  })

  it('releases the old ChatSnapshot subscription when the viewed session changes', async () => {
    let sessionId = 'session-a'
    const subscriptions: string[] = []
    const releases: string[] = []
    let sessionUpdate: (() => void) | undefined
    const ctx = {
      sessions: {
        list: {
          getSnapshot: () => ({ ids: [sessionId], byId: { [sessionId]: { id: sessionId, retainedBy: { mainView: 1 } } } }),
          subscribe: (listener: () => void) => {
            sessionUpdate = listener
            return () => { sessionUpdate = undefined }
          },
        },
        retainInfo: (id: string) => ({ getSnapshot: () => ({ retainedBy: id === sessionId ? { mainView: 1 } : {} }) }),
      },
      get: (name: string) => name === 'uiConversation' ? {
        binding: (id: string) => ({ target: () => ({
          getSnapshot: () => undefined,
          subscribe: () => {
            subscriptions.push(id)
            return () => { releases.push(id) }
          },
        }) }),
      } : undefined,
    } as unknown as Context
    const dispose = installDomFenceRenderer(ctx, () => {})
    try {
      expect(await waitFor(() => subscriptions.includes('session-a'))).toBe(true)
      sessionId = 'session-b'
      sessionUpdate?.()
      expect(await waitFor(() => subscriptions.includes('session-b'))).toBe(true)
      expect(releases).toContain('session-a')
    } finally { dispose() }
    expect(releases).toContain('session-b')
  })

  it('uses the row fence ordinal and ignores plugin-owned code surfaces', async () => {
    const row = assistantRow('source-ordinal')
    const first = stockCodeBlock('first', 'ts')
    const second = genericCodeBlock(VALID_SPEC)
    const third = genericCodeBlock('third')
    row.append(first, second, third)
    document.body.append(row)
    const chat = {
      nodes: {
        get: () => ({
          kind: 'assistant-step',
          data: { blocks: [{ kind: 'text', text: `\`\`\`ts\nfirst\n\`\`\`\n\`\`\`dsh-ui\n${VALID_SPEC}\n\`\`\`\n\`\`\`json\nthird\n\`\`\`` }] },
        }),
      },
    }
    const sourceCtx = makeSourceCtx('source-session', () => chat, () => () => {})
    expect(sourceLanguageOf(sourceCtx, second)).toBe('dsh-ui')
    expect(sourceLanguageOf(sourceCtx, third)).toBe('json')
    const dispose = installDomFenceRenderer(sourceCtx, () => {})
    try {
      expect(await waitFor(() => second.hasAttribute('data-genui-rendered'))).toBe(true)
      expect(await waitFor(() => row.querySelector('.genui-dom-fence')?.textContent?.includes('你好，世界') === true)).toBe(true)
      expect(first.hasAttribute('data-genui-rendered')).toBe(false)
      expect(third.hasAttribute('data-genui-rendered')).toBe(false)
    } finally { dispose() }
  })

  it('keeps one streaming GenUI mount as source text grows and settles', async () => {
    const row = assistantRow('stream-source', true)
    const partial = '{"items":[{"type":"text","content":"hel'
    const block = genericCodeBlock(partial)
    row.append(block)
    document.body.append(row)
    let blocks = [{ kind: 'text', text: `\`\`\`dsh-ui\n${partial}` }]
    let update: (() => void) | undefined
    const chat = { nodes: { get: () => ({ kind: 'assistant-step', data: { blocks } }) } }
    const dispose = installDomFenceRenderer(makeSourceCtx('source-session', () => chat, listener => {
      update = listener
      return () => { update = undefined }
    }), () => {})
    try {
      expect(await waitFor(() => block.hasAttribute('data-genui-rendered'))).toBe(true)
      const mount = row.querySelector('.genui-dom-fence')
      expect(mount).not.toBeNull()
      block.querySelector('code')!.textContent = VALID_SPEC
      blocks = [{ kind: 'text', text: `\`\`\`dsh-ui\n${VALID_SPEC}\n\`\`\`` }]
      update?.()
      expect(await waitFor(() => mount?.textContent?.includes('你好，世界') === true)).toBe(true)
      row.removeAttribute('data-streaming')
      update?.()
      expect(await waitFor(() => row.querySelector('.genui-dom-fence') === mount)).toBe(true)
    } finally { dispose() }
  })

  it('previews only explicitly labelled settled SVG and restores it on dispose', async () => {
    const raw = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 50"><rect width="50" height="20"/></svg>'
    const row = assistantRow('svg-row', true)
    const block = stockCodeBlock(raw, 'svg')
    const other = stockCodeBlock(raw, 'xml')
    row.append(block, other)
    document.body.appendChild(row)
    const send = vi.fn()
    const dispose = installDomFenceRenderer(makeCtx('svg-session', send), send)
    try {
      await tick()
      expect(block.style.display).not.toBe('none')
      expect(row.querySelector('[data-genui-svg-fence]')).toBeNull()
      row.removeAttribute('data-streaming')
      expect(await waitFor(() => row.querySelector('[data-genui-svg-fence] img') !== null)).toBe(true)
      expect(other.style.display).not.toBe('none')
      const source = [...row.querySelectorAll('button')].find(button => button.textContent === '源码')!
      fireEvent.click(source)
      await tick(100)
      expect(row.querySelectorAll('[data-genui-svg-fence]')).toHaveLength(1)
      expect(row.querySelector('[data-genui-svg-fence] pre')?.textContent).toContain(raw)
      expect(send).not.toHaveBeenCalled()
    } finally { dispose() }
    expect(block.style.display).not.toBe('none')
    expect(row.querySelector('[data-genui-svg-fence]')).toBeNull()
  })

  it('declares its cordis service injects (boot sweep depends on it)', () => {
    // 回归钉：曾丢失 inject 导出 → 宿主 fiber inject waiting 失效 →
    // apply 早于 slots 服务运行 → 整页 "Failed to load plugins"。
    // inputTriggers 刻意不在硬注入列表里：cordis `inject` 是硬激活门控，
    // 原版 DSH 壳不提供该服务 → fiber 永久 waiting、apply 永不执行 →
    // 全部 dsh-ui 围栏静默保持代码块。apply() 体内已用 ctx.get() 可选降级。
    expect([...inject].sort()).toEqual(['sessions', 'slots'])
  })

  it('accepts surrounding whitespace in a language label', async () => {
    const block = stockCodeBlock(VALID_SPEC, '  dsh-ui\n')
    document.body.appendChild(block)
    const send = vi.fn()
    const dispose = installDomFenceRenderer(makeCtx('sess-1', send), send)
    try {
      expect(await waitFor(() => block.hasAttribute('data-genui-rendered'))).toBe(true)
    } finally { dispose() }
  })

  it('diagnoses each rejected known surface once without hiding its prose', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const blocks = [0, 1].map(() => {
      const block = stockCodeBlock(VALID_SPEC, 'dsh-ui')
      const prose = document.createElement('p')
      prose.textContent = 'Keep this answer visible'
      block.appendChild(prose)
      document.body.appendChild(block)
      return block
    })
    const send = vi.fn()
    const dispose = installDomFenceRenderer(makeCtx('sess-1', send), send)
    try {
      await tick(100)
      blocks[0]!.setAttribute('data-update', '1')
      await tick(100)
      const diagnostics = warn.mock.calls.filter(args => String(args[0]).includes('pre=1'))
      expect(diagnostics).toHaveLength(2)
      expect(diagnostics.every(args => String(args[0]).includes('p'))).toBe(true)
      for (const block of blocks) {
        expect(block.style.display).not.toBe('none')
        expect(block.hasAttribute('data-genui-rendered')).toBe(false)
      }
    } finally { dispose() }
  })

  it('renders a settled dsh-ui fence into its own root and hides the stock block', async () => {
    const row = assistantRow('s7')
    const block = stockCodeBlock(VALID_SPEC, 'dsh-ui')
    row.appendChild(block)
    document.body.appendChild(row)
    const send = vi.fn()
    const dispose = installDomFenceRenderer(makeCtx('sess-1', send), send)
    try {
      await tick()
      expect(block.hasAttribute('data-genui-rendered')).toBe(true)
      expect(block.style.display).toBe('none')
      const container = row.querySelector('.genui-dom-fence')
      expect(container).not.toBeNull()
      expect(container!.textContent).toContain('你好，世界')
    } finally {
      dispose()
    }
  })

  it('ignores non-dsh-ui code blocks', async () => {
    const row = assistantRow('s8')
    const ts = stockCodeBlock('const x = 1', 'ts')
    const plain = stockCodeBlock('hello', '')
    row.appendChild(ts)
    row.appendChild(plain)
    document.body.appendChild(row)
    const send = vi.fn()
    const dispose = installDomFenceRenderer(makeCtx('sess-1', send), send)
    try {
      await tick()
      expect(ts.hasAttribute('data-genui-rendered')).toBe(false)
      expect(plain.hasAttribute('data-genui-rendered')).toBe(false)
      expect(ts.style.display).toBe('')
    } finally {
      dispose()
    }
  })

  it('mounts while streaming once a component parses, and re-renders as the body grows', async () => {
    const row = assistantRow('s9', true)
    const block = stockCodeBlock('{"items":[{"type":"text","content":"你好，世界"},{"type":"te', 'dsh-ui')
    row.appendChild(block)
    document.body.appendChild(row)
    const send = vi.fn()
    const dispose = installDomFenceRenderer(makeCtx('sess-1', send), send)
    try {
      await tick()
      // Taken over during streaming: the first finished component renders.
      expect(block.hasAttribute('data-genui-rendered')).toBe(true)
      expect(block.style.display).toBe('none')
      const container = row.querySelector('.genui-dom-fence')
      expect(container).not.toBeNull()
      expect(container!.textContent).toContain('你好，世界')
      const firstReveal = container!.querySelector<HTMLElement>('[class*="reveal"]')!
      fireEvent.animationEnd(firstReveal)
      // The body grows: the second finished component appears without settle.
      block.querySelector('code')!.textContent = '{"items":[{"type":"text","content":"你好，世界"},{"type":"text","content":"第二块"}]}'
      await waitFor(() => row.querySelector('.genui-dom-fence')?.textContent?.includes('第二块') === true)
      expect(row.querySelector('.genui-dom-fence')?.textContent).toContain('第二块')
      const reveals = container!.querySelectorAll<HTMLElement>('[class*="reveal"]')
      expect(reveals[0]).toBe(firstReveal)
      expect(reveals[0]!.style.animation).toBe('none')
      expect(reveals[1]!.style.animation).not.toBe('none')
      // Settling adds durable identity; already visible content must not re-enter.
      row.removeAttribute('data-streaming')
      expect(await waitFor(() => [...container!.querySelectorAll<HTMLElement>('[class*="reveal"]')]
        .every(element => element.style.animation === 'none'))).toBe(true)
      expect(container!.querySelector('[class*="reveal"]')).toBe(firstReveal)
    } finally {
      dispose()
    }
  })

  it('shows a skeleton while the spec is still arriving, then swaps in the real tree', async () => {
    const row = assistantRow('s9b', true)
    const block = stockCodeBlock('{"items":[{"type":"text","content":', 'dsh-ui')
    row.appendChild(block)
    document.body.appendChild(row)
    const send = vi.fn()
    const dispose = installDomFenceRenderer(makeCtx('sess-1', send), send)
    try {
      await tick()
      // v3: half-written JSON is replaced by the skeleton, not left on screen.
      expect(block.hasAttribute('data-genui-rendered')).toBe(true)
      expect(block.style.display).toBe('none')
      const skeleton = row.querySelector('.genui-dom-fence [class*="skeleton"]')
      expect(skeleton).not.toBeNull()
      expect(skeleton!.getAttribute('role')).toBe('status')
      // The component closes: the skeleton is replaced by the real tree.
      block.querySelector('code')!.textContent = '{"items":[{"type":"text","content":"你好，世界"}]}'
      await waitFor(() => row.querySelector('.genui-dom-fence')?.textContent?.includes('你好，世界') === true)
      expect(row.querySelector('.genui-dom-fence [class*="skeleton"]')).toBeNull()
      expect(row.querySelector('.genui-dom-fence')?.textContent).toContain('你好，世界')
    } finally {
      dispose()
    }
  })

  it('restores the raw code block when a skeleton body never parses at settle', async () => {
    const row = assistantRow('s9b2', true)
    const block = stockCodeBlock('{"items":[{"type":"text","content":', 'dsh-ui')
    row.appendChild(block)
    document.body.appendChild(row)
    const send = vi.fn()
    const dispose = installDomFenceRenderer(makeCtx('sess-1', send), send)
    try {
      await tick()
      expect(row.querySelector('.genui-dom-fence [class*="skeleton"]')).not.toBeNull()
      // The reply settles with the body still broken: the skeleton must give
      // the raw block back rather than hiding it forever.
      row.removeAttribute('data-streaming')
      await tick()
      expect(row.querySelector('.genui-dom-fence')).toBeNull()
      expect(block.hasAttribute('data-genui-rendered')).toBe(false)
      expect(block.style.display).toBe('')
    } finally {
      dispose()
    }
  })

  it('never skeletons a streaming JSON fence that is not a GenUI spec', async () => {
    const row = assistantRow('s9b3', true)
    const block = stockCodeBlock('{"name":"配置","value":[1,2,', '')
    row.appendChild(block)
    document.body.appendChild(row)
    const send = vi.fn()
    const dispose = installDomFenceRenderer(makeCtx('sess-1', send), send)
    try {
      await tick()
      expect(row.querySelector('.genui-dom-fence')).toBeNull()
      expect(block.hasAttribute('data-genui-rendered')).toBe(false)
    } finally {
      dispose()
    }
  })

  it('publishes a streaming panel:true fence only after the reply settles', async () => {
    const row = assistantRow('s9c', true)
    const block = stockCodeBlock('{"panel":true,"title":"面板A","items":[{"type":"text","content":"A"}]', 'dsh-ui')
    row.appendChild(block)
    document.body.appendChild(row)
    const send = vi.fn()
    const dispose = installDomFenceRenderer(makeCtx('sess-1', send), send)
    try {
      await tick()
      // Streaming: the block is taken over (hidden, empty root) but the
      // panel store stays untouched — identity-less renders never publish.
      expect(block.hasAttribute('data-genui-rendered')).toBe(true)
      expect(block.style.display).toBe('none')
      expect(row.querySelector('.genui-dom-fence')?.textContent).toBe('')
      expect(getPanelSpec('sess-1')).toBeNull()
      // Settle: the mount gains stable source identity and publishes once.
      row.removeAttribute('data-streaming')
      await tick()
      expect(getPanelSpec('sess-1')?.title).toBe('面板A')
    } finally {
      dispose()
    }
  })

  it('does not infer a language from a streaming body when source data is unavailable', async () => {
    const row = assistantRow('s9e', true)
    const block = stockCodeBlock('{"items":[{"type":"text","content":"你好，世界"}]', '')
    row.appendChild(block)
    document.body.appendChild(row)
    const send = vi.fn()
    const dispose = installDomFenceRenderer(makeCtx('sess-1', send), send)
    try {
      await tick()
      expect(block.hasAttribute('data-genui-rendered')).toBe(false)
      expect(row.querySelector('.genui-dom-fence')).toBeNull()
      const label = block.querySelector('div')
      label!.textContent = 'json'
      row.removeAttribute('data-streaming')
      await tick()
      expect(block.hasAttribute('data-genui-rendered')).toBe(false)
      expect(block.style.display).toBe('')
      expect(row.querySelector('.genui-dom-fence')).toBeNull()
    } finally {
      dispose()
    }
  })

  it('re-applies the surgery when a host re-render wipes the container', async () => {
    const row = assistantRow('s9d', true)
    const block = stockCodeBlock(VALID_SPEC, 'dsh-ui')
    row.appendChild(block)
    document.body.appendChild(row)
    const send = vi.fn()
    const dispose = installDomFenceRenderer(makeCtx('sess-1', send), send)
    try {
      await tick()
      const container = row.querySelector<HTMLElement>('.genui-dom-fence')
      expect(container).not.toBeNull()
      // Simulate a host React re-render dropping the foreign node and
      // resetting the hide during streaming.
      container!.remove()
      block.style.display = ''
      await tick()
      expect(container!.isConnected).toBe(true)
      expect(container!.previousElementSibling).toBe(block)
      expect(block.style.display).toBe('none')
    } finally {
      dispose()
    }
  })

  it('keeps the stock block visible for an unrepairable body', async () => {
    const row = assistantRow('s10')
    const block = stockCodeBlock(BROKEN_SPEC, 'dsh-ui')
    row.appendChild(block)
    document.body.appendChild(row)
    const send = vi.fn()
    const dispose = installDomFenceRenderer(makeCtx('sess-1', send), send)
    try {
      await tick()
      expect(block.hasAttribute('data-genui-rendered')).toBe(false)
      expect(block.style.display).toBe('')
      expect(row.querySelector('.genui-dom-fence')).toBeNull()
    } finally {
      dispose()
    }
  })

  it('shows a visible diagnostic for a settled unrepairable body (issue #158)', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const row = assistantRow('s10-diag')
    const block = stockCodeBlock(BROKEN_SPEC, 'dsh-ui')
    row.appendChild(block)
    document.body.appendChild(row)
    const send = vi.fn()
    const dispose = installDomFenceRenderer(makeCtx('sess-diag', send), send)
    try {
      await tick()
      const alert = row.querySelector('.genui-dom-fence-diagnostic [role="alert"]')
      expect(alert).not.toBeNull()
      expect(alert!.textContent).toContain('dsh-ui')
      // The raw body stays visible: the diagnostic explains, it never replaces.
      expect(block.style.display).toBe('')
      expect(block.textContent).toContain('content')
      // The strip is mounted BEFORE the code block, and repeated sweeps do not
      // duplicate it.
      expect(row.querySelector('.genui-dom-fence-diagnostic')!.nextElementSibling).toBe(block)
      await tick(60)
      expect(row.querySelectorAll('.genui-dom-fence-diagnostic')).toHaveLength(1)
    } finally {
      dispose()
    }
  })

  it('shows the settled schema diagnostic after tier-2 JSON repair', async () => {
    const row = assistantRow('s10-tier2-diag')
    const block = stockCodeBlock(TIER2_SCHEMA_FAILURE, 'dsh-ui')
    row.appendChild(block)
    document.body.appendChild(row)
    const send = vi.fn()
    const dispose = installDomFenceRenderer(makeCtx('sess-tier2-diag', send), send)
    try {
      await tick()
      const alert = row.querySelector('.genui-dom-fence-diagnostic [role="alert"]')
      expect(alert).not.toBeNull()
      expect(alert!.textContent).toContain('label')
      expect(alert!.textContent).not.toContain('解析失败')
    } finally {
      dispose()
    }
  })

  it('keeps the diagnostic off a streaming body (partial JSON is not an error)', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const row = assistantRow('s10-stream', true)
    const block = stockCodeBlock(BROKEN_SPEC, 'dsh-ui')
    row.appendChild(block)
    document.body.appendChild(row)
    const send = vi.fn()
    const dispose = installDomFenceRenderer(makeCtx('sess-stream', send), send)
    try {
      await tick()
      expect(row.querySelector('.genui-dom-fence-diagnostic')).toBeNull()
    } finally {
      dispose()
    }
  })

  it('clears the diagnostic once the body becomes renderable', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const row = assistantRow('s10-fixed')
    const block = stockCodeBlock(BROKEN_SPEC, 'dsh-ui')
    row.appendChild(block)
    document.body.appendChild(row)
    const send = vi.fn()
    const dispose = installDomFenceRenderer(makeCtx('sess-fixed', send), send)
    try {
      await tick()
      expect(row.querySelector('.genui-dom-fence-diagnostic')).not.toBeNull()
      // The host re-renders the settled message with a repaired body.
      block.querySelector('code')!.textContent = VALID_SPEC
      const mounted = await waitFor(() => row.querySelector('[data-genui]') !== null)
      expect(mounted).toBe(true)
      expect(row.querySelector('.genui-dom-fence-diagnostic')).toBeNull()
      expect(block.style.display).toBe('none')
    } finally {
      dispose()
    }
  })

  it('rebuilds the diagnostic when a host re-render wipes its container', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const row = assistantRow('s10-wiped')
    const block = stockCodeBlock(BROKEN_SPEC, 'dsh-ui')
    row.appendChild(block)
    document.body.appendChild(row)
    const send = vi.fn()
    const dispose = installDomFenceRenderer(makeCtx('sess-wiped', send), send)
    try {
      await tick()
      const container = row.querySelector('.genui-dom-fence-diagnostic')!
      container.textContent = ''
      // A mutation in the row drives the pre-paint repair pass.
      row.setAttribute('data-probe', '1')
      const restored = await waitFor(() => row.querySelector('.genui-dom-fence-diagnostic [role="alert"]') !== null)
      expect(restored).toBe(true)
      expect(row.querySelectorAll('.genui-dom-fence-diagnostic')).toHaveLength(1)
    } finally {
      dispose()
    }
  })

  it('drops the diagnostic when the block becomes a non-dsh-ui fence', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const row = assistantRow('s10-relabelled')
    const block = stockCodeBlock(BROKEN_SPEC, 'dsh-ui')
    row.appendChild(block)
    document.body.appendChild(row)
    const send = vi.fn()
    const dispose = installDomFenceRenderer(makeCtx('sess-relabelled', send), send)
    try {
      await tick()
      expect(row.querySelector('.genui-dom-fence-diagnostic')).not.toBeNull()
      block.querySelector('div > div')!.textContent = 'json'
      const gone = await waitFor(() => row.querySelector('.genui-dom-fence-diagnostic') === null)
      expect(gone).toBe(true)
    } finally {
      dispose()
    }
  })

  it('relays component actions through the injected sender', async () => {
    const row = assistantRow('s11')
    const block = stockCodeBlock(BUTTON_SPEC, 'dsh-ui')
    row.appendChild(block)
    document.body.appendChild(row)
    const send = vi.fn()
    const dispose = installDomFenceRenderer(makeCtx('sess-1', send), send)
    try {
      await tick()
      const button = row.querySelector('.genui-dom-fence button')
      expect(button).not.toBeNull()
      fireEvent.click(button!)
      // The action rides the per-action trailing debounce (300ms).
      await tick(400)
      expect(send).toHaveBeenCalledTimes(1)
      const [sessionId, action] = send.mock.calls[0] as [string, string, unknown]
      expect(sessionId).toBe('sess-1')
      expect(action).toBe('refresh')
    } finally {
      dispose()
    }
  })

  it('relays component actions when the host omits list.current', async () => {
    const row = assistantRow('s11-modern')
    const block = stockCodeBlock(BUTTON_SPEC, 'dsh-ui')
    row.appendChild(block)
    document.body.appendChild(row)
    const send = vi.fn()
    const dispose = installDomFenceRenderer(makeModernCtx('sess-modern'), send)
    try {
      await tick()
      fireEvent.click(row.querySelector('.genui-dom-fence button')!)
      await tick(400)
      expect(send).toHaveBeenCalledTimes(1)
      expect(send.mock.calls[0]?.slice(0, 2)).toEqual(['sess-modern', 'refresh'])
    } finally {
      dispose()
    }
  })

  it('publishes a panel:true fence to the panel store without mounting UI', async () => {
    const row = assistantRow('s12')
    const block = stockCodeBlock(PANEL_SPEC, 'dsh-ui')
    row.appendChild(block)
    document.body.appendChild(row)
    const send = vi.fn()
    const dispose = installDomFenceRenderer(makeCtx('sess-1', send), send)
    try {
      await tick()
      expect(block.hasAttribute('data-genui-rendered')).toBe(true)
      expect(block.style.display).toBe('none')
      // The publisher renders nothing: the mounted root is an empty container.
      const container = row.querySelector('.genui-dom-fence')
      expect(container).not.toBeNull()
      expect(container!.textContent).toBe('')
      expect(getPanelSpec('sess-1')?.title).toBe('面板A')
    } finally {
      dispose()
    }
  })

  it('publishes a panel:true fence when the host omits list.current', async () => {
    const row = assistantRow('s12-modern')
    const block = stockCodeBlock(PANEL_SPEC, 'dsh-ui')
    row.appendChild(block)
    document.body.appendChild(row)
    const send = vi.fn()
    const dispose = installDomFenceRenderer(makeModernCtx('sess-modern-panel'), send)
    try {
      await tick()
      expect(getPanelSpec('sess-modern-panel')?.title).toBe('面板A')
    } finally {
      dispose()
      clearSessionPanel('sess-modern-panel')
    }
  })

  it('warns once when an action has no resolvable session', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const row = assistantRow('s12-missing')
    const block = stockCodeBlock(BUTTON_SPEC, 'dsh-ui')
    row.appendChild(block)
    document.body.appendChild(row)
    const send = vi.fn()
    const dispose = installDomFenceRenderer(makeCtx(undefined, send), send)
    try {
      await tick()
      const button = row.querySelector('.genui-dom-fence button')!
      fireEvent.click(button)
      await tick(400)
      fireEvent.click(button)
      await tick(400)
      expect(send).not.toHaveBeenCalled()
      expect(warn.mock.calls.filter(([message]) => String(message).includes('cannot resolve the viewed session'))).toHaveLength(1)
    } finally {
      dispose()
    }
  })

  it('unmounts and restores the stock block when the row leaves the DOM', async () => {
    const row = assistantRow('s13')
    const block = stockCodeBlock(VALID_SPEC, 'dsh-ui')
    row.appendChild(block)
    document.body.appendChild(row)
    const send = vi.fn()
    const dispose = installDomFenceRenderer(makeCtx('sess-1', send), send)
    try {
      await tick()
      expect(block.hasAttribute('data-genui-rendered')).toBe(true)
      row.remove()
      await tick()
      expect(block.hasAttribute('data-genui-rendered')).toBe(false)
      expect(block.style.display).toBe('')
      expect(block.isConnected).toBe(false)
    } finally {
      dispose()
    }
  })

  it('skips fences without a current session (renders with no persistence)', async () => {
    const row = assistantRow('s14')
    const block = stockCodeBlock(VALID_SPEC, 'dsh-ui')
    row.appendChild(block)
    document.body.appendChild(row)
    const send = vi.fn()
    const dispose = installDomFenceRenderer(makeCtx(undefined, send), send)
    try {
      await tick()
      expect(block.hasAttribute('data-genui-rendered')).toBe(true)
      expect(row.querySelector('.genui-dom-fence')?.textContent).toContain('你好，世界')
    } finally {
      dispose()
    }
  })
})

describe('anchor-less rows (Safari fallback render path)', () => {
  // 回归钉 #1: Safari 宿主渲染消息行时省略 data-chat-anchor-key（该属性是
  // React key 派生值，key 为 undefined 时 React 直接不渲染属性）→ rowOf 落空
  // → DOM 通道静默放弃所有围栏。降级链必须兜住：flow 行属性 → 代码块自身。
  it('renders a settled dsh-ui fence when the row lacks data-chat-anchor-key', async () => {
    const row = document.createElement('div')
    row.setAttribute('data-chat-flow-kind', 'assistant-step')
    const block = stockCodeBlock(VALID_SPEC, 'dsh-ui')
    row.appendChild(block)
    document.body.appendChild(row)
    const send = vi.fn()
    const dispose = installDomFenceRenderer(makeCtx('sess-safari-1', send), send)
    try {
      await tick()
      expect(block.hasAttribute('data-genui-rendered')).toBe(true)
      expect(block.style.display).toBe('none')
      expect(row.querySelector('.genui-dom-fence')?.textContent).toContain('你好，世界')
    } finally {
      dispose()
    }
  })

  it('renders a fence with no owning row at all (block directly in the body)', async () => {
    const block = stockCodeBlock(VALID_SPEC, 'dsh-ui')
    document.body.appendChild(block)
    const send = vi.fn()
    const dispose = installDomFenceRenderer(makeCtx('sess-safari-2', send), send)
    try {
      await tick()
      expect(block.hasAttribute('data-genui-rendered')).toBe(true)
      expect(block.style.display).toBe('none')
      expect(document.querySelector('.genui-dom-fence')?.textContent).toContain('你好，世界')
    } finally {
      dispose()
    }
  })

  it('assigns distinct fallback identities to sibling fences in an anchor-less row', async () => {
    // 两个 panel:true 围栏在同一无锚点行内不得折叠成同一个 dom:unknown:N
    // source：后一个 fence 的 replace 应赢得 fold（证明是两个不同 source），
    // 而不是被当作第一个的幂等重放丢弃（那样快照会停在「面板A」）。
    const row = document.createElement('div')
    row.setAttribute('data-chat-flow-kind', 'assistant-step')
    const first = stockCodeBlock('{"panel":true,"title":"面板A","items":[{"type":"text","content":"A"}]}', 'dsh-ui')
    const second = stockCodeBlock('{"panel":true,"title":"面板B","items":[{"type":"text","content":"B"}]}', 'dsh-ui')
    row.appendChild(first)
    row.appendChild(second)
    document.body.appendChild(row)
    const send = vi.fn()
    const dispose = installDomFenceRenderer(makeCtx('sess-safari-3', send), send)
    try {
      await waitFor(() => getPanelSpec('sess-safari-3')?.title === '面板B')
      expect(getPanelSpec('sess-safari-3')?.title).toBe('面板B')
    } finally {
      dispose()
    }
  })

  it('assigns distinct fallback identities to fences in separate anchor-less rows', async () => {
    const firstRow = document.createElement('div')
    firstRow.setAttribute('data-chat-flow-kind', 'assistant-step')
    firstRow.appendChild(stockCodeBlock('{"panel":true,"title":"面板A","items":[{"type":"text","content":"A"}]}', 'dsh-ui'))
    const secondRow = document.createElement('div')
    secondRow.setAttribute('data-chat-flow-kind', 'assistant-step')
    secondRow.appendChild(stockCodeBlock('{"panel":true,"title":"面板B","items":[{"type":"text","content":"B"}]}', 'dsh-ui'))
    document.body.append(firstRow, secondRow)
    const send = vi.fn()
    const dispose = installDomFenceRenderer(makeCtx('sess-safari-6', send), send)
    try {
      await waitFor(() => getPanelSpec('sess-safari-6')?.title === '面板B')
      expect(getPanelSpec('sess-safari-6')?.title).toBe('面板B')
    } finally {
      dispose()
    }
  })

  it('warns once when the row anchor is missing, and stays silent for anchored rows', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const anchored = assistantRow('s15')
    const anchoredBlock = stockCodeBlock(VALID_SPEC, 'dsh-ui')
    anchored.appendChild(anchoredBlock)
    document.body.appendChild(anchored)
    const bare = document.createElement('div')
    const bareBlock = stockCodeBlock(VALID_SPEC, 'dsh-ui')
    bare.appendChild(bareBlock)
    document.body.appendChild(bare)
    const send = vi.fn()
    const dispose = installDomFenceRenderer(makeCtx('sess-safari-4', send), send)
    try {
      await tick()
      await tick()
      const calls = warn.mock.calls.filter(([m]) => String(m).includes('[dsh-genui]'))
      // 恰好一条诊断：只有无锚点块；锚点块跨多轮 sweep 也不得告警。
      expect(calls).toHaveLength(1)
      expect(String(calls[0]![0])).toContain('data-chat-anchor-key')
      // 两个围栏都照常渲染（降级不丢内容）。
      expect(anchoredBlock.hasAttribute('data-genui-rendered')).toBe(true)
      expect(bareBlock.hasAttribute('data-genui-rendered')).toBe(true)
    } finally {
      dispose()
      warn.mockRestore()
    }
  })

  it('warns once for a settled unrepairable body', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const row = assistantRow('s16')
    const block = stockCodeBlock(BROKEN_SPEC, 'dsh-ui')
    row.appendChild(block)
    document.body.appendChild(row)
    const send = vi.fn()
    const dispose = installDomFenceRenderer(makeCtx('sess-safari-5', send), send)
    try {
      await tick()
      await tick()
      const calls = warn.mock.calls.filter(([m]) => String(m).includes('[dsh-genui]'))
      expect(calls).toHaveLength(1)
      expect(String(calls[0]![0])).toContain('does not parse')
      expect(block.hasAttribute('data-genui-rendered')).toBe(false)
    } finally {
      dispose()
      warn.mockRestore()
    }
  })
})

describe('persisted replay barrier across page refresh (issue #4)', () => {
  // 回归钉 #4: 宿主 anchor key 是 `<kindlen>:<kind><id>`，assistant step 的
  // id 是 `<turn>:<step>`（如 `14:assistant-step3:0`）。旧实现取 key 里第一个
  // 数字 = kind 长度常量 → 所有消息的 order[0] 相同 → 刷新后 replayBarrier
  // (= 持久化 maxSeenSeq = 该常量) 拒绝一切新 panel 围栏，dock 冻结且零日志。
  // 修复：order[0] 改为 turn*1000+step（随消息顺序严格单调），刷新后新消息
  // 的 turn 必然大于持久化屏障 → 正常更新。
  const PANEL = (title: string, content: string) =>
    `{"panel":true,"title":"${title}","items":[{"type":"text","content":"${content}"}]}`

  it('lets a new-turn panel fence update the dock after a refresh', async () => {
    const send = vi.fn()

    // ── 页面 1：turn 2 与 turn 3 的两个 panel 围栏（宿主真实 key 格式）──
    const row2 = assistantRow('14:assistant-step2:0')
    const blockA = stockCodeBlock(PANEL('面板A', 'A'), 'dsh-ui')
    row2.appendChild(blockA)
    document.body.appendChild(row2)
    const row3 = assistantRow('14:assistant-step3:0')
    const blockB = stockCodeBlock(PANEL('面板B', 'B'), 'dsh-ui')
    row3.appendChild(blockB)
    document.body.appendChild(row3)
    let dispose = installDomFenceRenderer(makeCtx('sess-refresh', send), send)
    try {
      // Takeover is frame-budgeted: wait for the state, not a 40 ms deadline
      // that can expire while other test workers occupy the event loop.
      expect(await waitFor(() => getPanelSpec('sess-refresh')?.title === '面板B')).toBe(true)

      // ── 刷新：内存态清空（localStorage 存活），新页面重装渲染器 ──
      dispose()
      clearSessionPanel('sess-refresh')
      document.body.innerHTML = ''
      dispose = installDomFenceRenderer(makeCtx('sess-refresh', send), send)
      await tick()

      // 历史重放（同一 DOM 重建）：被持久化屏障杀死，dock 保持面板B
      document.body.appendChild(row2)
      document.body.appendChild(row3)
      await tick()
      expect(getPanelSpec('sess-refresh')?.title).toBe('面板B')

      // ── 新消息（turn 4）：order[0]=4000 > 屏障 3000 → dock 必须更新 ──
      const row4 = assistantRow('14:assistant-step4:0')
      const blockC = stockCodeBlock(PANEL('面板C', 'C'), 'dsh-ui')
      row4.appendChild(blockC)
      document.body.appendChild(row4)
      expect(await waitFor(() => getPanelSpec('sess-refresh')?.title === '面板C')).toBe(true)
    } finally {
      dispose()
    }
  })

  it('keeps per-step monotonicity within one turn (later step wins)', async () => {
    // 同一 turn 内的多步：step 必须参与 seq，后一步的围栏覆盖前一步。
    const send = vi.fn()
    const rowA = assistantRow('14:assistant-step5:0')
    const blockA = stockCodeBlock(PANEL('面板甲', '甲'), 'dsh-ui')
    rowA.appendChild(blockA)
    document.body.appendChild(rowA)
    const rowB = assistantRow('14:assistant-step5:1')
    const blockB = stockCodeBlock(PANEL('面板乙', '乙'), 'dsh-ui')
    rowB.appendChild(blockB)
    document.body.appendChild(rowB)
    const dispose = installDomFenceRenderer(makeCtx('sess-refresh-step', send), send)
    try {
      await tick()
      expect(getPanelSpec('sess-refresh-step')?.title).toBe('面板乙')
    } finally {
      dispose()
    }
  })
})

describe('multi-surface discovery across host DOM shapes (issue #6)', () => {
  // 回归钉 #6: 宿主 DOM 的围栏表面并非只有 `.md-code-block`——deepsuite 风格
  // 渲染栈输出 `.code-block` / `.code-block-small`，语言标签是 span 而非 div，
  // 正文还可能被 content div 包裹。旧实现（单一选择器 + 只认 div 标签）在
  // 这类宿主上完全找不到围栏 → 静默保持代码块、控制台零报错。新实现按
  // label+pre 结构兜底识别，任何表面形态都能渲染。

  it('takes over a deepsuite-style .code-block surface (span label, wrapped body)', async () => {
    const row = assistantRow('s20')
    const block = deepsuiteCodeBlock(VALID_SPEC, 'dsh-ui')
    row.appendChild(block)
    document.body.appendChild(row)
    const send = vi.fn()
    const dispose = installDomFenceRenderer(makeCtx('sess-6-1', send), send)
    try {
      await tick()
      expect(block.hasAttribute('data-genui-rendered')).toBe(true)
      expect(block.style.display).toBe('none')
      expect(row.querySelector('.genui-dom-fence')?.textContent).toContain('你好，世界')
    } finally {
      dispose()
    }
  })

  it('takes over a .code-block-small surface', async () => {
    const row = assistantRow('s21')
    const block = deepsuiteCodeBlock(VALID_SPEC, 'dsh-ui', 'code-block-small')
    row.appendChild(block)
    document.body.appendChild(row)
    const send = vi.fn()
    const dispose = installDomFenceRenderer(makeCtx('sess-6-2', send), send)
    try {
      await tick()
      expect(block.hasAttribute('data-genui-rendered')).toBe(true)
      expect(row.querySelector('.genui-dom-fence')?.textContent).toContain('你好，世界')
    } finally {
      dispose()
    }
  })

  it('structural backstop: an unlisted surface class renders via label+pre, warning once', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const row = assistantRow('s22')
    const block = deepsuiteCodeBlock(VALID_SPEC, 'dsh-ui', 'host-fence-v9')
    row.appendChild(block)
    document.body.appendChild(row)
    const send = vi.fn()
    const dispose = installDomFenceRenderer(makeCtx('sess-6-3', send), send)
    try {
      await tick()
      await tick()
      expect(block.hasAttribute('data-genui-rendered')).toBe(true)
      expect(row.querySelector('.genui-dom-fence')?.textContent).toContain('你好，世界')
      // 漂移诊断恰好一条（跨多轮 sweep 不刷屏），且不再有「找不到围栏」式静默。
      const calls = warn.mock.calls.filter(([m]) => String(m).includes('围栏表面类名未被已知选择器命中'))
      expect(calls).toHaveLength(1)
    } finally {
      dispose()
      warn.mockRestore()
    }
  })

  it('never self-identifies through code that literally contains the text dsh-ui', async () => {
    // 代码体里出现 `dsh-ui` 字面量（如文档示例）不得让 json/ts 围栏误判为
    // dsh-ui：标签检查只认正文之外的叶子元素。
    const row = assistantRow('s23')
    const block = stockCodeBlock('{"items":[{"type":"text","content":"用 dsh-ui 围栏渲染"}]}', 'json')
    row.appendChild(block)
    document.body.appendChild(row)
    const send = vi.fn()
    const dispose = installDomFenceRenderer(makeCtx('sess-6-4', send), send)
    try {
      await tick()
      expect(block.hasAttribute('data-genui-rendered')).toBe(false)
      expect(block.style.display).toBe('')
      expect(row.querySelector('.genui-dom-fence')).toBeNull()
    } finally {
      dispose()
    }
  })

  it('only the outermost element of a nested modifier surface is taken over', async () => {
    // 宿主把 `code-block-small` 作为 `code-block` 的修饰子元素时，围栏只能
    // 接管一次（外层），不得把内外两层当两个围栏重复渲染。
    const row = assistantRow('s24')
    const outer = deepsuiteCodeBlock(VALID_SPEC, 'dsh-ui', 'code-block')
    const inner = document.createElement('div')
    inner.className = 'code-block-small'
    inner.textContent = 'modifier'
    outer.appendChild(inner)
    row.appendChild(outer)
    document.body.appendChild(row)
    const send = vi.fn()
    const dispose = installDomFenceRenderer(makeCtx('sess-6-5', send), send)
    try {
      await tick()
      expect(outer.hasAttribute('data-genui-rendered')).toBe(true)
      expect(inner.hasAttribute('data-genui-rendered')).toBe(false)
      expect(outer.style.display).toBe('none')
      // 只挂了一个 genui 容器：内外层没有被当成两个围栏。
      expect(row.querySelectorAll('.genui-dom-fence')).toHaveLength(1)
      expect(row.querySelector('.genui-dom-fence')?.textContent).toContain('你好，世界')
    } finally {
      dispose()
    }
  })

  it('renders both fences when two .code-block surfaces sit side by side in one row', async () => {
    // 两个独立 deepsuite 围栏在同一行：不得被嵌套去重误伤，各自渲染且身份不折叠。
    const row = assistantRow('s25')
    const first = deepsuiteCodeBlock('{"panel":true,"title":"面板甲","items":[{"type":"text","content":"甲"}]}', 'dsh-ui')
    const second = deepsuiteCodeBlock('{"panel":true,"title":"面板乙","items":[{"type":"text","content":"乙"}]}', 'dsh-ui')
    row.appendChild(first)
    row.appendChild(second)
    document.body.appendChild(row)
    const send = vi.fn()
    const dispose = installDomFenceRenderer(makeCtx('sess-6-6', send), send)
    try {
      await tick()
      expect(first.hasAttribute('data-genui-rendered')).toBe(true)
      expect(second.hasAttribute('data-genui-rendered')).toBe(true)
      expect(getPanelSpec('sess-6-6')?.title).toBe('面板乙')
    } finally {
      dispose()
    }
  })

  it('streaming takeover works on a deepsuite surface with an explicit language', async () => {
    // 两类宿主代码表面都按明确的 dsh-ui language 进入流式渲染。
    const row = assistantRow('s26', true)
    const block = deepsuiteCodeBlock('{"items":[{"type":"text","content":"你好，世界"},{"type":"te', 'dsh-ui')
    row.appendChild(block)
    document.body.appendChild(row)
    const send = vi.fn()
    const dispose = installDomFenceRenderer(makeCtx('sess-6-7', send), send)
    try {
      await tick()
      // 流式：明确的 dsh-ui language 使围栏立即进入渲染流程。
      expect(block.hasAttribute('data-genui-rendered')).toBe(true)
      expect(row.querySelector('.genui-dom-fence')?.textContent).toContain('你好，世界')
      // 正文继续增长 → 实时重渲染。
      block.querySelector('code')!.textContent = '{"items":[{"type":"text","content":"你好，世界"},{"type":"text","content":"第二块"}]}'
      await waitFor(() => row.querySelector('.genui-dom-fence')?.textContent?.includes('第二块') === true)
      expect(row.querySelector('.genui-dom-fence')?.textContent).toContain('第二块')
      // settled 后保留稳定身份。
      row.removeAttribute('data-streaming')
      await tick()
      expect(block.hasAttribute('data-genui-rendered')).toBe(true)
      expect(row.querySelector('.genui-dom-fence')?.textContent).toContain('你好，世界')
    } finally {
      dispose()
    }
  })
})

describe('shared markdown root with mixed code blocks (issue #13)', () => {
  // 回归钉 #13: 同一消息容器里 dsh-ui 围栏和 python/ts/bash 等普通代码块
  // 共存时，结构兜底从普通代码块的 <pre> 向上回溯，越过它自己的
  // .md-code-block 把共享的 .markdown 根容器误判为「dsh-ui 围栏」→ 整条消息
  // display:none，python 代码块被吞掉。兜底必须跳过已知表面的 <pre>，且
  // 标签判定不得认领嵌套代码块的 banner。

  /** Shared markdown root: the host renders one `.markdown` wrapper around
   * every code block of a message. */
  function markdownRoot(): HTMLElement {
    const root = document.createElement('div')
    root.className = 'markdown'
    return root
  }

  it('renders the dsh-ui fence and keeps a sibling python block untouched', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const row = assistantRow('s30')
    const root = markdownRoot()
    const genui = stockCodeBlock(VALID_SPEC, 'dsh-ui')
    const python = stockCodeBlock('@dataclass\nclass LineSegment:\n    points: list', 'python')
    root.appendChild(genui)
    root.appendChild(python)
    row.appendChild(root)
    document.body.appendChild(row)
    const send = vi.fn()
    const dispose = installDomFenceRenderer(makeCtx('sess-13-1', send), send)
    try {
      await tick()
      await tick()
      // dsh-ui 围栏正常接管；python 块与共享根容器都不许被隐藏或接管。
      expect(genui.hasAttribute('data-genui-rendered')).toBe(true)
      expect(genui.style.display).toBe('none')
      expect(python.hasAttribute('data-genui-rendered')).toBe(false)
      expect(python.style.display).toBe('')
      expect(python.textContent).toContain('LineSegment')
      expect(root.style.display).toBe('')
      // 恰好一个 genui 容器，且挂在 dsh-ui 块之后，而不是整条消息之后。
      expect(row.querySelectorAll('.genui-dom-fence')).toHaveLength(1)
      expect(root.querySelectorAll('.genui-dom-fence')).toHaveLength(1)
      const container = row.querySelector('.genui-dom-fence')
      expect(container?.previousElementSibling).toBe(genui)
      expect(container!.textContent).toContain('你好，世界')
      // 不该出现「未知表面类名」漂移告警：两个表面都是已知选择器命中的。
      const drift = warn.mock.calls.filter(([m]) => String(m).includes('围栏表面类名未被已知选择器命中'))
      expect(drift).toHaveLength(0)
    } finally {
      dispose()
      warn.mockRestore()
    }
  })

  it('renders the dsh-ui fence when the shared root contains TWO dsh-ui blocks', async () => {
    const row = assistantRow('s31')
    const root = markdownRoot()
    const first = stockCodeBlock(PANEL_SPEC, 'dsh-ui')
    const second = stockCodeBlock('{"panel":true,"title":"面板B","items":[{"type":"text","content":"B"}]}', 'dsh-ui')
    root.appendChild(first)
    root.appendChild(second)
    row.appendChild(root)
    document.body.appendChild(row)
    const send = vi.fn()
    const dispose = installDomFenceRenderer(makeCtx('sess-13-2', send), send)
    try {
      await tick()
      // 两个 dsh-ui 块各自接管；面板 fold 走各自的 source，后者赢得 dock。
      expect(first.hasAttribute('data-genui-rendered')).toBe(true)
      expect(second.hasAttribute('data-genui-rendered')).toBe(true)
      expect(root.style.display).toBe('')
      expect(root.querySelectorAll('.genui-dom-fence')).toHaveLength(2)
      expect(getPanelSpec('sess-13-2')?.title).toBe('面板B')
    } finally {
      dispose()
    }
  })

  it('keeps the structural backstop working for an unknown surface beside a known python block', async () => {
    // 加固不能把结构兜底一并误杀：未知类名表面的 <pre> 没有已知祖先，仍要
    // 通过 label+pre 兜底被发现；旁边已知类名的 python 块继续被忽略。
    const row = assistantRow('s32')
    const root = markdownRoot()
    const unknown = deepsuiteCodeBlock(VALID_SPEC, 'dsh-ui', 'host-fence-v99')
    const python = stockCodeBlock('print("hello")', 'python')
    root.appendChild(unknown)
    root.appendChild(python)
    row.appendChild(root)
    document.body.appendChild(row)
    const send = vi.fn()
    const dispose = installDomFenceRenderer(makeCtx('sess-13-3', send), send)
    try {
      await tick()
      expect(unknown.hasAttribute('data-genui-rendered')).toBe(true)
      expect(unknown.style.display).toBe('none')
      expect(python.hasAttribute('data-genui-rendered')).toBe(false)
      expect(python.style.display).toBe('')
      expect(root.style.display).toBe('')
      expect(root.querySelectorAll('.genui-dom-fence')).toHaveLength(1)
    } finally {
      dispose()
    }
  })
})

describe('final-answer blank-out hardening (issue #19)', () => {
  // 回归钉 #19: 含 dsh-ui 围栏的最终回答偶发整条不显示（Timeline 正常、刷新
  // 恢复）。DOM 通道的两处失败模式都会造成「原始块被隐藏 + 替代组件缺失」：
  // ① 先 display:none 后挂载，挂载失败时原始围栏已被隐藏；
  // ② 结构兜底把「标签 dsh-ui + 含 <pre>」的消息级容器当成围栏表面，整条
  // 消息（含正文段落）被 display:none。修复：先挂载成功再隐藏、失败保留原
  // 始代码块；候选表面必须是「banner + 单一代码体」，消息容器直接跳过并告警。

  it('refuses to take over a message-level container that labels dsh-ui (prose stays visible)', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const row = assistantRow('s40')
    // A host render shape where the banner label, prose and the fence body
    // share one message-level container: hiding it would blank the answer.
    const root = document.createElement('div')
    root.className = 'host-message-body'
    const label = document.createElement('div')
    label.textContent = 'dsh-ui'
    const prose = document.createElement('p')
    prose.textContent = '这段正文必须在任何情况下可见'
    const pre = document.createElement('pre')
    const code = document.createElement('code')
    code.textContent = VALID_SPEC
    pre.appendChild(code)
    root.append(label, prose, pre)
    row.appendChild(root)
    document.body.appendChild(row)
    const send = vi.fn()
    const dispose = installDomFenceRenderer(makeCtx('sess-19-1', send), send)
    try {
      await tick()
      await tick()
      // The message container is never hidden or taken over; the prose and
      // the raw fence stay visible instead of the whole answer going blank.
      expect(root.style.display).toBe('')
      expect(root.hasAttribute('data-genui-rendered')).toBe(false)
      expect(prose.isConnected).toBe(true)
      expect(pre.isConnected).toBe(true)
      expect(row.querySelector('.genui-dom-fence')).toBeNull()
      // 恰好一条 issue #19 防御诊断，跨 sweep 不刷屏。
      const calls = warn.mock.calls.filter(([m]) => String(m).includes('疑似消息容器'))
      expect(calls).toHaveLength(1)
    } finally {
      dispose()
      warn.mockRestore()
    }
  })

  it('refuses a surface-class element that is actually a message container', async () => {
    const row = assistantRow('s41')
    const root = document.createElement('div')
    root.className = 'md-code-block'
    const label = document.createElement('div')
    label.textContent = 'dsh-ui'
    const prose = document.createElement('p')
    prose.textContent = '正文'
    const pre = document.createElement('pre')
    pre.textContent = VALID_SPEC
    root.append(label, prose, pre)
    row.appendChild(root)
    document.body.appendChild(row)
    const send = vi.fn()
    const dispose = installDomFenceRenderer(makeCtx('sess-19-2', send), send)
    try {
      await tick()
      expect(root.hasAttribute('data-genui-rendered')).toBe(false)
      expect(root.style.display).toBe('')
      expect(row.querySelector('.genui-dom-fence')).toBeNull()
    } finally {
      dispose()
    }
  })

  it('preserves input and pending actions when the host wipes a streaming container', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    const row = assistantRow('s42', true)
    const block = stockCodeBlock(JSON.stringify({ items: [
      { type: 'input', id: 'name', label: '姓名' },
      { type: 'button', label: '确认', action: 'confirm' },
    ] }), 'dsh-ui')
    row.appendChild(block)
    document.body.appendChild(row)
    const send = vi.fn()
    const dispose = installDomFenceRenderer(makeCtx('sess-19-3', send), send)
    try {
      await tick()
      const container = row.querySelector<HTMLElement>('.genui-dom-fence')
      expect(container).not.toBeNull()
      const input = container!.querySelector('input')!
      fireEvent.change(input, { target: { value: 'typing' } })
      fireEvent.click(container!.querySelector('button')!)
      // Host re-render wipes the foreign container's children but keeps the
      // node: the stock block must not stay hidden behind an empty box.
      container!.replaceChildren()
      await tick()
      expect(block.style.display).toBe('none')
      expect(row.querySelector('.genui-dom-fence')).toBe(container)
      expect(container!.querySelector('input')).toBe(input)
      expect(input.value).toBe('typing')
      expect(container!.previousElementSibling).toBe(block)
      expect(await waitFor(() => send.mock.calls.length === 1)).toBe(true)
      await tick(350)
      expect(send).toHaveBeenCalledTimes(1)
    } finally {
      dispose()
      err.mockRestore()
    }
  })

  it('removes the orphaned replacement container when the host replaces the stock block', async () => {
    const row = assistantRow('s43')
    const block = stockCodeBlock(VALID_SPEC, 'dsh-ui')
    row.appendChild(block)
    document.body.appendChild(row)
    const send = vi.fn()
    const dispose = installDomFenceRenderer(makeCtx('sess-19-4', send), send)
    try {
      await tick()
      expect(row.querySelector('.genui-dom-fence')).not.toBeNull()
      // The host swaps the message node out from under us but our foreign
      // container survives as an orphan: it must be removed immediately.
      block.remove()
      await tick()
      expect(row.querySelector('.genui-dom-fence')).toBeNull()
    } finally {
      dispose()
    }
  })

  it('keeps the stock block visible when the React root fails to mount (issue #19)', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    setDomRootFactory(() => {
      throw new Error('synthetic root failure')
    })
    const row = assistantRow('s44')
    const block = stockCodeBlock(VALID_SPEC, 'dsh-ui')
    row.appendChild(block)
    document.body.appendChild(row)
    const send = vi.fn()
    const dispose = installDomFenceRenderer(makeCtx('sess-19-5', send), send)
    try {
      await tick()
      // Mount-then-hide: the takeover failed BEFORE the block was hidden, so
      // the final answer keeps its raw code block instead of going blank.
      expect(block.style.display).toBe('')
      expect(block.hasAttribute('data-genui-rendered')).toBe(false)
      expect(row.querySelector('.genui-dom-fence')).toBeNull()
      const calls = warn.mock.calls.filter(([m]) => String(m).includes('keeping the stock code block'))
      expect(calls).toHaveLength(1)
    } finally {
      dispose()
      setDomRootFactory(createRoot)
      warn.mockRestore()
    }
  })
})

describe('incremental discovery (scan budget, dedupe, source rescan)', () => {
  it('rechecks a waiting source candidate before hiding a changed message container', async () => {
    const row = assistantRow('source-retry-changed', true)
    const block = genericCodeBlock(VALID_SPEC)
    row.append(block)
    document.body.append(row)
    const chat = { nodes: { get: () => undefined } }
    let update: (() => void) | undefined
    const dispose = installDomFenceRenderer(makeSourceCtx('source-retry-session', () => chat, listener => {
      update = listener
      return () => { update = undefined }
    }), () => {})
    try {
      await tick()
      expect(block.hasAttribute('data-genui-rendered')).toBe(false)
      const prose = document.createElement('p')
      prose.textContent = 'Keep the rest of this answer visible'
      block.append(prose)
      row.removeAttribute('data-streaming')
      await tick()
      expect(block.hasAttribute('data-genui-rendered')).toBe(false)
      // Only the source notification requeues the earlier candidate. Missing
      // source data must not let the settled generic fallback hide the prose.
      expect(update).toBeTypeOf('function')
      update!()
      await tick(120)
      expect(block.style.display).toBe('')
      expect(block.hasAttribute('data-genui-rendered')).toBe(false)
      expect(prose.isConnected).toBe(true)
      expect(row.querySelector('.genui-dom-fence')).toBeNull()
      // Rejection must not poison future valid discovery.
      prose.remove()
      block.querySelector('code')!.firstChild!.textContent = VALID_SPEC + ' '
      expect(await waitFor(() => block.hasAttribute('data-genui-rendered'))).toBe(true)
    } finally { dispose() }
  })

  it.each(['surface', 'tag-text'] as const)('rechecks a queued %s after yielding to another frame', async kind => {
    const row = assistantRow(`queued-${kind}`, true)
    const pending = kind === 'surface'
      ? stockCodeBlock(VALID_SPEC, 'dsh-ui')
      : document.createElement('span')
    if (kind === 'tag-text') pending.textContent = `<dsh-ui>${VALID_SPEC}</dsh-ui>`
    // Startup discovery prioritizes the tail, leaving the first candidate
    // queued after the first takeover uses the cooperative frame budget.
    const first = kind === 'surface'
      ? stockCodeBlock(VALID_SPEC, 'dsh-ui')
      : document.createElement('span')
    if (kind === 'tag-text') first.textContent = `<dsh-ui>${VALID_SPEC}</dsh-ui>`
    row.append(pending, first)
    document.body.append(row)
    const fakeRoot = { render: vi.fn(), unmount: vi.fn() }
    setDomRootFactory(() => fakeRoot as unknown as ReturnType<typeof createRoot>)
    let fakeNow = 0
    const nowSpy = vi.spyOn(performance, 'now').mockImplementation(() => (fakeNow += 5))
    let dispose: (() => void) | undefined
    try {
      dispose = installDomFenceRenderer(makeModernCtx('queued-session'), () => {})
      expect(first.hasAttribute('data-genui-rendered')).toBe(true)
      expect(pending.hasAttribute('data-genui-rendered')).toBe(false)
      if (kind === 'surface') {
        const prose = document.createElement('p')
        prose.textContent = 'Keep this prose visible'
        pending.append(prose)
      } else {
        const reasoning = document.createElement('div')
        reasoning.setAttribute('data-chat-group-part', 'reasoning')
        row.append(reasoning)
        reasoning.append(pending)
      }
      await tick(160)
      expect(pending.style.display).toBe('')
      expect(pending.hasAttribute('data-genui-rendered')).toBe(false)
      expect(row.querySelectorAll('.genui-dom-fence')).toHaveLength(1)
      // A valid fence renders while the assistant is still streaming.
      expect(row.hasAttribute('data-streaming')).toBe(true)
      expect(first.style.display).toBe('none')
    } finally {
      dispose?.()
      nowSpy.mockRestore()
      setDomRootFactory(createRoot)
    }
  })

  it('mounts a fence that arrives after install through the mutation path', async () => {
    const row = assistantRow('inc-late')
    const first = stockCodeBlock(VALID_SPEC, 'dsh-ui')
    row.append(first)
    document.body.append(row)
    const send = vi.fn()
    const dispose = installDomFenceRenderer(makeCtx('inc-1', send), send)
    try {
      await tick()
      expect(first.hasAttribute('data-genui-rendered')).toBe(true)
      // A NEW block lands in an already-scanned row: discovery follows the
      // mutation, so the transcript does not have to be walked again.
      const late = stockCodeBlock(VALID_SPEC, 'dsh-ui')
      row.append(late)
      expect(await waitFor(() => late.hasAttribute('data-genui-rendered'))).toBe(true)
      expect(late.style.display).toBe('none')
      expect(first.hasAttribute('data-genui-rendered')).toBe(true)
      // Dedupe: one replacement container per block, never a second one.
      expect(row.querySelectorAll('.genui-dom-fence')).toHaveLength(2)
    } finally {
      dispose()
    }
  })

  it('rescans the transcript when a history page reaches the source (no DOM change)', async () => {
    const rows = [assistantRow('hist-1', true), assistantRow('hist-2', true)]
    const blocks = rows.map(() => genericCodeBlock(VALID_SPEC))
    for (const [index, row] of rows.entries()) {
      row.append(blocks[index]!)
      document.body.append(row)
    }
    // History pages: the DOM is on screen, the source snapshot does not know
    // the nodes yet, and nothing will mutate the DOM again.
    const steps: Record<string, unknown> = {}
    const chat = { nodes: { get: (key: string) => steps[key] } }
    let update: (() => void) | undefined
    const dispose = installDomFenceRenderer(makeSourceCtx('hist-session', () => chat, listener => {
      update = listener
      return () => { update = undefined }
    }), () => {})
    try {
      await tick()
      expect(blocks.some(block => block.hasAttribute('data-genui-rendered'))).toBe(false)
      const text = '\u0060\u0060\u0060dsh-ui\n' + VALID_SPEC + '\n\u0060\u0060\u0060'
      for (const row of rows) {
        steps[row.getAttribute('data-chat-node-key')!] = {
          kind: 'assistant-step',
          data: { blocks: [{ kind: 'text', text }] },
        }
      }
      // The source is the only signal: no node was added or changed.
      update?.()
      expect(await waitFor(() => blocks.every(block => block.hasAttribute('data-genui-rendered')))).toBe(true)
      expect(document.querySelectorAll('.genui-dom-fence')).toHaveLength(2)
    } finally {
      dispose()
    }
  })

  it('spreads a burst of new fences across frames instead of one unbounded pass', async () => {
    const total = 16
    const row = assistantRow('inc-burst')
    const blocks: HTMLElement[] = []
    for (let index = 0; index < total; index += 1) {
      const block = stockCodeBlock(VALID_SPEC, 'dsh-ui')
      blocks.push(block)
      row.append(block)
    }
    document.body.append(row)
    const mounted = (): number => blocks.filter(block => block.hasAttribute('data-genui-rendered')).length
    const fakeRoot = { render: vi.fn(), unmount: vi.fn() }
    setDomRootFactory(() => fakeRoot as unknown as ReturnType<typeof createRoot>)
    // Every clock read advances 5ms, so one sweep budget covers a single
    // block — the shape of a slow transcript without waiting for one.
    let fakeNow = 0
    const nowSpy = vi.spyOn(performance, 'now').mockImplementation(() => {
      fakeNow += 5
      return fakeNow
    })
    const send = vi.fn()
    let dispose: (() => void) | undefined
    try {
      dispose = installDomFenceRenderer(makeCtx('inc-burst', send), send)
      expect(mounted()).toBeGreaterThan(0)
      expect(mounted()).toBeLessThan(total)
      // Nothing else touches the DOM: the queue keeps the frame loop going
      // until the transcript is covered.
      expect(await waitFor(() => mounted() === total, 5000)).toBe(true)
      expect(blocks.every(block => block.style.display === 'none')).toBe(true)
      expect(row.querySelectorAll('.genui-dom-fence')).toHaveLength(total)
    } finally {
      dispose?.()
      nowSpy.mockRestore()
      setDomRootFactory(createRoot)
    }
  })
  it('mounts a tag-text span inside a wrapper that arrives whole', async () => {
    const row = assistantRow('inc-wrap')
    document.body.append(row)
    const send = vi.fn()
    const dispose = installDomFenceRenderer(makeCtx('inc-wrap-1', send), send)
    try {
      await tick()
      // A pre-built wrapper lands in one mutation: the added root is a plain
      // div, and only its descendant holds the complete tag text.
      const wrapper = document.createElement('div')
      const span = document.createElement('span')
      span.textContent = `<dsh-ui>${VALID_SPEC}</dsh-ui>`
      wrapper.append(span)
      row.append(wrapper)
      expect(await waitFor(() => span.hasAttribute('data-genui-rendered'))).toBe(true)
      expect(span.style.display).toBe('none')
      expect(row.querySelectorAll('.genui-dom-fence')).toHaveLength(1)
    } finally {
      dispose()
    }
  })

  it('mounts a labeled surface whose class name this build does not know', async () => {
    const row = assistantRow('inc-unknown')
    const first = stockCodeBlock(VALID_SPEC, 'dsh-ui')
    row.append(first)
    document.body.append(row)
    const send = vi.fn()
    const dispose = installDomFenceRenderer(makeCtx('inc-unknown-1', send), send)
    try {
      await tick()
      expect(first.hasAttribute('data-genui-rendered')).toBe(true)
      // A host surface shape outside CODE_BLOCK_SELECTORS, appended to an
      // already-scanned row: the wrapper itself is both the candidate and the
      // root of the scan.
      const late = deepsuiteCodeBlock(VALID_SPEC, 'dsh-ui', 'host-fence-v99')
      row.append(late)
      expect(await waitFor(() => late.hasAttribute('data-genui-rendered'))).toBe(true)
      expect(late.style.display).toBe('none')
    } finally {
      dispose()
    }
  })

  it('never takes over a message container that arrives after install', async () => {
    const row = assistantRow('inc-container')
    document.body.append(row)
    const send = vi.fn()
    const dispose = installDomFenceRenderer(makeCtx('inc-container-1', send), send)
    try {
      await tick()
      // Issue #19 shape, but inserted after install: a banner label would make
      // the container look like a fence, while the prose proves it is a whole
      // message. Hiding it would blank the answer.
      const container = document.createElement('div')
      container.className = 'md-code-block'
      const label = document.createElement('div')
      label.textContent = 'dsh-ui'
      const prose = document.createElement('p')
      prose.textContent = '这段正文必须始终可见'
      const pre = document.createElement('pre')
      pre.textContent = VALID_SPEC
      container.append(label, prose, pre)
      row.append(container)
      await tick(120)
      expect(container.style.display).toBe('')
      expect(container.hasAttribute('data-genui-rendered')).toBe(false)
      expect(prose.isConnected).toBe(true)
      expect(row.querySelector('.genui-dom-fence')).toBeNull()
      // The streaming update of the fence text inside it is the same path.
      pre.textContent = JSON.stringify({ title: '卡片2', items: [{ type: 'text', content: '你好，世界' }] })
      await tick(120)
      expect(container.style.display).toBe('')
      expect(container.hasAttribute('data-genui-rendered')).toBe(false)
      expect(prose.isConnected).toBe(true)
      expect(row.querySelector('.genui-dom-fence')).toBeNull()
    } finally {
      dispose()
    }
  })

  it('ignores a fence text update inside a message container already on screen', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const row = assistantRow('inc-container-update')
    const container = document.createElement('div')
    container.className = 'md-code-block'
    const label = document.createElement('div')
    label.textContent = 'dsh-ui'
    const prose = document.createElement('p')
    prose.textContent = '正文'
    const pre = document.createElement('pre')
    pre.textContent = VALID_SPEC
    container.append(label, prose, pre)
    row.append(container)
    document.body.append(row)
    const send = vi.fn()
    const dispose = installDomFenceRenderer(makeCtx('inc-container-update-1', send), send)
    try {
      await tick()
      expect(container.style.display).toBe('')
      // Only the text changes: the node itself was never a candidate, and a
      // mutation must not promote it into one.
      pre.textContent = JSON.stringify({ title: '卡片2', items: [{ type: 'text', content: '你好，世界' }] })
      await tick(120)
      expect(container.style.display).toBe('')
      expect(container.hasAttribute('data-genui-rendered')).toBe(false)
      expect(prose.isConnected).toBe(true)
      expect(row.querySelector('.genui-dom-fence')).toBeNull()
    } finally {
      dispose()
      warn.mockRestore()
    }
  })

  it('leaves tag-text spans inside tool and reasoning panels alone', async () => {
    const row = assistantRow('inc-panels')
    document.body.append(row)
    const send = vi.fn()
    const dispose = installDomFenceRenderer(makeCtx('inc-panels-1', send), send)
    const spans: HTMLElement[] = []
    try {
      await tick()
      for (const [attribute, value] of [['data-tool', ''], ['data-chat-group-part', 'reasoning']] as const) {
        const wrapper = document.createElement('div')
        wrapper.setAttribute(attribute, value)
        const span = document.createElement('span')
        span.textContent = `<dsh-ui>${VALID_SPEC}</dsh-ui>`
        wrapper.append(span)
        spans.push(span)
        row.append(wrapper)
      }
      await tick(160)
      for (const span of spans) {
        expect(span.hasAttribute('data-genui-rendered')).toBe(false)
        expect(span.style.display).toBe('')
      }
      expect(row.querySelector('.genui-dom-fence')).toBeNull()
    } finally {
      dispose()
    }
  })

  it('spreads a subtree that arrives after install across frames', async () => {
    const total = 16
    const row = assistantRow('inc-late-burst')
    document.body.append(row)
    const holder = document.createElement('div')
    const blocks: HTMLElement[] = []
    for (let index = 0; index < total; index += 1) {
      const block = stockCodeBlock(VALID_SPEC, 'dsh-ui')
      blocks.push(block)
      holder.append(block)
    }
    const mounted = (): number => blocks.filter(block => block.hasAttribute('data-genui-rendered')).length
    const fakeRoot = { render: vi.fn(), unmount: vi.fn() }
    setDomRootFactory(() => fakeRoot as unknown as ReturnType<typeof createRoot>)
    let fakeNow = 0
    const nowSpy = vi.spyOn(performance, 'now').mockImplementation(() => {
      fakeNow += 5
      return fakeNow
    })
    const send = vi.fn()
    let dispose: (() => void) | undefined
    try {
      dispose = installDomFenceRenderer(makeCtx('inc-late-burst', send), send)
      await tick()
      // A whole page of fences lands at once, after install.
      row.append(holder)
      expect(await waitFor(() => mounted() === total, 5000)).toBe(true)
      expect(holder.querySelectorAll('.genui-dom-fence')).toHaveLength(total)
      expect(blocks.every(block => block.style.display === 'none')).toBe(true)
    } finally {
      dispose?.()
      nowSpy.mockRestore()
      setDomRootFactory(createRoot)
    }
  }, 15000)
})

describe('multi-fence streaming settle keep-alive and event-driven root observer', () => {
  it('preserves input DOM node, draft, and tab selection on 2nd fence across streaming→settled', async () => {
    localStorage.clear()
    const row = assistantRow('multi-fence-settle', true)
    const firstBlock = stockCodeBlock(VALID_SPEC, 'dsh-ui')
    const secondSpec = JSON.stringify({
      items: [
        { type: 'input', id: 'query', label: 'Query' },
        {
          type: 'tabs',
          tabs: [
            { label: 'Tab 1', items: [{ type: 'text', content: 'First tab' }] },
            { label: 'Tab 2', items: [{ type: 'text', content: 'Second tab' }] },
          ],
        },
      ],
    })
    const secondBlock = stockCodeBlock(secondSpec, 'dsh-ui')
    row.append(firstBlock, secondBlock)
    document.body.append(row)

    const dispose = installDomFenceRenderer(makeModernCtx('multi-fence-session'), () => {})
    try {
      expect(await waitFor(() => secondBlock.nextElementSibling?.querySelector('input') != null)).toBe(true)
      const secondContainer = secondBlock.nextElementSibling as HTMLElement
      const input = secondContainer.querySelector('input')!
      fireEvent.change(input, { target: { value: 'keep draft across settle' } })
      const tab2 = Array.from(secondContainer.querySelectorAll<HTMLButtonElement>('[role="tab"]'))
        .find(button => button.textContent === 'Tab 2')!
      fireEvent.click(tab2)
      expect(tab2.getAttribute('aria-selected')).toBe('true')
      // 流式阶段不提前写入持久化存储。
      expect(localStorage.getItem('dsh.genui.interaction')).toBeNull()

      row.removeAttribute('data-streaming')
      expect(await waitFor(() => (localStorage.getItem('dsh.genui.interaction') ?? '').includes('keep draft across settle'))).toBe(true)

      expect(input.isConnected).toBe(true)
      expect(secondContainer.querySelector('input')).toBe(input)
      expect(input.value).toBe('keep draft across settle')
      expect(tab2.isConnected).toBe(true)
      expect(tab2.getAttribute('aria-selected')).toBe('true')
    } finally {
      dispose()
      localStorage.clear()
    }
  })

  it('keeps component mounted and persists draft when data-chat-anchor-key arrives at settle', async () => {
    localStorage.clear()
    const row = document.createElement('div')
    row.setAttribute('data-chat-flow-kind', 'assistant-step')
    row.setAttribute('data-streaming', '')
    const formSpec = JSON.stringify({ items: [{ type: 'input', id: 'late', label: 'Late Anchor' }] })
    const block = stockCodeBlock(formSpec, 'dsh-ui')
    row.append(block)
    document.body.append(row)

    const dispose = installDomFenceRenderer(makeModernCtx('delayed-anchor-session'), () => {})
    try {
      expect(await waitFor(() => block.nextElementSibling?.querySelector('input') != null)).toBe(true)
      const container = block.nextElementSibling as HTMLElement
      const input = container.querySelector('input')!
      fireEvent.change(input, { target: { value: 'delayed anchor draft' } })
      expect(localStorage.getItem('dsh.genui.interaction')).toBeNull()

      row.setAttribute('data-chat-anchor-key', '14:assistant-step9:0')
      row.removeAttribute('data-streaming')

      expect(await waitFor(() => {
        const raw = localStorage.getItem('dsh.genui.interaction') ?? ''
        return raw.includes('dom:14:assistant-step9:0:1') && raw.includes('delayed anchor draft')
      })).toBe(true)
      expect(input.isConnected).toBe(true)
      expect(container.querySelector('input')).toBe(input)
      expect(input.value).toBe('delayed anchor draft')
    } finally {
      dispose()
      localStorage.clear()
    }
  })

  it('performs zero document.querySelectorAll calls over 600ms idle when [data-chat-flow] is mounted', async () => {
    const transcript = document.createElement('div')
    transcript.setAttribute('data-chat-flow', '')
    const row = assistantRow('zero-poll-row')
    row.append(stockCodeBlock(VALID_SPEC, 'dsh-ui'))
    transcript.append(row)
    document.body.append(transcript)

    const dispose = installDomFenceRenderer(makeModernCtx('zero-poll-session'), () => {})
    try {
      expect(await waitFor(() => row.querySelector('.genui-dom-fence')?.textContent?.includes('你好，世界') === true)).toBe(true)
      await tick(60)
      const queries = vi.spyOn(document, 'querySelectorAll')
      await tick(600)
      expect(queries).not.toHaveBeenCalled()
    } finally {
      dispose()
    }
  })
})

describe('streaming resilience, hints, and interruptible transitions', () => {
  it('retains mounted DOM and user input across a transient unparseable streaming chunk, then updates or falls back at settle', async () => {
    const row = assistantRow('stream-retain', true)
    const initial = '{"items":[{"type":"input","id":"note","label":"备注"},{"type":"text","content":"第一段"}'
    const block = stockCodeBlock(initial, 'dsh-ui')
    const code = block.querySelector('code')!
    row.append(block)
    document.body.append(row)
    const send = vi.fn()
    const dispose = installDomFenceRenderer(makeCtx('s-retain', send), send)
    try {
      expect(await waitFor(() => row.querySelector('.genui-dom-fence [data-genui]') !== null)).toBe(true)
      const input = row.querySelector<HTMLInputElement>('.genui-dom-fence input')!
      expect(input).not.toBeNull()
      fireEvent.change(input, { target: { value: '用户输入草稿' } })
      expect(input.value).toBe('用户输入草稿')
      expect(row.querySelector('[data-genui-streaming-hint]')).not.toBeNull()

      // Inject a transient unparseable rewrite while still streaming: DOM and user input must survive.
      code.textContent = '{broken transient streaming chunk'
      await tick()
      const survivingInput = row.querySelector<HTMLInputElement>('.genui-dom-fence input')
      expect(survivingInput).toBe(input)
      expect(survivingInput?.value).toBe('用户输入草稿')
      expect(block.style.display).toBe('none')

      // Subsequent valid chunk updates seamlessly and keeps input state.
      code.textContent = '{"items":[{"type":"input","id":"note","label":"备注"},{"type":"text","content":"第一段"},{"type":"text","content":"第二段"}]}'
      expect(await waitFor(() => row.querySelector('.genui-dom-fence')?.textContent?.includes('第二段') === true)).toBe(true)
      expect(row.querySelector<HTMLInputElement>('.genui-dom-fence input')?.value).toBe('用户输入草稿')

      // Settle clears streaming hint.
      row.removeAttribute('data-streaming')
      expect(await waitFor(() => row.querySelector('[data-genui-streaming-hint]') === null)).toBe(true)
    } finally {
      dispose()
    }
  })

  it('unmounts and shows FenceDiagnostic when a retained streaming block settles with invalid JSON', async () => {
    const row = assistantRow('stream-settle-bad', true)
    const block = stockCodeBlock('{"items":[{"type":"text","content":"有效前序"}', 'dsh-ui')
    const code = block.querySelector('code')!
    row.append(block)
    document.body.append(row)
    const send = vi.fn()
    const dispose = installDomFenceRenderer(makeCtx('s-settle-bad', send), send)
    try {
      expect(await waitFor(() => row.querySelector('.genui-dom-fence')?.textContent?.includes('有效前序') === true)).toBe(true)
      // Corrupt while streaming → retained.
      code.textContent = '{completely invalid'
      await tick()
      expect(row.querySelector('.genui-dom-fence')).not.toBeNull()
      // Settle → unmounted, raw block restored.
      row.removeAttribute('data-streaming')
      expect(await waitFor(() => row.querySelector('.genui-dom-fence') === null)).toBe(true)
      expect(block.style.display).toBe('')
    } finally {
      dispose()
    }
  })

  it('shows truncated notice when settled with an interrupted tail', async () => {
    const row = assistantRow('stream-truncated', true)
    const block = stockCodeBlock('{"items":[{"type":"text","content":"已完成段"},{"type":"text","content":"被截断', 'dsh-ui')
    row.append(block)
    document.body.append(row)
    const send = vi.fn()
    const dispose = installDomFenceRenderer(makeCtx('s-trunc', send), send)
    try {
      expect(await waitFor(() => row.querySelector('[data-genui-streaming-hint]') !== null)).toBe(true)
      expect(row.querySelector('[data-genui-truncated-notice]')).toBeNull()

      row.removeAttribute('data-streaming')
      expect(await waitFor(() => row.querySelector('[data-genui-truncated-notice]') !== null)).toBe(true)
      expect(row.querySelector('[data-genui-streaming-hint]')).toBeNull()
      expect(row.querySelector('.genui-dom-fence')?.textContent).toContain('已完成段')
    } finally {
      dispose()
    }
  })

  it('interrupts swapWithTransition cleanly on cancelSwapTransition, removing ghost, inline locks, and fallback timer', () => {
    vi.useFakeTimers()
    const clearSpy = vi.spyOn(globalThis, 'clearTimeout')
    const container = document.createElement('div')
    const outgoing = document.createElement('div')
    outgoing.textContent = 'skeleton'
    container.append(outgoing)
    document.body.append(container)

    let height = 100
    vi.spyOn(container, 'getBoundingClientRect').mockImplementation(() => ({
      height, width: 400, top: 0, left: 0, bottom: height, right: 400, x: 0, y: 0, toJSON: () => ({}),
    }))
    const cancelAnim = vi.fn()
    const neverFinished = new Promise<void>(() => {})
    const fakeAnim = { finished: neverFinished, cancel: cancelAnim } as unknown as Animation
    const origAnimate = HTMLElement.prototype.animate
    const origGetAnims = HTMLElement.prototype.getAnimations
    HTMLElement.prototype.animate = vi.fn(() => fakeAnim)
    HTMLElement.prototype.getAnimations = vi.fn(() => [fakeAnim])

    try {
      swapWithTransition(container, () => {
        height = 240
        outgoing.remove()
        const incoming = document.createElement('div')
        incoming.textContent = 'real content'
        container.prepend(incoming)
      })
      // Mid-transition: ghost exists and height/overflow are locked.
      expect(container.querySelector('[aria-hidden="true"]')).not.toBeNull()
      expect(container.style.overflow).toBe('hidden')
      expect(container.style.height).toBe('240px')

      // Interrupt immediately (as when a 2nd streaming component arrives or unmount occurs).
      cancelSwapTransition(container)
      expect(container.querySelector('[aria-hidden="true"]')).toBeNull()
      expect(container.style.height).toBe('')
      expect(container.style.overflow).toBe('')
      expect(container.style.transition).toBe('')
      expect(container.style.position).toBe('')
      expect(cancelAnim).toHaveBeenCalled()
      expect(clearSpy).toHaveBeenCalled()
    } finally {
      HTMLElement.prototype.animate = origAnimate
      HTMLElement.prototype.getAnimations = origGetAnims
      clearSpy.mockRestore()
      vi.useRealTimers()
      container.remove()
    }
  })
})
