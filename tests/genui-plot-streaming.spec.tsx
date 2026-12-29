// @vitest-environment jsdom
// PlotBlock streaming viewport sync: follows streaming series & bounds before
// user interaction, preserves user pan/zoom once interacted, resets to latest
// full range on click, and keeps y-axis locked during parameter slider drags.
import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PlotBlock } from '../src/client/PlotBlock.tsx'

beforeEach(() => { vi.stubGlobal('PointerEvent', MouseEvent) })
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

function getAxisTicks(container: HTMLElement) {
  const svg = container.querySelector('svg')!
  const yTicks = Array.from(svg.querySelectorAll('text[text-anchor="end"]'), el => el.textContent)
  const xTicks = Array.from(svg.querySelectorAll('text[text-anchor="middle"]'), el => el.textContent)
  return { xTicks, yTicks }
}

describe('PlotBlock streaming viewport synchronization', () => {
  it('updates axis ranges when streaming appends series and expands bounds (matches fresh mount)', () => {
    const partial = <PlotBlock series={[{ expr: 'sin(x)', label: 'sin(x)' }]} />
    const full = (
      <PlotBlock
        xMin={-20}
        xMax={20}
        yMin={-12}
        yMax={12}
        series={[
          { expr: 'sin(x)', label: 'sin(x)' },
          { expr: '10*cos(x)', label: '10*cos(x)' },
        ]}
      />
    )

    const streamed = render(partial)
    const beforeTicks = getAxisTicks(streamed.container)
    streamed.rerender(full)
    const afterTicks = getAxisTicks(streamed.container)

    const fresh = render(full)
    const freshTicks = getAxisTicks(fresh.container)

    expect(afterTicks).not.toEqual(beforeTicks)
    expect(afterTicks).toEqual(freshTicks)
  })

  it('preserves user pan/zoom across streaming updates and resets to the latest full range', () => {
    const view = render(<PlotBlock xMin={-5} xMax={5} series={[{ expr: 'sin(x)' }]} />)
    const svg = view.container.querySelector('svg')!
    svg.getBoundingClientRect = () => ({
      left: 0, top: 0, width: 480, height: 220, right: 480, bottom: 220, x: 0, y: 0, toJSON: () => ({}),
    } as DOMRect)

    // User pans the plot manually
    // 新规则：sin(x) 动态 padL = 42，默认宽度 480 下 plotW = 428，1/10 拖拽为 42.8px。
    fireEvent.pointerDown(svg, { clientX: 150, clientY: 100, pointerId: 1 })
    fireEvent.pointerMove(svg, { clientX: 192.8, clientY: 100, pointerId: 1 })
    fireEvent.pointerUp(svg, { clientX: 192.8, clientY: 100, pointerId: 1 })
    expect(view.container.querySelector('[class*="plotHint"]')?.textContent).toBe('x ∈ [-6, 4]')

    // Streaming expands the plot range while user has already panned
    view.rerender(
      <PlotBlock
        xMin={-20}
        xMax={20}
        yMin={-12}
        yMax={12}
        series={[{ expr: 'sin(x)' }, { expr: '10*cos(x)' }]}
      />,
    )
    // User's panned viewport is NOT hijacked
    expect(view.container.querySelector('[class*="plotHint"]')?.textContent).toBe('x ∈ [-6, 4]')

    // Clicking reset restores the LATEST full streaming bounds [-20, 20] and [-12, 12]
    const resetBtn = view.container.querySelector('[class*="plotReset"]') as HTMLButtonElement
    expect(resetBtn).not.toBeNull()
    fireEvent.click(resetBtn)

    const fresh = render(
      <PlotBlock
        xMin={-20}
        xMax={20}
        yMin={-12}
        yMax={12}
        series={[{ expr: 'sin(x)' }, { expr: '10*cos(x)' }]}
      />,
    )
    expect(getAxisTicks(view.container)).toEqual(getAxisTicks(fresh.container))
    expect(view.container.querySelector('[class*="plotReset"]')).toBeNull()
  })

  it('keeps y-axis locked during parameter slider drag even after streaming updates', () => {
    const view = render(
      <PlotBlock
        series={[{ expr: 'a*sin(x)', label: 'wave', params: [{ name: 'a', value: 1, min: 0, max: 5 }] }]}
      />,
    )
    view.rerender(
      <PlotBlock
        xMin={-10}
        xMax={10}
        series={[{ expr: 'a*sin(x)', label: 'wave', params: [{ name: 'a', value: 1, min: 0, max: 5 }] }]}
      />,
    )
    const yTicksBefore = getAxisTicks(view.container).yTicks
    const slider = view.container.querySelector('input[type="range"]') as HTMLInputElement
    fireEvent.change(slider, { target: { value: '4' } })
    expect(getAxisTicks(view.container).yTicks).toEqual(yTicksBefore)
  })
})
