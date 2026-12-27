// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { TabsNode } from '../src/client/blocks/advanced.tsx'
import type { GenuiTabs } from '../src/client/spec.ts'

afterEach(cleanup)

function tabs(labels: string[]): GenuiTabs {
  return {
    type: 'tabs',
    tabs: labels.map(label => ({ label, items: [] })),
  }
}

describe('tabs active index lifecycle', () => {
  it('clamps the active tab when the model removes trailing tabs', () => {
    const view = render(<TabsNode tabs={tabs(['A', 'B', 'C'])} />)
    fireEvent.click(screen.getByRole('tab', { name: 'C' }))
    expect(screen.getByRole('tab', { name: 'C' }).getAttribute('aria-selected')).toBe('true')

    view.rerender(<TabsNode tabs={tabs(['A', 'B'])} />)

    const remaining = screen.getAllByRole('tab')
    expect(remaining).toHaveLength(2)
    expect(screen.getByRole('tab', { name: 'B' }).getAttribute('aria-selected')).toBe('true')
    expect(screen.getByRole('tabpanel')).toBeTruthy()
  })

  it('handles an empty tab list without producing an invalid keyboard target', () => {
    const view = render(<TabsNode tabs={tabs(['A'])} />)
    expect(screen.getByRole('tab', { name: 'A' })).toBeTruthy()

    view.rerender(<TabsNode tabs={tabs([])} />)

    expect(screen.queryAllByRole('tab')).toHaveLength(0)
    expect(screen.queryByRole('tabpanel')).toBeNull()
  })

  it('provides a localized accessible name for role=tablist', () => {
    render(<TabsNode tabs={tabs(['概览', '详情'])} />)
    const tablist = screen.getByRole('tablist')
    expect(tablist.getAttribute('aria-label')).toBeTruthy()
  })

  it('moves focus to the active tab before disabling a focused scroll button at the edge', () => {
    const origGetComputedStyle = window.getComputedStyle
    const view = render(<TabsNode tabs={tabs(['标签一', '标签二', '标签三', '标签四', '标签五'])} />)
    const strip = view.container.querySelector<HTMLDivElement>('[role="tablist"]')!.parentElement as HTMLDivElement
    const shell = strip.parentElement as HTMLDivElement

    // Simulate narrow container overflow so TabStrip switches to paged mode with scroll buttons.
    Object.defineProperty(shell, 'clientWidth', { configurable: true, value: 200 })
    Object.defineProperty(strip, 'clientWidth', { configurable: true, value: 144 })
    Object.defineProperty(strip, 'scrollWidth', { configurable: true, value: 360 })
    let scrollLeft = 0
    Object.defineProperty(strip, 'scrollLeft', {
      configurable: true,
      get: () => scrollLeft,
      set: (val: number) => { scrollLeft = val },
    })
    for (const span of strip.querySelectorAll<HTMLElement>('button > span')) {
      Object.defineProperty(span, 'scrollWidth', { configurable: true, value: 80 })
    }
    window.getComputedStyle = (() => ({ paddingInlineStart: '12px' })) as unknown as typeof window.getComputedStyle
    try {
      // Trigger re-measurement via rerender with updated active/list reference
      view.rerender(<TabsNode tabs={tabs(['标签一', '标签二', '标签三', '标签四', '标签五'])} />)
      const nextBtn = view.container.querySelector<HTMLButtonElement>('button[aria-label="向右滚动标签"]')
      expect(nextBtn).not.toBeNull()
      expect(nextBtn!.disabled).toBe(false)

      nextBtn!.focus()
      expect(document.activeElement).toBe(nextBtn)

      // Scroll all the way to the right edge and fire scroll event.
      scrollLeft = 216
      fireEvent.scroll(strip)

      expect(nextBtn!.disabled).toBe(true)
      const activeTab = strip.querySelector<HTMLButtonElement>('[role="tab"][tabindex="0"]')
      expect(document.activeElement).toBe(activeTab)
    } finally {
      window.getComputedStyle = origGetComputedStyle
    }
  })
})
