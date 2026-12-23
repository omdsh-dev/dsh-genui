// @vitest-environment jsdom
// EChartNode rendering: preset five forms, error fallback, option priority,
// title/height, role=img/aria-label, scatter with CJK labels.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import type { GenuiEChart } from '../src/client/spec'
import { EChartNode, SERIES_FALLBACK } from '../src/client/EChartNode.tsx'
import { createChart } from '../src/client/echarts-lazy.ts'

vi.mock('../src/client/echarts-lazy.ts', async () => {
  // Keep the real preset→engine mapping so the mock stays honest about which
  // bundle a preset needs (progressive disclosure).
  const actual = await vi.importActual<typeof import('../src/client/echarts-lazy.ts')>('../src/client/echarts-lazy.ts')
  return { createChart: vi.fn(), CORE_PRESETS: actual.CORE_PRESETS }
})
beforeEach(() => {
  vi.mocked(createChart).mockReset()
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    disconnect() {}
  })
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function fakeInstance() {
  return { setOption: vi.fn(), resize: vi.fn(), dispose: vi.fn() }
}

describe('EChartNode: series palette', () => {
  it('keeps eight distinct fallback hues (host tokens may be absent)', () => {
    // The regression: every slot fell back to the single accent colour, so a
    // multi-series chart came out entirely blue.
    expect(SERIES_FALLBACK.length).toBeGreaterThanOrEqual(6)
    expect(new Set(SERIES_FALLBACK).size).toBe(SERIES_FALLBACK.length)
  })
})

describe('EChartNode: word cloud', () => {
  it('cycles explicit palette colors per word', async () => {
    vi.mocked(createChart).mockResolvedValue(fakeInstance())
    render(<EChartNode node={{ type: 'echart', preset: 'wordCloud', palette: ['#123456', '#abcdef'], data: [
      { label: 'A', value: 3 }, { label: 'B', value: 2 }, { label: 'C', value: 1 },
    ] }} />)
    await vi.waitFor(() => {
      expect(createChart).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ series: [expect.objectContaining({ data: [
        { name: 'A', value: 3, textStyle: { color: '#123456' } },
        { name: 'B', value: 2, textStyle: { color: '#abcdef' } },
        { name: 'C', value: 1, textStyle: { color: '#123456' } },
      ] })] }), expect.anything(), 'full')
    })
  })

  it('builds weighted words and loads the full engine', async () => {
    vi.mocked(createChart).mockResolvedValue(fakeInstance())
    render(<EChartNode node={{ type: 'echart', preset: 'wordCloud', data: [{ label: '系统', value: 80 }, { label: '用户', value: 30 }] }} />)
    await vi.waitFor(() => {
      expect(createChart).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
        series: [expect.objectContaining({ type: 'wordCloud', data: [expect.objectContaining({ name: '系统', value: 80 }), expect.objectContaining({ name: '用户', value: 30 })] })],
      }), expect.anything(), 'full')
    })
  })
})

describe('EChartNode: preset rendering', () => {
  it('renders data-genui-echart container for each preset', async () => {
    for (const preset of [
      'bar', 'line', 'area', 'pie', 'scatter',
      'radar', 'gauge', 'funnel', 'treemap', 'sankey', 'graph', 'heatmap', 'bigline',
    ] as const) {
      vi.mocked(createChart).mockImplementation(() => Promise.resolve(fakeInstance()))
      const node: GenuiEChart = { type: 'echart', preset, data: [{ label: 'a', value: 1 }] }
      const { container, unmount } = render(<EChartNode node={node} />)
      await vi.waitFor(() => {
        expect(container.querySelector('[data-genui-echart]')).not.toBeNull()
      })
      unmount()
    }
  })
})

describe('EChartNode: error fallback', () => {
  it('shows error fallback when engine load fails', async () => {
    vi.mocked(createChart).mockImplementation(() => Promise.reject(new Error('asset 404')))
    const node: GenuiEChart = { type: 'echart', preset: 'bar', data: [{ label: 'a', value: 1 }] }
    const { container } = render(<EChartNode node={node} />)
    await vi.waitFor(() => {
      expect(container.textContent).toContain('ECharts 渲染失败')
    }, { timeout: 3000 })
  })
})

describe('EChartNode: option vs preset', () => {
  it('option takes priority over preset', async () => {
    let capturedOption: unknown
    vi.mocked(createChart).mockImplementation((_el, option) => {
      capturedOption = option
      return Promise.resolve(fakeInstance())
    })
    const node: GenuiEChart = {
      type: 'echart',
      preset: 'bar',
      option: { title: { text: 'custom' } },
      data: [{ label: 'a', value: 1 }],
    }
    render(<EChartNode node={node} />)
    await vi.waitFor(() => {
      expect(capturedOption).toBeDefined()
    }, { timeout: 3000 })
    const opt = capturedOption as Record<string, unknown>
    expect(opt.title).toEqual({ text: 'custom' })
    expect(opt.xAxis).toBeUndefined()
  })
})

describe('EChartNode: title and height', () => {
  it('renders title when provided', async () => {
    vi.mocked(createChart).mockImplementation(() => Promise.resolve(fakeInstance()))
    const node: GenuiEChart = { type: 'echart', preset: 'bar', title: '销售趋势', data: [{ label: 'a', value: 1 }] }
    const { container } = render(<EChartNode node={node} />)
    await vi.waitFor(() => {
      expect(container.querySelector('[data-genui-echart]')).not.toBeNull()
    })
    expect(container.textContent).toContain('销售趋势')
  })

  it('applies custom height to canvas', async () => {
    vi.mocked(createChart).mockImplementation(() => Promise.resolve(fakeInstance()))
    const node: GenuiEChart = { type: 'echart', preset: 'bar', height: 500, data: [{ label: 'a', value: 1 }] }
    const { container } = render(<EChartNode node={node} />)
    await vi.waitFor(() => {
      expect(container.querySelector('[role="img"]')).not.toBeNull()
    })
    const canvas = container.querySelector('[role="img"]') as HTMLElement
    expect(canvas.style.height).toBe('500px')
  })

  it('defaults height to 300px', async () => {
    vi.mocked(createChart).mockImplementation(() => Promise.resolve(fakeInstance()))
    const node: GenuiEChart = { type: 'echart', preset: 'bar', data: [{ label: 'a', value: 1 }] }
    const { container } = render(<EChartNode node={node} />)
    await vi.waitFor(() => {
      expect(container.querySelector('[role="img"]')).not.toBeNull()
    })
    const canvas = container.querySelector('[role="img"]') as HTMLElement
    expect(canvas.style.height).toBe('300px')
  })
})

describe('EChartNode: accessibility', () => {
  it('renders role=img and aria-label with title', async () => {
    vi.mocked(createChart).mockImplementation(() => Promise.resolve(fakeInstance()))
    const node: GenuiEChart = { type: 'echart', preset: 'bar', title: '图表', data: [{ label: 'a', value: 1 }] }
    const { container } = render(<EChartNode node={node} />)
    await vi.waitFor(() => {
      expect(container.querySelector('[role="img"]')).not.toBeNull()
    })
    const canvas = container.querySelector('[role="img"]')
    expect(canvas?.getAttribute('aria-label')).toBe('图表')
  })

  it('renders aria-label fallback when no title', async () => {
    vi.mocked(createChart).mockImplementation(() => Promise.resolve(fakeInstance()))
    const node: GenuiEChart = { type: 'echart', preset: 'bar', data: [{ label: 'a', value: 1 }] }
    const { container } = render(<EChartNode node={node} />)
    await vi.waitFor(() => {
      expect(container.querySelector('[role="img"]')).not.toBeNull()
    })
    expect(container.querySelector('[role="img"]')?.getAttribute('aria-label')).toBe('ECharts chart')
  })
})

describe('EChartNode: scatter with CJK labels', () => {
  it('passes category xAxis with CJK labels (not value axis)', async () => {
    let capturedOption: unknown
    vi.mocked(createChart).mockImplementation((_el, option) => {
      capturedOption = option
      return Promise.resolve(fakeInstance())
    })
    const node: GenuiEChart = {
      type: 'echart',
      preset: 'scatter',
      data: [{ label: '一月', value: 10 }, { label: '二月', value: 20 }],
    }
    render(<EChartNode node={node} />)
    await vi.waitFor(() => {
      expect(capturedOption).toBeDefined()
    }, { timeout: 3000 })
    const opt = capturedOption as { xAxis?: { type?: string; data?: string[] } }
    expect(opt.xAxis?.type).toBe('category')
    expect(opt.xAxis?.data).toEqual(['一月', '二月'])
  })
})

describe('EChartNode: light/dark theme fallbacks & gridlines', () => {
  afterEach(() => {
    document.body.removeAttribute('data-ds-dark-theme')
    document.documentElement.removeAttribute('data-ds-dark-theme')
  })

  it('uses light-mode fallback colors when host tokens are absent and dark theme is not active', async () => {
    let capturedOption: unknown
    vi.mocked(createChart).mockImplementation((_el, option) => {
      capturedOption = option
      return Promise.resolve(fakeInstance())
    })
    render(<EChartNode node={{ type: 'echart', preset: 'line', data: [{ label: 'Q1', value: 12 }, { label: 'Q2', value: 24 }] }} />)
    await vi.waitFor(() => {
      expect(capturedOption).toBeDefined()
    })
    const opt = capturedOption as {
      tooltip?: { backgroundColor?: string; textStyle?: { color?: string } }
      yAxis?: { splitLine?: { lineStyle?: { color?: string; opacity?: number } } }
    }
    expect(opt.tooltip?.backgroundColor).toBe('#ffffff')
    expect(opt.tooltip?.textStyle?.color).toBe('#1f2329')
    expect(opt.yAxis?.splitLine?.lineStyle?.color).toBe('rgba(15,17,21,0.12)')
    expect(opt.yAxis?.splitLine?.lineStyle?.opacity).toBeUndefined()
  })

  it('uses dark-mode fallback colors when data-ds-dark-theme is active', async () => {
    document.body.setAttribute('data-ds-dark-theme', 'dark')
    let capturedOption: unknown
    vi.mocked(createChart).mockImplementation((_el, option) => {
      capturedOption = option
      return Promise.resolve(fakeInstance())
    })
    render(<EChartNode node={{ type: 'echart', preset: 'gauge', data: [{ label: '完成率', value: 72 }] }} />)
    await vi.waitFor(() => {
      expect(capturedOption).toBeDefined()
    })
    const opt = capturedOption as {
      series?: Array<{ axisLine?: { lineStyle?: { color?: [[number, string]] } } }>
    }
    expect(opt.series?.[0]?.axisLine?.lineStyle?.color).toEqual([[1, 'rgba(255,255,255,0.22)']])
  })

  it('removes 0.5 opacity attenuation on splitLine across bar, area, line, and scatter', async () => {
    for (const preset of ['bar', 'area', 'line', 'scatter'] as const) {
      let capturedOption: unknown
      vi.mocked(createChart).mockImplementation((_el, option) => {
        capturedOption = option
        return Promise.resolve(fakeInstance())
      })
      const { unmount } = render(<EChartNode node={{ type: 'echart', preset, data: [{ label: 'A', value: 10 }, { label: 'B', value: 20 }] }} />)
      await vi.waitFor(() => {
        expect(capturedOption).toBeDefined()
      })
      const opt = capturedOption as {
        xAxis?: { splitLine?: { lineStyle?: { opacity?: number } } }
        yAxis?: { splitLine?: { lineStyle?: { opacity?: number } } }
      }
      expect(opt.yAxis?.splitLine?.lineStyle?.opacity).toBeUndefined()
      expect(opt.xAxis?.splitLine?.lineStyle?.opacity).toBeUndefined()
      unmount()
    }
  })
})

describe('EChartNode: prefers-reduced-motion', () => {
  function stubReducedMotion(initialMatches: boolean) {
    let matches = initialMatches
    const listeners = new Set<(event: MediaQueryListEvent) => void>()
    const mql = {
      get matches() { return matches },
      media: '(prefers-reduced-motion: reduce)',
      addEventListener: vi.fn((_type: string, cb: (event: MediaQueryListEvent) => void) => {
        listeners.add(cb)
      }),
      removeEventListener: vi.fn((_type: string, cb: (event: MediaQueryListEvent) => void) => {
        listeners.delete(cb)
      }),
    }
    vi.stubGlobal('matchMedia', vi.fn(() => mql))
    return {
      mql,
      setMatches(next: boolean) {
        matches = next
        for (const cb of listeners) cb({ matches: next } as MediaQueryListEvent)
      },
    }
  }

  it('disables animation and gauge valueAnimation when prefers-reduced-motion matches', async () => {
    stubReducedMotion(true)
    let capturedOption: unknown
    vi.mocked(createChart).mockImplementation((_el, option) => {
      capturedOption = option
      return Promise.resolve(fakeInstance())
    })
    render(<EChartNode node={{ type: 'echart', preset: 'gauge', data: [{ label: '进度', value: 65 }] }} />)
    await vi.waitFor(() => {
      expect(capturedOption).toBeDefined()
    })
    const opt = capturedOption as {
      animation?: boolean
      series?: Array<{ detail?: { valueAnimation?: boolean } }>
    }
    expect(opt.animation).toBe(false)
    expect(opt.series?.[0]?.detail?.valueAnimation).toBe(false)
  })

  it('applies animation: false to custom option and reacts to matchMedia change events', async () => {
    const controller = stubReducedMotion(false)
    const inst = fakeInstance()
    let capturedOption: unknown
    vi.mocked(createChart).mockImplementation((_el, option) => {
      capturedOption = option
      return Promise.resolve(inst)
    })
    render(<EChartNode node={{ type: 'echart', option: { title: { text: 'custom' } } }} />)
    await vi.waitFor(() => {
      expect(capturedOption).toBeDefined()
    })
    expect((capturedOption as { animation?: boolean }).animation).toBeUndefined()

    controller.setMatches(true)
    await vi.waitFor(() => {
      expect(inst.setOption).toHaveBeenCalledWith(expect.objectContaining({ animation: false }), true)
    })
  })
})

