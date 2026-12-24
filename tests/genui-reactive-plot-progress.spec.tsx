// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GenuiBlock } from '../src/client/GenuiBlock.tsx'
import { PlotBlock } from '../src/client/PlotBlock.tsx'
import { evaluateComputed, resolveComputedSpec } from '../src/client/computed.ts'
import { validateGenuiSpec } from '../src/client/guard.ts'
import type { GenuiSpec } from '../src/client/spec.ts'

beforeEach(() => { vi.stubGlobal('PointerEvent', MouseEvent) })
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

describe('$computed binding for progress.value and plot.series[].params[].value', () => {
  it('resolves $computed in progress.value with [0, 100] clamping and 0 fallback on invalid', () => {
    const spec: GenuiSpec = {
      computed: [
        { id: 'pct', expr: 'used / limit * 100' },
      ],
      items: [
        { type: 'slider', id: 'used', label: 'Used', min: 0, max: 200, value: 150 },
        { type: 'slider', id: 'limit', label: 'Limit', min: 0, max: 100, value: 100 },
        { type: 'progress', label: 'Usage', value: { $computed: 'pct' } },
      ],
    }
    expect(validateGenuiSpec(spec).ok).toBe(true)

    // 150 / 100 * 100 = 150 -> clamped to 100
    const over = resolveComputedSpec(spec, evaluateComputed(spec, { used: '150', limit: '100' }))
    expect((over.items[2] as { value: number }).value).toBe(100)

    // 0 / 0 = NaN -> fallback to 0
    const invalid = resolveComputedSpec(spec, evaluateComputed(spec, { used: '0', limit: '0' }))
    expect((invalid.items[2] as { value: number }).value).toBe(0)

    // 45 / 100 * 100 = 45
    const normal = resolveComputedSpec(spec, evaluateComputed(spec, { used: '45', limit: '100' }))
    expect((normal.items[2] as { value: number }).value).toBe(45)
  })

  it('live-updates progress bar and plot curve when external slider changes $computed binding', () => {
    const spec: GenuiSpec = {
      computed: [
        { id: 'amp', expr: 'gain * 2' },
        { id: 'pct', expr: 'gain * 20' },
      ],
      items: [
        { type: 'slider', id: 'gain', label: 'Gain', min: 1, max: 5, step: 1, value: 1 },
        { type: 'progress', label: 'Power', value: { $computed: 'pct' }, valueLabel: '{{pct}}%' },
        {
          type: 'plot',
          title: 'Wave',
          xMin: -3,
          xMax: 3,
          series: [{
            expr: 'a * sin(x)',
            label: 'Signal',
            params: [{ name: 'a', value: { $computed: 'amp' }, min: 0, max: 12, step: 0.5 }],
          }],
        },
      ],
    }
    expect(validateGenuiSpec(spec).ok).toBe(true)

    const { container, getByRole, getByText } = render(<GenuiBlock spec={spec} animateEntrance={false} />)
    const getPoints = () => container.querySelector('svg polyline')!.getAttribute('points')!
    const initialPoints = getPoints()
    expect(getByText('20%')).toBeTruthy()

    // Drag the external Gain slider from 1 -> 4 (amp: 2 -> 8, pct: 20 -> 80)
    fireEvent.change(getByRole('slider', { name: 'Gain' }), { target: { value: '4' } })
    expect(getByText('80%')).toBeTruthy()
    expect(getPoints()).not.toBe(initialPoints)
  })

  it('clears local PlotBlock slider override when external $computed param value changes', () => {
    const { container, rerender } = render(
      <PlotBlock
        xMin={-3}
        xMax={3}
        series={[{ expr: 'a * x', params: [{ name: 'a', value: 2, min: 0, max: 10, step: 1 }] }]}
      />,
    )
    const slider = container.querySelector('input[type="range"]') as HTMLInputElement
    expect(slider.value).toBe('2')

    // User manually drags plot's local slider to 7
    fireEvent.change(slider, { target: { value: '7' } })
    expect(slider.value).toBe('7')

    // External $computed value changes from 2 -> 5: local override clears and syncs to 5
    rerender(
      <PlotBlock
        xMin={-3}
        xMax={3}
        series={[{ expr: 'a * x', params: [{ name: 'a', value: 5, min: 0, max: 10, step: 1 }] }]}
      />,
    )
    expect(slider.value).toBe('5')
  })
})

describe('PlotBlock hover crosshair and coordinate readout', () => {
  function setupPlot() {
    const res = render(
      <PlotBlock
        xMin={-4}
        xMax={4}
        series={[
          { expr: 'x * 2', label: 'Linear' },
          { expr: 'x * x', label: 'Square' },
        ]}
      />,
    )
    const svg = res.container.querySelector('svg')!
    svg.getBoundingClientRect = () => ({
      x: 0, y: 0, left: 0, top: 0, width: 480, height: 220, right: 480, bottom: 220, toJSON: () => ({}),
    } as DOMRect)
    return { ...res, svg }
  }

  it('shows vertical crosshair, highlight dots, and (x, y) readout on hover and clears on pointerLeave', () => {
    const { container, svg } = setupPlot()
    expect(container.querySelector('[data-genui-plot-crosshair]')).toBeNull()
    expect(container.querySelector('[data-genui-plot-readout]')).toBeNull()

    // Plot area is x in [PAD_L=34, WIDTH-PAD_R=470], midpoint is 252 -> x = 0
    fireEvent.pointerMove(svg, { clientX: 252, clientY: 100 })
    expect(container.querySelector('[data-genui-plot-crosshair]')).not.toBeNull()
    const readout = container.querySelector('[data-genui-plot-readout]')
    expect(readout).not.toBeNull()
    expect(readout!.textContent).toContain('x = 0')
    expect(readout!.textContent).toContain('Linear: 0')
    expect(readout!.textContent).toContain('Square: 0')

    // Move right of center: x = 2 -> svgX = 34 + (6 / 8) * 436 = 361
    fireEvent.pointerMove(svg, { clientX: 361, clientY: 100 })
    expect(container.querySelector('[data-genui-plot-readout]')!.textContent).toContain('x = 2')
    expect(container.querySelector('[data-genui-plot-readout]')!.textContent).toContain('Linear: 4')
    expect(container.querySelector('[data-genui-plot-readout]')!.textContent).toContain('Square: 4')

    // Leave clears crosshair and readout
    fireEvent.pointerLeave(svg, { clientX: 500, clientY: 100 })
    expect(container.querySelector('[data-genui-plot-crosshair]')).toBeNull()
    expect(container.querySelector('[data-genui-plot-readout]')).toBeNull()
  })

  it('hides crosshair during drag-to-pan without breaking pan behavior', () => {
    const { container, svg } = setupPlot()
    fireEvent.pointerMove(svg, { clientX: 252, clientY: 100 })
    expect(container.querySelector('[data-genui-plot-crosshair]')).not.toBeNull()

    fireEvent.pointerDown(svg, { clientX: 252, clientY: 100, pointerId: 1 })
    expect(container.querySelector('[data-genui-plot-crosshair]')).toBeNull()

    fireEvent.pointerMove(svg, { clientX: 300, clientY: 100, pointerId: 1 })
    expect(container.querySelector('[data-genui-plot-crosshair]')).toBeNull()
    expect(container.querySelector('[class*="plotHint"]')!.textContent).toContain('x ∈')

    fireEvent.pointerUp(svg, { clientX: 300, clientY: 100, pointerId: 1 })
  })
})
