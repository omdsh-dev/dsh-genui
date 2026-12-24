import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createGenuiArtifact } from '../src/client/artifact/create.ts'
import '../src/client/standalone/runtime.tsx'
import { loadGenuiAsset } from '../src/client/standalone/asset-loader.ts'
import { CodeBlock, JsonTree } from '../src/client/standalone/primitive-adapter.tsx'
import { setLocale } from '../src/client/i18n/index.ts'

afterEach(() => {
  cleanup()
  document.body.removeAttribute('data-ds-dark-theme')
  localStorage.clear()
  setLocale('zh')
})

describe('standalone runtime', () => {
  it('shows one JSON body with a separate copy control', () => {
    const view = render(<JsonTree data={{ answer: 42 }} copyable />)
    expect(view.container.querySelectorAll('pre')).toHaveLength(1)
    expect(screen.getByRole('button', { name: '复制' })).toBeTruthy()
  })

  it('keeps CodeBlock copy feedback unchanged when clipboard APIs are unavailable', async () => {
    const view = render(<CodeBlock code="copy me" />)
    const button = screen.getByRole('button', { name: '复制' })

    fireEvent.click(button)
    await act(async () => { await Promise.resolve() })

    expect(button.textContent).toBe('复制')
    expect(view.container.querySelector('textarea')).toBeNull()
  })

  it('restores artifact presentation and durable state while keeping model actions inactive', () => {
    const artifact = createGenuiArtifact({ items: [
      { type: 'button', label: 'Run', action: 'run' },
      { type: 'input', label: 'Keyword', id: 'keyword' },
    ] }, { fields: { keyword: 'saved value' } }, { locale: 'en', theme: 'dark' })
    const root = document.createElement('main')
    document.body.appendChild(root)
    let unmount = () => {}
    act(() => { unmount = window.__GenuiStandalone__!.mount(root, artifact) })
    expect(document.body.hasAttribute('data-ds-dark-theme')).toBe(true)
    expect((screen.getByRole('textbox') as HTMLInputElement).value).toBe('saved value')
    expect((screen.getByRole('button', { name: 'Run' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Run' }))
    act(() => unmount())
  })

  it('keeps local tabs, accordion, and grading available without an action provider', () => {
    const artifact = createGenuiArtifact({ items: [
      { type: 'tabs', tabs: [{ label: 'One', items: [{ type: 'text', content: 'Tab one' }] }, { label: 'Two', items: [{ type: 'text', content: 'Tab two' }] }] },
      { type: 'accordion', items: [{ title: 'Details', items: [{ type: 'text', content: 'Expanded locally' }] }] },
      { type: 'radio', group: 'q1', options: ['A', 'B'], answer: 'A' },
      { type: 'submit', label: 'Grade', groups: ['q1'] },
    ] })
    const root = document.createElement('main')
    document.body.appendChild(root)
    let unmount = () => {}
    act(() => { unmount = window.__GenuiStandalone__!.mount(root, artifact) })
    fireEvent.click(screen.getByRole('tab', { name: 'Two' }))
    expect(screen.getByText('Tab two')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Details/ }))
    expect(screen.queryByText('Expanded locally')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /Details/ }))
    expect(screen.getByText('Expanded locally')).toBeTruthy()
    fireEvent.click(screen.getByRole('radio', { name: 'A' }))
    fireEvent.click(screen.getByRole('button', { name: 'Grade' }))
    expect(screen.getByText(/得分/)).toBeTruthy()
    act(() => unmount())
  })

  it('cleans up the measurement iframe and allows retry after a standalone mermaid load failure', async () => {
    const bundle = document.createElement('script')
    bundle.type = 'application/octet-stream'
    bundle.dataset.genuiBundle = 'mermaid'
    bundle.textContent = btoa('/* mermaid bundle */')
    document.body.appendChild(bundle)

    const originalCreateObjectURL = URL.createObjectURL
    const originalRevokeObjectURL = URL.revokeObjectURL
    URL.createObjectURL = vi.fn(() => 'blob:mock-mermaid')
    URL.revokeObjectURL = vi.fn()
    const originalBodyAppendChild = document.body.appendChild.bind(document.body)
    let attempt = 0
    const mockEngine = { render: vi.fn() }
    const bodyAppendSpy = vi.spyOn(document.body, 'appendChild').mockImplementation(<T extends Node>(node: T): T => {
      const inserted = originalBodyAppendChild(node)
      if (node instanceof HTMLIFrameElement && 'genuiMermaidMeasure' in node.dataset && node.contentDocument !== null) {
        const frameDoc = node.contentDocument
        const originalHeadAppend = frameDoc.head.appendChild.bind(frameDoc.head)
        frameDoc.head.appendChild = (<U extends Node>(child: U): U => {
          const added = originalHeadAppend(child)
          const script = child as unknown as HTMLScriptElement
          if (script.tagName === 'SCRIPT' && script.src === 'blob:mock-mermaid') {
            attempt += 1
            queueMicrotask(() => {
              if (attempt === 1) {
                script.onerror?.(new Event('error'))
              } else {
                const win = frameDoc.defaultView as (Window & { __GenuiAssets__?: Record<string, unknown> }) | null
                if (win !== null) win.__GenuiAssets__ = { mermaid: mockEngine }
                script.onload?.(new Event('load'))
              }
            })
          }
          return added
        }) as typeof frameDoc.head.appendChild
      }
      return inserted
    })

    try {
      await expect(loadGenuiAsset('mermaid')).rejects.toThrow("genui asset 'mermaid.js' failed to load")
      expect(document.querySelectorAll('iframe[data-genui-mermaid-measure]')).toHaveLength(0)

      const loaded = await loadGenuiAsset('mermaid')
      expect(loaded).toBe(mockEngine)
      expect(attempt).toBe(2)
      expect(document.querySelectorAll('iframe[data-genui-mermaid-measure]')).toHaveLength(1)
    } finally {
      bodyAppendSpy.mockRestore()
      URL.createObjectURL = originalCreateObjectURL
      URL.revokeObjectURL = originalRevokeObjectURL
      bundle.remove()
      document.querySelectorAll('iframe[data-genui-mermaid-measure]').forEach(node => node.remove())
    }
  })
})
