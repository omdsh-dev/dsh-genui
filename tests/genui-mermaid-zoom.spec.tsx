// @vitest-environment jsdom
/**
 * Mermaid 节点的点击放大验收。
 *
 * 断言的是用户可见的 DOM 与几何结果，不是内部状态：完成态才有入口、
 * 打开后弹层里确实是矢量图、滚轮/拖拽改变 transform、关闭后焦点回去。
 * renderMermaid 被 mock，既避开 jsdom 没有 getBBox 的问题，也用来守护
 * 「弹层不得触发第二次 Mermaid 渲染」这条性能红线（上游 #443）。
 */
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

const { renderMermaidMock } = vi.hoisted(() => ({ renderMermaidMock: vi.fn() }))
vi.mock('../src/client/mermaid-lazy.ts', () => ({ renderMermaid: renderMermaidMock }))

import { MermaidNode } from '../src/client/blocks/advanced.tsx'
import type { GenuiMermaid } from '../src/client/spec.ts'

const SVG_A = '<svg viewBox="0 0 400 200" xmlns="http://www.w3.org/2000/svg"><g><rect x="10" y="10" width="100" height="40"/><text x="20" y="35">A</text></g></svg>'
const SVG_B = '<svg viewBox="0 0 400 200" xmlns="http://www.w3.org/2000/svg"><g><rect x="10" y="10" width="100" height="40"/><text x="20" y="35">B</text></g></svg>'
const SVG_LINK = '<svg viewBox="0 0 400 200" xmlns="http://www.w3.org/2000/svg"><a href="https://example.com/"><rect x="10" y="10" width="100" height="40"/><text x="20" y="35">A</text></a><circle cx="300" cy="100" r="20"/></svg>'

const node = (code: string): GenuiMermaid => ({ type: 'mermaid', code })

afterEach(() => {
  cleanup()
  renderMermaidMock.mockReset()
  vi.restoreAllMocks()
  delete (document as unknown as Record<string, unknown>).fullscreenElement
  delete (document as unknown as Record<string, unknown>).exitFullscreen
  delete (Element.prototype as unknown as Record<string, unknown>).requestFullscreen
})

/** jsdom 没有全屏 API：只补上按钮会调用的那三个成员与 fullscreenchange 事件。 */
function mockFullscreen() {
  let current: Element | null = null
  const exit = vi.fn(() => {
    current = null
    document.dispatchEvent(new Event('fullscreenchange'))
    return Promise.resolve()
  })
  Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => current })
  Object.defineProperty(document, 'exitFullscreen', { configurable: true, value: exit })
  const request = vi.fn(function (this: Element) {
    current = this
    document.dispatchEvent(new Event('fullscreenchange'))
    return Promise.resolve()
  })
  // 真实浏览器里 requestFullscreen 在 Element.prototype 上，jsdom 没有。
  Object.defineProperty(Element.prototype, 'requestFullscreen', { configurable: true, value: request })
  return { request, exit }
}

async function ready(svg: string = SVG_A) {
  renderMermaidMock.mockResolvedValue(svg)
  const view = render(<MermaidNode node={node('graph TD\nA --> B')} />)
  await waitFor(() => expect(view.container.querySelector('[data-genui-mermaid]')).not.toBeNull())
  return view
}

function opener(view: ReturnType<typeof render>): HTMLButtonElement {
  const button = view.container.querySelector<HTMLButtonElement>('button[aria-haspopup="dialog"]')
  if (button === null) throw new Error('放大入口缺失')
  return button
}

function dialog(view: ReturnType<typeof render>): HTMLDialogElement {
  const element = view.container.querySelector('dialog')
  if (element === null) throw new Error('预览对话框缺失')
  return element
}

function surface(view: ReturnType<typeof render>): HTMLElement {
  const element = view.container.querySelector<HTMLElement>('[data-genui-mermaid-surface]')
  if (element === null) throw new Error('缩放图层缺失')
  return element
}

describe('Mermaid click-to-zoom', () => {
  it('只在图表渲染完成后提供放大入口，失败态不提供', async () => {
    renderMermaidMock.mockResolvedValue(SVG_A)
    const loading = render(<MermaidNode node={node('graph TD\nA --> B')} />)
    expect(loading.container.querySelector('button[aria-haspopup="dialog"]')).toBeNull()
    await waitFor(() => expect(loading.container.querySelector('button[aria-haspopup="dialog"]')).not.toBeNull())
    expect(loading.container.querySelector('button[aria-haspopup="dialog"]')?.getAttribute('aria-label')).toBe('放大图表')
    expect(loading.container.querySelector('svg')?.getAttribute('viewBox')).toBe('0 0 400 200')
    loading.unmount()

    renderMermaidMock.mockRejectedValue(new Error('bad syntax'))
    const failed = render(<MermaidNode node={node('bad')} />)
    await waitFor(() => expect(failed.container.textContent).toContain('图表渲染失败，已显示源码'))
    expect(failed.container.querySelector('button[aria-haspopup="dialog"]')).toBeNull()
    expect(failed.container.querySelector('dialog')).toBeNull()
  })

  it('点击后在原生对话框显示同一份 SVG，不重跑 Mermaid，打开前不挂载副本', async () => {
    const view = await ready()
    const pane = dialog(view)
    // 工具栏图标常驻，只有实际图表需要按打开状态挂载。
    expect(pane.querySelector('[data-genui-mermaid-surface] svg')).toBeNull()
    expect(pane.hasAttribute('open')).toBe(false)

    const button = opener(view)
    fireEvent.click(button)

    expect(pane.hasAttribute('open')).toBe(true)
    expect(pane.querySelector('[data-genui-mermaid-surface] svg')?.outerHTML).toContain('viewBox="0 0 400 200"')
    expect(pane.querySelector('[data-genui-mermaid-surface] svg')?.textContent).toContain('A')
    expect(renderMermaidMock).toHaveBeenCalledTimes(1)
    expect(document.activeElement?.getAttribute('aria-label')).toBe('关闭图表预览')
  })

  it('Esc、关闭按钮与遮罩点击都能关闭，并把焦点还给放大按钮', async () => {
    const view = await ready()
    const button = opener(view)
    const pane = dialog(view)
    fireEvent.click(button)

    fireEvent(pane, new Event('cancel', { cancelable: true }))
    expect(pane.hasAttribute('open')).toBe(false)
    expect(document.activeElement).toBe(button)

    fireEvent.click(button)
    fireEvent.click(pane.querySelector<HTMLButtonElement>('button[aria-label="关闭图表预览"]')!)
    expect(pane.hasAttribute('open')).toBe(false)
    expect(document.activeElement).toBe(button)

    fireEvent.click(button)
    // jsdom 的 dialog 没有布局，坐标取框外来模拟点在 ::backdrop 上。
    fireEvent.click(pane, { clientX: -1, clientY: -1 })
    expect(pane.hasAttribute('open')).toBe(false)
    expect(document.activeElement).toBe(button)
  })

  it('滚轮缩放改变比例并阻止滚动透传', async () => {
    const view = await ready()
    fireEvent.click(opener(view))
    const pane = dialog(view)
    const stage = pane.querySelector<HTMLElement>('[data-genui-mermaid-stage]')!
    const layer = surface(view)

    expect(layer.style.transform).toContain('scale(1)')
    const wheel = new WheelEvent('wheel', { deltaY: -120, bubbles: true, cancelable: true })
    Object.defineProperty(wheel, 'timeStamp', { value: 100 })
    fireEvent(stage, wheel)
    expect(wheel.defaultPrevented).toBe(true)
    expect(layer.style.transform).toContain('scale(1.25)')

    const wheelOut = new WheelEvent('wheel', { deltaY: 120, bubbles: true, cancelable: true })
    Object.defineProperty(wheelOut, 'timeStamp', { value: 180 })
    fireEvent(stage, wheelOut)
    expect(layer.style.transform).toContain('scale(1)')
  })

  it('微小滚动仍然缩放，但连续微小输入的幅度更低', async () => {
    const view = await ready()
    fireEvent.click(opener(view))
    const stage = dialog(view).querySelector<HTMLElement>('[data-genui-mermaid-stage]')!
    const layer = surface(view)
    const scale = () => Number(layer.style.transform.match(/scale\(([^)]+)\)/)?.[1])

    fireEvent.wheel(stage, { deltaY: -1 })
    expect(scale()).toBeGreaterThan(1)
    expect(scale()).toBeLessThan(1.0016)
    for (let i = 1; i < 12; i++) fireEvent.wheel(stage, { deltaY: -1 })
    expect(scale()).toBeGreaterThan(1.015)
    expect(scale()).toBeLessThan(1.02)

    for (let i = 0; i < 12; i++) fireEvent.wheel(stage, { deltaY: 1 })
    expect(scale()).toBeCloseTo(1, 10)
  })

  it('限制桌面连续高频滚动的缩放速度', async () => {
    const view = await ready()
    fireEvent.click(opener(view))
    const stage = dialog(view).querySelector<HTMLElement>('[data-genui-mermaid-stage]')!
    // A recorded macOS burst begins with small deltas and then produces
    // 7–31 pixel events roughly every 8 ms, including the decaying tail.
    const deltas = [1, 16, 2, 26, 3, 29, 2, 31, 8, 7, 12, 4, 7, 6, 11, 14,
      30, 15, 16, 18, 19, 17, 17, 15, 15, 15, 13, 13, 13, 12, 11, 11, 11,
      10, 10, 9, 8, 8, 8, 8, 7, 7, 7]
    const scale = () => Number(surface(view).style.transform.match(/scale\(([^)]+)\)/)?.[1])
    const scroll = (direction: number, start: number) => deltas.map((deltaY, index) => {
      const event = new WheelEvent('wheel', { deltaY: direction * deltaY, bubbles: true, cancelable: true })
      Object.defineProperty(event, 'timeStamp', { value: start + index * 8 })
      fireEvent(stage, event)
      return scale()
    })

    const trace = scroll(1, 100)
    // More response in the first 90 ms, a slightly higher peak, and less
    // movement in the last nine events where the input tapers off.
    expect(trace[11]).toBeLessThan(0.88)
    const peakStep = Math.min(...trace.slice(1).map((value, i) => value / trace[i]!))
    expect(peakStep).toBeGreaterThan(0.976)
    expect(peakStep).toBeLessThan(0.983)
    expect(trace[42]! / trace[34]!).toBeGreaterThan(0.91)
    expect(scale()).toBeGreaterThan(0.5)
    expect(scale()).toBeLessThan(0.65)
    scroll(-1, 600)
    expect(scale()).toBeCloseTo(1, 10)
  })

  it('工具栏放大、缩小、重置回到 1 倍零位移', async () => {
    const view = await ready()
    fireEvent.click(opener(view))
    const pane = dialog(view)
    const layer = surface(view)

    fireEvent.click(pane.querySelector<HTMLButtonElement>('button[aria-label="放大"]')!)
    expect(layer.style.transform).toContain('scale(1.25)')
    fireEvent.click(pane.querySelector<HTMLButtonElement>('button[aria-label="缩小"]')!)
    expect(layer.style.transform).toContain('scale(1)')
    fireEvent.click(pane.querySelector<HTMLButtonElement>('button[aria-label="放大"]')!)
    fireEvent.click(pane.querySelector<HTMLButtonElement>('button[aria-label="重置"]')!)
    expect(layer.style.transform).toContain('scale(1)')
    expect(layer.style.transform).toContain('translate(0px, 0px)')
  })

  it('拖拽平移改变位移', async () => {
    const view = await ready()
    fireEvent.click(opener(view))
    const pane = dialog(view)
    const stage = pane.querySelector<HTMLElement>('[data-genui-mermaid-stage]')!
    const layer = surface(view)

    fireEvent.pointerDown(stage, { clientX: 100, clientY: 100, pointerId: 1 })
    fireEvent.pointerMove(stage, { clientX: 140, clientY: 130, pointerId: 1 })
    fireEvent.pointerUp(stage, { clientX: 140, clientY: 130, pointerId: 1 })

    expect(layer.style.transform).toContain('translate(40px, 30px)')
  })

  it('图里的链接与选中的文字都不触发放大，点击空白处才放大', async () => {
    renderMermaidMock.mockResolvedValue(SVG_LINK)
    const view = render(<MermaidNode node={node('graph TD\nA --> B')} />)
    await waitFor(() => expect(view.container.querySelector('[data-genui-mermaid]')).not.toBeNull())
    const diagram = view.container.querySelector<HTMLElement>('[data-genui-mermaid] svg')!.parentElement!

    fireEvent.click(view.container.querySelector('a[href]')!, { bubbles: true })
    expect(dialog(view).hasAttribute('open')).toBe(false)

    const selection = window.getSelection()
    const range = document.createRange()
    range.selectNodeContents(view.container.querySelector('text')!)
    selection?.removeAllRanges()
    selection?.addRange(range)
    fireEvent.click(diagram, { bubbles: true })
    expect(dialog(view).hasAttribute('open')).toBe(false)
    selection?.removeAllRanges()

    fireEvent.click(view.container.querySelector('circle')!, { bubbles: true })
    expect(dialog(view).hasAttribute('open')).toBe(true)
  })

  it('迟到的 close 事件不会关掉刚重新打开的弹层', async () => {
    const view = await ready()
    const button = opener(view)
    const pane = dialog(view)
    fireEvent.click(button)
    fireEvent.click(pane.querySelector<HTMLButtonElement>('button[aria-label="关闭图表预览"]')!)
    expect(pane.hasAttribute('open')).toBe(false)

    fireEvent.click(button)
    expect(pane.hasAttribute('open')).toBe(true)
    // 上一次 close() 排队派发的事件晚到时，dialog 已经重新打开。
    fireEvent(pane, new Event('close'))
    expect(pane.hasAttribute('open')).toBe(true)
  })

  it('源码变化时收起旧图，弹层不自动重开，新图渲染完成后才再次提供放大入口', async () => {
    const view = await ready()
    const button = opener(view)
    fireEvent.click(button)
    expect(dialog(view).querySelector('[data-genui-mermaid-surface] svg')?.textContent).toContain('A')

    renderMermaidMock.mockResolvedValue(SVG_B)
    view.rerender(<MermaidNode node={node('graph TD\nC --> D')} />)
    expect(view.container.querySelector('button[aria-haspopup="dialog"]')).toBeNull()
    expect(view.container.querySelector('dialog')).toBeNull()

    await waitFor(() => expect(view.container.querySelector('button[aria-haspopup="dialog"]')).not.toBeNull())
    expect(dialog(view).hasAttribute('open')).toBe(false)
    expect(dialog(view).querySelector('[data-genui-mermaid-surface] svg')).toBeNull()
    fireEvent.click(opener(view))
    expect(dialog(view).querySelector('[data-genui-mermaid-surface] svg')?.textContent).toContain('B')
  })

  it('工具栏多出全屏按钮；环境不支持全屏时禁用并说明原因', async () => {
    const view = await ready()
    fireEvent.click(opener(view))
    const pane = dialog(view)
    // WCAG 2.5.7: shared ViewportControls adds single-pointer directional pan buttons alongside zoom/reset.
    expect([...pane.querySelectorAll('button')].map(b => b.getAttribute('aria-label')))
      .toEqual(['向左平移', '向上平移', '向下平移', '向右平移', '缩小', '放大', '重置', '导出 SVG', '导出 PNG', '全屏查看', '关闭图表预览'])
    const fullscreen = pane.querySelector<HTMLButtonElement>('button[aria-label="全屏查看"]')!
    expect(fullscreen.disabled).toBe(true)
    expect(fullscreen.title).toBe('当前环境不支持全屏')
    expect(fullscreen.textContent).toBe('全屏')
  })

  it('点击全屏进入原生全屏，Esc 先退出全屏而不关闭，再按 Esc 才关闭', async () => {
    const { request, exit } = mockFullscreen()
    const view = await ready()
    fireEvent.click(opener(view))
    const pane = dialog(view)
    const button = pane.querySelector<HTMLButtonElement>('button[aria-label="全屏查看"]')!
    const shell = pane.querySelector<HTMLElement>('[data-genui-mermaid-shell]')!
    expect(button.disabled).toBe(false)

    fireEvent.click(button)
    await waitFor(() => expect(document.fullscreenElement).toBe(shell))
    expect(request).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(pane.querySelector('button[aria-label="退出全屏"]')).not.toBeNull())
    expect(shell.className).toContain('fullscreen')
    expect(shell.querySelector(':scope > p')?.textContent).toBe('滚轮缩放 · 拖拽平移 · Esc 退出全屏')
    expect(document.activeElement).toBe(pane.querySelector('button[aria-label="退出全屏"]'))

    fireEvent.keyDown(pane, { key: 'Escape' })
    expect(exit).toHaveBeenCalledTimes(1)
    expect(document.fullscreenElement).toBeNull()
    expect(pane.hasAttribute('open')).toBe(true)
    await waitFor(() => expect(pane.querySelector('button[aria-label="全屏查看"]')).not.toBeNull())
    expect(shell.className).not.toContain('fullscreen')

    fireEvent.keyDown(pane, { key: 'Escape' })
    expect(pane.hasAttribute('open')).toBe(false)
    expect(document.activeElement).toBe(opener(view))
  })

  it('全屏下再点按钮退出全屏，cancel 只退出全屏，关闭按钮先退出全屏再关闭', async () => {
    const { exit } = mockFullscreen()
    const view = await ready()
    const button = opener(view)
    fireEvent.click(button)
    const pane = dialog(view)
    const shell = pane.querySelector<HTMLElement>('[data-genui-mermaid-shell]')!

    fireEvent.click(pane.querySelector('button[aria-label="全屏查看"]')!)
    await waitFor(() => expect(pane.querySelector('button[aria-label="退出全屏"]')).not.toBeNull())
    fireEvent.click(pane.querySelector('button[aria-label="退出全屏"]')!)
    await waitFor(() => expect(document.fullscreenElement).toBeNull())
    expect(exit).toHaveBeenCalledTimes(1)
    expect(pane.hasAttribute('open')).toBe(true)
    await waitFor(() => expect(pane.querySelector('button[aria-label="全屏查看"]')).not.toBeNull())

    fireEvent.click(pane.querySelector('button[aria-label="全屏查看"]')!)
    await waitFor(() => expect(document.fullscreenElement).toBe(shell))
    fireEvent.click(pane.querySelector('button[aria-label="关闭图表预览"]')!)
    await waitFor(() => expect(pane.hasAttribute('open')).toBe(false))
    expect(document.fullscreenElement).toBeNull()
    expect(document.activeElement).toBe(button)

    fireEvent.click(button)
    fireEvent.click(pane.querySelector('button[aria-label="全屏查看"]')!)
    await waitFor(() => expect(document.fullscreenElement).toBe(shell))
    const cancel = new Event('cancel', { cancelable: true })
    fireEvent(pane, cancel)
    expect(cancel.defaultPrevented).toBe(true)
    // 全屏下的取消意图是先退出全屏，不关闭预览。
    await waitFor(() => expect(document.fullscreenElement).toBeNull())
    expect(pane.hasAttribute('open')).toBe(true)
    await waitFor(() => expect(pane.querySelector('button[aria-label="全屏查看"]')).not.toBeNull())
    fireEvent(pane, new Event('cancel', { cancelable: true }))
    await waitFor(() => expect(pane.hasAttribute('open')).toBe(false))
    expect(document.activeElement).toBe(button)
  })

  it('浏览器拒绝全屏请求时保持普通布局，不抛错', async () => {
    const request = vi.fn(() => Promise.reject(new Error('denied')))
    Object.defineProperty(Element.prototype, 'requestFullscreen', { configurable: true, value: request })
    const view = await ready()
    fireEvent.click(opener(view))
    const pane = dialog(view)
    const button = pane.querySelector<HTMLButtonElement>('button[aria-label="全屏查看"]')!
    expect(button.disabled).toBe(false)
    fireEvent.click(button)
    await waitFor(() => expect(pane.querySelector('button[aria-label="全屏查看"]')).not.toBeNull())
    expect(pane.querySelector('[data-genui-mermaid-shell]')?.className).not.toContain('fullscreen')
  })

  it('卡片直接完整展示长图：不设高度上限、不内部滚动，并重置宿主继承的断词', () => {
    // jsdom 不算 CSS module 布局，规则契约直接读源文件。
    const css = readFileSync(join(process.cwd(), 'src/client/blocks/mermaid-zoom.module.css'), 'utf8')
    const rule = (selector: string): string => {
      const match = new RegExp(`(?:^|\\n)${selector.replace(/[.]/g, '\\.')}\\s*\\{([^}]*)\\}`).exec(css)
      if (match === null) throw new Error(`缺少规则 ${selector}`)
      return match[1]!
    }
    // 卡片自身不再限高或滚动；fixed 模式的限高/滚动/缩放由 .frame 的内联样式驱动。
    expect(rule('.diagram')).not.toMatch(/max-height:\s*\d+px|overflow:\s*(auto|scroll|hidden)/)
    // 宿主 .markdown { overflow-wrap: anywhere } 会继承进 foreignObject，导致 Mermaid
    // 按测量结果绘制的标签二次折行被裁；卡片根与放大舞台都必须恢复 normal。
    const reset = /(?:^|\n)\.host,\s*\.surface\s*\{([^}]*)\}/.exec(css)
    expect(reset?.[1]).toMatch(/overflow-wrap:\s*normal/)
    expect(reset?.[1]).toMatch(/word-break:\s*normal/)
    // will-change: transform 会把放大层钉成初始尺寸的独立合成层，放大只是拉伸旧纹理。
    expect(rule('.surface')).not.toMatch(/will-change/)
  })
})
