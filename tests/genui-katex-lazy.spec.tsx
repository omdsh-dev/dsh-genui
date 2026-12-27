// @vitest-environment jsdom
// Lazy KaTeX loading for InlineMath: sync fast-path when preloaded,
// deduplicated on-demand fetch with readable fallback while loading, and
// graceful raw-TeX fallback when katex.js fails to load.
import { act, cleanup, render, waitFor } from '@testing-library/react'
import katex from 'katex'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

beforeEach(() => {
  vi.resetModules()
  document.head.innerHTML = ''
  delete (window as unknown as Record<string, unknown>).__GenuiAssets__
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  document.head.innerHTML = ''
  delete (window as unknown as Record<string, unknown>).__GenuiAssets__
})

describe('InlineMath lazy KaTeX loading', () => {
  it('renders synchronously without injecting a script when window.__GenuiAssets__.katex is preloaded', async () => {
    ;(window as unknown as Record<string, unknown>).__GenuiAssets__ = {
      katex: { render: katex.render },
    }
    const { renderInline } = await import('../src/client/inline.ts')
    const { container } = render(<div>{renderInline('Energy $E=mc^2$ and $$a^2+b^2=c^2$$')}</div>)
    expect(container.querySelectorAll('.katex')).toHaveLength(2)
    expect(container.querySelector('.katex-display')).not.toBeNull()
    expect(document.head.querySelectorAll('script')).toHaveLength(0)
  })

  it('deduplicates katex.js loading across multiple formulas and swaps readable fallback to KaTeX on load', async () => {
    const { renderInline } = await import('../src/client/inline.ts')
    const { container } = render(<div>{renderInline('First $x^2$, second $$\\frac{a}{b}$$')}</div>)

    // Before katex.js finishes loading: readable TeX fallback is shown, single script injected.
    expect(container.querySelectorAll('.katex')).toHaveLength(0)
    expect(container.textContent).toContain('x^2')
    expect(container.textContent).toContain('\\frac{a}{b}')
    const scripts = document.head.querySelectorAll('script')
    expect(scripts).toHaveLength(1)
    expect(scripts[0]!.getAttribute('src')).toBe('/plugins/@changfenhuang/dsh-genui/assets/katex.js')

    // Complete asset load and notify mounted InlineMath nodes.
    ;(window as unknown as Record<string, unknown>).__GenuiAssets__ = {
      katex: { render: katex.render },
    }
    await act(async () => {
      scripts[0]!.dispatchEvent(new Event('load'))
    })

    await waitFor(() => {
      expect(container.querySelectorAll('.katex')).toHaveLength(2)
    })
    expect(container.querySelector('.katex-display')).not.toBeNull()
    expect(container.querySelector('.katex-error')).toBeNull()
    expect(document.head.querySelectorAll('script')).toHaveLength(1)
  })

  it('falls back to readable raw TeX without throwing when katex.js fails to load', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { renderInline } = await import('../src/client/inline.ts')
    const { container } = render(<div>{renderInline('Formula $E=mc^2$')}</div>)

    const script = document.head.querySelector('script')!
    expect(script).not.toBeNull()
    await act(async () => {
      script.dispatchEvent(new Event('error'))
    })

    expect(container.querySelectorAll('.katex')).toHaveLength(0)
    expect(container.textContent).toContain('E=mc^2')
    expect(document.head.querySelectorAll('script')).toHaveLength(0)
    warnSpy.mockRestore()
  })
})
