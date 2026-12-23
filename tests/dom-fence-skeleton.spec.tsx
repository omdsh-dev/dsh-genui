// @vitest-environment jsdom
// The streaming placeholder must look like the component that is arriving:
// same family shape, and the real title as soon as it has arrived.
import { cleanup } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import { createRoot } from 'react-dom/client'
import { installDomFenceRenderer, setDomRootFactory } from '../src/client/dom-fence.tsx'

function makeCtx(sessionId: string, send: ReturnType<typeof vi.fn>): Context {
  return {
    sessions: {
      list: { getSnapshot: () => ({ ids: [sessionId] }) },
      retainInfo: (id: string) => ({ getSnapshot: () => ({ retainedBy: id === sessionId ? { mainView: 1 } : {} }) }),
    },
  } as unknown as Context
}

function stockCodeBlock(raw: string, lang: string): HTMLElement {
  const block = document.createElement('div')
  block.className = 'md-code-block'
  const banner = document.createElement('div')
  banner.setAttribute('data-code-block-banner', '')
  const label = document.createElement('span')
  label.textContent = lang
  banner.append(label)
  const content = document.createElement('div')
  const pre = document.createElement('pre')
  const code = document.createElement('code')
  code.textContent = raw
  pre.appendChild(code)
  content.appendChild(pre)
  block.append(banner, content)
  return block
}

function row(key: string): HTMLElement {
  const el = document.createElement('div')
  el.setAttribute('data-chat-anchor-key', key)
  el.setAttribute('data-chat-flow-kind', 'assistant-step')
  el.setAttribute('data-chat-node-key', key)
  el.setAttribute('data-streaming', '')
  return el
}

const tick = (ms = 60): Promise<void> => new Promise(r => setTimeout(r, ms))
afterEach(() => {
  cleanup()
  document.body.innerHTML = ''
})

describe('streaming skeleton', () => {
  it('takes the shape of the arriving component and shows its title', async () => {
    const r = row('k1')
    // A table whose header row has not even closed: nothing parses yet.
    const block = stockCodeBlock('{"items":[{"type":"table","title":"成本明细","columns":["a","b"', 'dsh-ui')
    r.appendChild(block)
    document.body.appendChild(r)
    const send = vi.fn()
    const dispose = installDomFenceRenderer(makeCtx('s1', send), send)
    try {
      await tick()
      const skeleton = r.querySelector('[data-genui-skeleton]')
      expect(skeleton).not.toBeNull()
      expect(skeleton!.getAttribute('data-genui-skeleton')).toBe('table')
      // The real heading is visible while the body is still arriving.
      expect(skeleton!.textContent).toContain('成本明细')
      expect(skeleton!.getAttribute('aria-label')).toContain('成本明细')
    } finally {
      dispose()
    }
  })

  it('shows nothing — and keeps the stock block — while the type is unknown', async () => {
    // No `type` yet means no honest shape. A placeholder here is a guess that the
    // next frame replaces, and covering the body with a wrong guess is worse than
    // leaving it: the stock code block stays, nothing is mounted.
    const r = row('k2')
    const block = stockCodeBlock('{"items":[{"ty', 'dsh-ui')
    r.appendChild(block)
    document.body.appendChild(r)
    const send = vi.fn()
    const dispose = installDomFenceRenderer(makeCtx('s2', send), send)
    try {
      await tick()
      expect(r.querySelector('[data-genui-skeleton]')).toBeNull()
      expect(block.style.display).not.toBe('none')
      expect(block.hasAttribute('data-genui-rendered')).toBe(false)
    } finally {
      dispose()
    }
  })

  it('incrementally updates skeleton title and column count as chunks arrive and dedupes unchanged signatures', async () => {
    const r = row('k3')
    const block = stockCodeBlock('{"items":[{"type":"table",', 'dsh-ui')
    const code = block.querySelector('code')!
    r.appendChild(block)
    document.body.appendChild(r)

    let renderCount = 0
    setDomRootFactory(container => {
      const real = createRoot(container)
      return {
        render(node) {
          renderCount++
          real.render(node)
        },
        unmount() {
          real.unmount()
        },
      }
    })
    const send = vi.fn()
    const dispose = installDomFenceRenderer(makeCtx('s3', send), send)
    try {
      await tick()
      const skeleton1 = r.querySelector('[data-genui-skeleton="table"]')
      expect(skeleton1).not.toBeNull()
      expect(renderCount).toBe(1)

      // Title and 5 columns arrive: skeleton re-renders with heading & 5 header cells.
      code.textContent = '{"items":[{"type":"table","title":"2026 Q1 营收明细","columns":["部门","Q1","Q2","Q3","Q4"],"rows":['
      await tick()
      const skeleton2 = r.querySelector('[data-genui-skeleton="table"]')
      expect(skeleton2).not.toBeNull()
      expect(skeleton2!.textContent).toContain('2026 Q1 营收明细')
      expect(skeleton2!.getAttribute('aria-label')).toContain('2026 Q1 营收明细')
      expect(renderCount).toBe(2)

      // Unrelated streaming tokens (same metadata signature): must NOT re-render skeleton.
      code.textContent = '{"items":[{"type":"table","title":"2026 Q1 营收明细","columns":["部门","Q1","Q2","Q3","Q4"],"rows":[["研发部","100'
      await tick()
      expect(renderCount).toBe(2)
    } finally {
      dispose()
      setDomRootFactory(createRoot)
    }
  })

  it('skips inline skeleton for panel:true fences and unmounts skeleton if panel:true arrives mid-stream', async () => {
    const r1 = row('k4')
    const b1 = stockCodeBlock('{"panel":true,"items":[{"type":"table","title":"侧边栏明细","columns":["a","b"', 'dsh-ui')
    r1.appendChild(b1)
    document.body.appendChild(r1)

    const r2 = row('k5')
    const b2 = stockCodeBlock('{"items":[{"type":"table","title":"延迟面板","columns":["a","b"', 'dsh-ui')
    const code2 = b2.querySelector('code')!
    r2.appendChild(b2)
    document.body.appendChild(r2)

    const send = vi.fn()
    const dispose = installDomFenceRenderer(makeCtx('s4', send), send)
    try {
      await tick()
      // Early panel:true never mounts an inline skeleton.
      expect(r1.querySelector('[data-genui-skeleton]')).toBeNull()

      // Late panel:true: initially mounted skeleton is removed once panel:true arrives.
      expect(r2.querySelector('[data-genui-skeleton="table"]')).not.toBeNull()
      code2.textContent = '{"items":[{"type":"table","title":"延迟面板","columns":["a","b"]}],"panel":true'
      await tick()
      expect(r2.querySelector('[data-genui-skeleton]')).toBeNull()
    } finally {
      dispose()
    }
  })
})
