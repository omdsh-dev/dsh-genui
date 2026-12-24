// @vitest-environment jsdom
// EChartNode streaming engine upgrade (core -> full), React.memo sibling
// isolation, container font-size probe caching, and safe differential setOption.
import { act, cleanup, render, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { init, setPlatformAPI, type EChartsOption } from 'echarts'
import { EChartNode } from '../src/client/EChartNode.tsx'
import { GenuiBlock } from '../src/client/GenuiBlock.tsx'
import { createChart } from '../src/client/echarts-lazy.ts'
import type { GenuiEChart, GenuiSpec } from '../src/client/spec.ts'

vi.mock('../src/client/echarts-lazy.ts', () => ({ createChart: vi.fn() }))

setPlatformAPI({ measureText: text => ({ width: text.length * 8 }) })

beforeEach(() => {
  vi.mocked(createChart).mockReset()
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    disconnect() {}
  })
})

afterEach(() => {
  cleanup()
  document.body.style.removeProperty('--dsh-content-font-size')
  document.body.removeAttribute('data-ds-dark-theme')
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('EChartNode: one-way engine upgrade (core -> full)', () => {
  it('upgrades from echarts-core to echarts-full when preset: "radar" arrives after data, disposing old instance', async () => {
    const coreInst = { setOption: vi.fn(), resize: vi.fn(), dispose: vi.fn() }
    const fullInst = { setOption: vi.fn(), resize: vi.fn(), dispose: vi.fn() }
    vi.mocked(createChart)
      .mockResolvedValueOnce(coreInst)
      .mockResolvedValueOnce(fullInst)

    const partial: GenuiEChart = {
      type: 'echart',
      data: [{ label: '速度', value: 80 }, { label: '耐力', value: 70 }, { label: '力量', value: 90 }],
    }
    const { rerender } = render(<EChartNode node={partial} />)
    await waitFor(() => expect(createChart).toHaveBeenCalledTimes(1))
    expect(createChart).toHaveBeenLastCalledWith(expect.anything(), expect.anything(), expect.anything(), 'core')

    // Streaming chunk completes with preset: 'radar'
    const fullRadar: GenuiEChart = { ...partial, preset: 'radar' }
    rerender(<EChartNode node={fullRadar} />)

    await waitFor(() => expect(createChart).toHaveBeenCalledTimes(2))
    expect(coreInst.dispose).toHaveBeenCalledTimes(1)
    expect(createChart).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ series: [expect.objectContaining({ type: 'radar' })] }),
      expect.anything(),
      'full',
    )

    // Switching back to a core preset must NOT downgrade from full -> core.
    rerender(<EChartNode node={{ ...partial, preset: 'bar' }} />)
    await waitFor(() => expect(fullInst.setOption).toHaveBeenCalled())
    expect(createChart).toHaveBeenCalledTimes(2)
    expect(fullInst.dispose).not.toHaveBeenCalled()
  })

  it('upgrades from core to full when custom option arrives late, and disposes late-resolving core instance', async () => {
    let resolveCore!: (inst: { setOption: ReturnType<typeof vi.fn>; resize: ReturnType<typeof vi.fn>; dispose: ReturnType<typeof vi.fn> }) => void
    const coreInst = { setOption: vi.fn(), resize: vi.fn(), dispose: vi.fn() }
    const fullInst = { setOption: vi.fn(), resize: vi.fn(), dispose: vi.fn() }
    vi.mocked(createChart)
      .mockImplementationOnce(() => new Promise(r => { resolveCore = r }))
      .mockResolvedValueOnce(fullInst)

    const { rerender } = render(<EChartNode node={{ type: 'echart', data: [{ label: 'A', value: 1 }] }} />)
    await waitFor(() => expect(createChart).toHaveBeenCalledTimes(1))

    // Custom option arrives before core finished loading
    rerender(<EChartNode node={{ type: 'echart', option: { series: [{ type: 'pie', data: [{ name: 'A', value: 1 }] }] } }} />)
    await waitFor(() => expect(createChart).toHaveBeenCalledTimes(2))
    expect(createChart).toHaveBeenLastCalledWith(expect.anything(), expect.anything(), expect.anything(), 'full')

    // Core resolves late -> must be disposed immediately
    await act(async () => {
      resolveCore(coreInst)
      await Promise.resolve()
    })
    expect(coreInst.dispose).toHaveBeenCalledTimes(1)
  })
})

describe('EChartNode: memo isolation & font-size probe caching', () => {
  it('skips setOption and font-size <span> probes when sibling nodes stream in GenuiBlock', async () => {
    const inst = { setOption: vi.fn(), resize: vi.fn(), dispose: vi.fn() }
    vi.mocked(createChart).mockResolvedValue(inst)

    const baseChart: GenuiEChart = {
      type: 'echart',
      preset: 'bar',
      data: [{ label: 'Q1', value: 10 }, { label: 'Q2', value: 20 }],
    }
    const spec1: GenuiSpec = {
      items: [baseChart, { type: 'text', content: '正在分析...' }],
    }
    const { container, rerender } = render(<GenuiBlock spec={spec1} />)
    await waitFor(() => expect(inst.setOption).toHaveBeenCalledTimes(1))

    const chartEl = container.querySelector('[role="img"]') as HTMLElement
    expect(chartEl).not.toBeNull()
    const appendSpy = vi.spyOn(chartEl, 'appendChild')

    // Sibling text & stat stream in, while chart node is a freshly cloned object with identical content
    const spec2: GenuiSpec = {
      items: [
        JSON.parse(JSON.stringify(baseChart)) as GenuiEChart,
        { type: 'text', content: '正在分析... Q2 环比增长 100%' },
        { type: 'stat', label: '增长率', value: '+100%' },
      ],
    }
    rerender(<GenuiBlock spec={spec2} />)

    expect(inst.setOption).toHaveBeenCalledTimes(1)
    expect(appendSpy).not.toHaveBeenCalled()

    // Updating chart data itself reuses cached font sizes (zero new <span> probes on chartEl)
    const spec3: GenuiSpec = {
      items: [
        { ...baseChart, data: [...baseChart.data!, { label: 'Q3', value: 30 }] },
        { type: 'text', content: '正在分析... Q2 环比增长 100%' },
      ],
    }
    rerender(<GenuiBlock spec={spec3} />)
    await waitFor(() => expect(inst.setOption).toHaveBeenCalledTimes(2))
    expect(appendSpy).not.toHaveBeenCalled()
  })
})

describe('EChartNode: safe differential setOption', () => {
  it('honors an explicit change of range even if the zoom type stays the same', async () => {
    const setOption = vi.fn()
    vi.mocked(createChart).mockResolvedValue({ setOption, resize: vi.fn(), dispose: vi.fn() })
    const node = (start: number): GenuiEChart => ({
      type: 'echart',
      option: { xAxis: {}, yAxis: {}, series: [{ type: 'line', data: [1, 2, 3] }], dataZoom: [{ type: 'inside', start, end: 90 }] },
    })
    const { rerender } = render(<EChartNode node={node(10)} />)
    await waitFor(() => expect(setOption).toHaveBeenCalled())
    rerender(<EChartNode node={node(45)} />)
    expect(setOption).toHaveBeenLastCalledWith(expect.objectContaining({
      dataZoom: [expect.objectContaining({ type: 'inside', start: 45, end: 90 })],
    }), true)
  })

  it('preserves user dataZoom and legend.selected on same-structure data append, and resets on destructive changes', async () => {
    const chart = init(null, null, { renderer: 'svg', ssr: true, width: 600, height: 300 })
    const setOption = vi.fn((option: unknown, notMerge?: boolean) => chart.setOption(option as EChartsOption, notMerge))
    vi.mocked(createChart).mockImplementation((_el, option) => {
      setOption(option)
      return Promise.resolve({ setOption, resize: () => chart.resize(), dispose: () => chart.dispose() })
    })

    const initial: GenuiEChart = {
      type: 'echart',
      preset: 'bigline',
      series: [
        { label: 'A', data: [{ label: '1月', value: 10 }, { label: '2月', value: 20 }, { label: '3月', value: 30 }] },
        { label: 'B', data: [{ label: '1月', value: 15 }, { label: '2月', value: 25 }, { label: '3月', value: 35 }] },
      ],
    }
    const { rerender } = render(<EChartNode node={initial} />)
    await waitFor(() => expect(setOption).toHaveBeenCalledTimes(2))

    // User interacts: hides series A and zooms into [25, 75]
    chart.dispatchAction({ type: 'legendUnSelect', name: 'A' })
    chart.dispatchAction({ type: 'dataZoom', dataZoomIndex: 0, start: 25, end: 75 })

    // Streaming appends a new data point with the same structure
    const appended: GenuiEChart = {
      type: 'echart',
      preset: 'bigline',
      series: [
        { label: 'A', data: [{ label: '1月', value: 10 }, { label: '2月', value: 20 }, { label: '3月', value: 30 }, { label: '4月', value: 40 }] },
        { label: 'B', data: [{ label: '1月', value: 15 }, { label: '2月', value: 25 }, { label: '3月', value: 35 }, { label: '4月', value: 45 }] },
      ],
    }
    rerender(<EChartNode node={appended} />)
    await waitFor(() => expect(setOption).toHaveBeenCalledTimes(3))
    expect(setOption).toHaveBeenLastCalledWith(expect.anything(), false)

    const live = chart.getOption()
    expect(live).toMatchObject({
      legend: [{ selected: { A: false, B: true } }],
      series: [{ data: [10, 20, 30, 40] }, { data: [15, 25, 35, 45] }],
    })
    expect(live.dataZoom).toEqual(expect.arrayContaining([expect.objectContaining({ start: 25, end: 75 })]))

    // Destructive change 1: series count shrinks (2 -> 1) must use notMerge: true
    const shrunk: GenuiEChart = {
      type: 'echart',
      preset: 'bigline',
      series: [
        { label: 'A', data: [{ label: '1月', value: 10 }, { label: '2月', value: 20 }] },
      ],
    }
    rerender(<EChartNode node={shrunk} />)
    await waitFor(() => expect(setOption).toHaveBeenCalledTimes(4))
    expect(setOption).toHaveBeenLastCalledWith(expect.anything(), true)
    expect((chart.getOption().series as unknown[]).length).toBe(1)

    // Destructive change 2: preset switches from bigline -> pie must use notMerge: true and clear axes
    const switchedToPie: GenuiEChart = {
      type: 'echart',
      preset: 'pie',
      data: [{ label: 'X', value: 60 }, { label: 'Y', value: 40 }],
    }
    rerender(<EChartNode node={switchedToPie} />)
    await waitFor(() => expect(setOption).toHaveBeenCalledTimes(5))
    expect(setOption).toHaveBeenLastCalledWith(expect.anything(), true)
    expect(chart.getOption().xAxis).toBeUndefined()
    expect(chart.getOption().series).toMatchObject([{ type: 'pie' }])
  })
})
