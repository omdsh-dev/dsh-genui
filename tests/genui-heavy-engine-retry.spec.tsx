// @vitest-environment jsdom
// In-place ErrorNotice retry & 3-second cooldown bypass across all four heavy
// async engine components: EChartNode, MapNode, MermaidNode, and Scene3DNode.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

async function pinZhLocale(): Promise<void> {
  const { setLocale } = await import('../src/client/i18n/index.ts')
  setLocale('zh')
}

async function flushMicrotasks(): Promise<void> {
  await act(async () => {
    for (let i = 0; i < 6; i++) await Promise.resolve()
  })
}

beforeEach(async () => {
  vi.resetModules()
  await pinZhLocale()
  document.head.innerHTML = ''
  for (const frame of document.querySelectorAll('iframe[data-genui-mermaid-measure]')) frame.remove()
  delete (window as unknown as Record<string, unknown>).__GenuiAssets__
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    disconnect() {}
  })
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  document.head.innerHTML = ''
  for (const frame of document.querySelectorAll('iframe[data-genui-mermaid-measure]')) frame.remove()
  delete (window as unknown as Record<string, unknown>).__GenuiAssets__
})

describe('Heavy engine ErrorNotice retry with 500ms cooldown bypass', () => {
  it('EChartNode: shows ErrorNotice retry on failure, bypasses 3s cooldown within 500ms, handles consecutive failures, and recovers', async () => {
    vi.useFakeTimers()
    const { EChartNode } = await import('../src/client/EChartNode.tsx')
    const setOption = vi.fn()
    const dispose = vi.fn()
    const createChartApi = vi.fn(() => ({ setOption, resize: vi.fn(), dispose }))

    const { container } = render(
      <EChartNode node={{ type: 'echart', preset: 'bar', data: [{ label: 'A', value: 10 }] }} />,
    )

    // 1st attempt fails -> ErrorNotice with "重试" button.
    const script1 = document.head.querySelector('script')!
    expect(script1.getAttribute('src')).toContain('echarts-core.js')
    await act(async () => { script1.dispatchEvent(new Event('error')) })
    expect(screen.getByRole('alert').textContent).toContain('ECharts 渲染失败')
    const retryBtn1 = screen.getByRole('button', { name: '重试' })

    // 2nd attempt within 500ms bypasses cooldown, fails again cleanly.
    vi.advanceTimersByTime(500)
    await act(async () => { fireEvent.click(retryBtn1) })
    const script2 = document.head.querySelector('script')!
    expect(script2).not.toBeNull()
    await act(async () => { script2.dispatchEvent(new Event('error')) })
    expect(screen.getByRole('alert').textContent).toContain('ECharts 渲染失败')

    // 3rd attempt within 500ms succeeds -> chart ready.
    vi.advanceTimersByTime(500)
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '重试' })) })
    const script3 = document.head.querySelector('script')!
    expect(script3).not.toBeNull()
    ;(window as unknown as Record<string, unknown>).__GenuiAssets__ = {
      echartsCore: { createChart: createChartApi },
    }
    await act(async () => { script3.dispatchEvent(new Event('load')) })

    expect(screen.queryByRole('alert')).toBeNull()
    expect(createChartApi).toHaveBeenCalledTimes(1)
    expect(container.querySelector('[role="img"]')).not.toBeNull()
  })

  it('MapNode: recovers from script load failure within 500ms and from webglcontextlost while keeping aria-describedby target', async () => {
    vi.useFakeTimers()
    const { MapNode } = await import('../src/client/blocks/map.tsx')
    const destroy = vi.fn()
    let latestOptions: { onReady(): void; onError(): void } | undefined
    const mountMap = vi.fn((_el, _node, _sel, opts: { onReady(): void; onError(): void }) => {
      latestOptions = opts
      opts.onReady()
      return { update: vi.fn(), select: vi.fn(), reset: vi.fn(), zoom: vi.fn(), resize: vi.fn(), destroy }
    })

    const { container } = render(
      <MapNode node={{ type: 'map', locations: [{ id: 'a', label: '北京', coordinates: [116.4, 39.9] }] }} />,
    )

    // 1. Script load failure -> ErrorNotice inside aria-describedby status container.
    const script1 = document.head.querySelector('script')!
    expect(script1.getAttribute('src')).toContain('maplibre.js')
    await act(async () => { script1.dispatchEvent(new Event('error')) })

    const canvas = container.querySelector('[role="region"]')!
    const statusId = canvas.getAttribute('aria-describedby')!
    const statusEl = document.getElementById(statusId)
    expect(statusEl).not.toBeNull()
    expect(screen.getByRole('status')).toBe(statusEl)
    expect(statusEl!.textContent).toContain('地图不可用')

    // 2. Retry within 500ms bypasses cooldown and succeeds.
    vi.advanceTimersByTime(500)
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '重试' })) })
    const script2 = document.head.querySelector('script')!
    expect(script2).not.toBeNull()
    ;(window as unknown as Record<string, unknown>).__GenuiAssets__ = {
      maplibre: { mountMap },
    }
    await act(async () => { script2.dispatchEvent(new Event('load')) })
    expect(screen.queryByRole('button', { name: '重试' })).toBeNull()
    expect(mountMap).toHaveBeenCalledTimes(1)

    // 3. Simulate webglcontextlost -> onError -> ErrorNotice retry -> remounts cleanly.
    await act(async () => { latestOptions!.onError() })
    expect(destroy).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('status').textContent).toContain('地图不可用')

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '重试' })) })
    expect(screen.queryByRole('button', { name: '重试' })).toBeNull()
    expect(mountMap).toHaveBeenCalledTimes(2)
  })

  it('MermaidNode: keeps source <pre> alongside ErrorNotice retry and bypasses 3s cooldown within 500ms', async () => {
    vi.useFakeTimers()
    const { MermaidNode } = await import('../src/client/blocks/advanced.tsx')
    const renderMermaidApi = vi.fn(async () => '<svg><text>ok</text></svg>')

    const { container } = render(<MermaidNode node={{ type: 'mermaid', code: 'graph TD\nA-->B' }} />)
    await vi.advanceTimersByTimeAsync(0)

    const frame1 = document.querySelector<HTMLIFrameElement>('iframe[data-genui-mermaid-measure]')!
    expect(frame1).not.toBeNull()
    await act(async () => {
      frame1.contentDocument!.head.querySelector('script')!.dispatchEvent(new Event('error'))
    })

    expect(screen.getByRole('alert').textContent).toContain('图表渲染失败')
    expect(container.querySelector('pre')?.textContent).toContain('graph TD')

    // Retry within 500ms bypasses cooldown and renders SVG.
    await vi.advanceTimersByTimeAsync(500)
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '重试' })) })
    await vi.advanceTimersByTimeAsync(0)

    const frame2 = document.querySelector<HTMLIFrameElement>('iframe[data-genui-mermaid-measure]')!
    expect(frame2).not.toBeNull()
    ;(frame2.contentDocument!.defaultView as unknown as Record<string, unknown>).__GenuiAssets__ = {
      mermaid: { renderMermaid: renderMermaidApi },
    }
    await act(async () => {
      frame2.contentDocument!.head.querySelector('script')!.dispatchEvent(new Event('load'))
    })
    await vi.runAllTimersAsync()

    expect(screen.queryByRole('alert')).toBeNull()
    expect(container.querySelector('[data-genui-mermaid]')?.innerHTML).toContain('ok')
  })

  it('Scene3DNode: recovers from script load failure within 500ms and from webglcontextlost without duplicate alert regions', async () => {
    await import('../src/client/scene3d-lazy.ts')
    vi.useFakeTimers()
    const { Scene3DNode } = await import('../src/client/blocks/advanced.tsx')
    const dispose1 = vi.fn()
    const dispose2 = vi.fn()
    let latestOptions: { onContextLost?: () => void } | undefined
    const mountSceneApi = vi.fn(async (_el, _scene, opts?: { onContextLost?: () => void }) => {
      latestOptions = opts
      return mountSceneApi.mock.calls.length === 1 ? dispose1 : dispose2
    })

    render(<Scene3DNode node={{ type: 'scene3d', meshes: [{ shape: 'box' }] }} />)
    await flushMicrotasks()
    expect(document.head.querySelector('script')).not.toBeNull()

    // 1. Initial script failure -> single ErrorNotice alert with retry button.
    await act(async () => { document.head.querySelector('script')!.dispatchEvent(new Event('error')) })
    await flushMicrotasks()
    expect(screen.getAllByRole('alert')).toHaveLength(1)
    expect(screen.getByRole('alert').textContent).toContain('3D 渲染失败')

    // 2. Retry within 500ms bypasses cooldown and mounts scene.
    vi.advanceTimersByTime(500)
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '重试' })) })
    await flushMicrotasks()
    expect(document.head.querySelector('script')).not.toBeNull()
    ;(window as unknown as Record<string, unknown>).__GenuiAssets__ = {
      three: { mountScene: mountSceneApi },
    }
    await act(async () => { document.head.querySelector('script')!.dispatchEvent(new Event('load')) })
    await flushMicrotasks()
    expect(mountSceneApi).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('alert')).toBeNull()

    // 3. WebGL context lost -> ErrorNotice retry disposes old handle and remounts.
    await act(async () => { latestOptions?.onContextLost?.() })
    expect(screen.getAllByRole('alert')).toHaveLength(1)

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '重试' })) })
    await flushMicrotasks()
    expect(mountSceneApi).toHaveBeenCalledTimes(2)
    expect(dispose1).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('alert')).toBeNull()
  })
})
