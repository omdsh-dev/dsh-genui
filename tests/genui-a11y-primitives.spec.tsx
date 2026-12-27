// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { GenuiBlock } from '../src/client/GenuiBlock.tsx'
import { ExportableGenuiBlock } from '../src/client/artifact/ExportableGenuiBlock.tsx'
import { TemplateDrawer } from '../src/client/TemplateDrawer.tsx'
import { AchievementToasts } from '../src/client/achievement-toast.tsx'
import { GenuiPanel } from '../src/client/panel.tsx'
import { clearSessionPanel, requestPanelExpand, setLocalPanel } from '../src/client/panel-store.ts'
import { PlotBlock } from '../src/client/PlotBlock.tsx'
import { DiagramNode } from '../src/client/blocks/diagram/index.tsx'
import { BarsNode, DonutNode, LineChartNode } from '../src/client/blocks/charts.tsx'
import { ScheduleNode } from '../src/client/blocks/schedule.tsx'
import { GanttNode } from '../src/client/blocks/gantt.tsx'
import { MermaidZoomDialog } from '../src/client/blocks/mermaid-zoom.tsx'
import { presetOption } from '../src/client/EChartNode.tsx'
import { t } from '../src/client/i18n/index.ts'
import type { GenuiSpec } from '../src/client/spec.ts'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  clearSessionPanel('a11y-panel-test')
  localStorage.clear()
})

describe('WAI-ARIA keyboard primitives, form labeling & native chart a11y', () => {
  it('supports ArrowDown/ArrowUp/Home/End/Escape with focus restoration in ExportableGenuiBlock menu', () => {
    const spec: GenuiSpec = { items: [{ type: 'text', content: 'hello' }] }
    render(<ExportableGenuiBlock spec={spec} />)
    const trigger = screen.getByRole('button', { name: t('artifact.export') })
    trigger.focus()
    expect(trigger.getAttribute('aria-expanded')).toBe('false')

    fireEvent.keyDown(trigger, { key: 'ArrowDown' })
    expect(trigger.getAttribute('aria-expanded')).toBe('true')
    const items = screen.getAllByRole('menuitem')
    expect(items.map(item => item.textContent)).toEqual([t('artifact.saveTool'), t('artifact.exportHtml'), t('artifact.exportJson')])
    expect(document.activeElement).toBe(items[0])

    const menu = screen.getByRole('menu')
    fireEvent.keyDown(menu, { key: 'ArrowDown' })
    expect(document.activeElement).toBe(items[1])

    fireEvent.keyDown(menu, { key: 'Home' })
    expect(document.activeElement).toBe(items[0])

    fireEvent.keyDown(menu, { key: 'End' })
    expect(document.activeElement).toBe(items.at(-1))

    fireEvent.keyDown(menu, { key: 'Escape' })
    expect(screen.queryByRole('menu')).toBeNull()
    expect(document.activeElement).toBe(trigger)
  })

  it('implements roving tabindex and tabpanel association in TemplateDrawer', () => {
    render(<TemplateDrawer open onClose={() => undefined} />)
    const tabs = screen.getAllByRole('tab')
    expect(tabs.length).toBeGreaterThan(1)
    expect(tabs[0]!.tabIndex).toBe(0)
    expect(tabs[1]!.tabIndex).toBe(-1)

    const panel = screen.getByRole('tabpanel')
    expect(panel.getAttribute('aria-labelledby')).toBe(tabs[0]!.id)

    tabs[0]!.focus()
    fireEvent.keyDown(tabs[0]!, { key: 'ArrowRight' })
    expect(tabs[1]!.getAttribute('aria-selected')).toBe('true')
    expect(tabs[1]!.tabIndex).toBe(0)
    expect(document.activeElement).toBe(tabs[1])
  })

  it('renders file-tree file leaves as non-button text and directories as expandable buttons', () => {
    const spec: GenuiSpec = {
      items: [{
        type: 'file-tree',
        items: [
          { name: 'src', type: 'dir', children: [{ name: 'index.ts', type: 'file' }] },
          { name: 'README.md', type: 'file' },
        ],
      }],
    }
    const { container } = render(<GenuiBlock spec={spec} />)
    const buttons = Array.from(container.querySelectorAll('button'))
    expect(buttons).toHaveLength(1)
    expect(buttons[0]!.getAttribute('aria-expanded')).toBe('true')
    expect(buttons[0]!.textContent).toContain('src')
    expect(container.textContent).toContain('README.md')
  })

  it('wires explicit label htmlFor and aria-invalid/aria-describedby on form controls', () => {
    const spec: GenuiSpec = {
      items: [
        { type: 'slider', id: 'vol', label: 'Volume', min: 0, max: 100, value: 50 },
        { type: 'select', id: 'lang', label: 'Language', options: ['TS', 'Rust'] },
        { type: 'input', id: 'amount', label: 'Amount', inputType: 'number' },
        { type: 'textarea', id: 'notes', label: 'Notes' },
      ],
    }
    render(<GenuiBlock spec={spec} />)
    expect(screen.getByLabelText('Volume')).toBeTruthy()
    expect(screen.getByLabelText('Language')).toBeTruthy()
    expect(screen.getByLabelText('Notes')).toBeTruthy()

    const amount = screen.getByLabelText('Amount') as HTMLInputElement
    fireEvent.change(amount, { target: { value: 'not-a-number' } })
    expect(amount.getAttribute('aria-invalid')).toBe('true')
    expect(amount.getAttribute('aria-describedby')).toBeTruthy()
  })

  it('supports roving keyboard navigation, focus tooltips, and hidden data summaries on native charts', () => {
    const bars = render(
      <BarsNode chart={{ type: 'chart', kind: 'bars', data: [{ label: 'Q1', value: 10 }, { label: 'Q2', value: 20 }] }} />,
    )
    const barChart = bars.container.querySelector('[data-genui-chart="bars"]')!
    const summaryId = barChart.getAttribute('aria-describedby')
    expect(summaryId).toBeTruthy()
    expect(document.getElementById(summaryId!)?.textContent).toContain('Q1: 10')
    expect(bars.queryByRole('table')).toBeNull()

    const barItems = Array.from(barChart.querySelectorAll<HTMLElement>('[data-genui-chart-item]'))
    expect(barItems).toHaveLength(2)
    expect(barItems[0]!.tabIndex).toBe(0)
    expect(barItems[1]!.tabIndex).toBe(-1)

    fireEvent.focus(barItems[0]!)
    expect(bars.getByRole('tooltip').textContent).toContain('Q1')
    fireEvent.keyDown(barItems[0]!, { key: 'ArrowRight' })
    expect(document.activeElement).toBe(barItems[1])
    fireEvent.keyDown(barItems[1]!, { key: 'Escape' })
    expect(bars.queryByRole('tooltip')).toBeNull()
    bars.unmount()

    const line = render(
      <LineChartNode chart={{ type: 'chart', kind: 'line', data: [{ label: 'Mon', value: 5 }, { label: 'Tue', value: 9 }] }} />,
    )
    const dots = Array.from(line.container.querySelectorAll<SVGElement>('[data-genui-chart-item]'))
    expect(dots).toHaveLength(2)
    expect(dots[0]!.getAttribute('tabindex')).toBe('0')
    expect(dots[1]!.getAttribute('tabindex')).toBe('-1')
    line.unmount()

    const donut = render(
      <DonutNode chart={{ type: 'chart', kind: 'donut', data: [{ label: 'A', value: 30 }, { label: 'B', value: 70 }] }} />,
    )
    const slices = Array.from(donut.container.querySelectorAll<SVGElement>('[data-genui-chart-item]'))
    expect(slices).toHaveLength(2)
    expect(slices[0]!.getAttribute('tabindex')).toBe('0')
    expect(slices[1]!.getAttribute('tabindex')).toBe('-1')
  })
})

describe('WCAG 2.5.3 Label in Name across diagram, gantt, and schedule', () => {
  it('derives accessible names from visible text without redundant aria-label overrides', () => {
    const diagram = render(
      <DiagramNode node={{
        type: 'diagram',
        kind: 'architecture',
        nodes: [{ id: 'api', label: 'Gateway', tag: 'EDGE', sub: ':443', x: 10, y: 10, w: 140, h: 52 }],
      }} />,
    )
    const dBtn = diagram.getByRole('button', { name: /Gateway/ })
    expect(dBtn.hasAttribute('aria-label')).toBe(false)
    diagram.unmount()

    const schedule = render(
      <ScheduleNode
        node={{
          type: 'schedule',
          axis: { start: '09:00', end: '12:00' },
          rows: [{ group: 'Mon', items: [{ label: 'Standup', start: '09:00', end: '10:00' }] }],
        }}
        onAction={undefined}
      />,
    )
    const sBtn = schedule.getByRole('button', { name: /Standup/ })
    expect(sBtn.hasAttribute('aria-label')).toBe(false)
    expect(sBtn.textContent).toContain('Mon')
    schedule.unmount()

    const gantt = render(
      <GanttNode
        node={{
          type: 'gantt',
          axis: { start: '2026-11-01', end: '2026-11-05' },
          rows: [{ group: 'Release', items: [{ label: 'Ship', start: '2026-11-05', end: '2026-11-05', milestone: true }] }],
        }}
        onAction={undefined}
      />,
    )
    const group = gantt.getByRole('group', { name: 'Release' })
    const groupBtn = within(group).getByRole('button', { name: new RegExp(t('block.gantt.toggleGroup', { group: 'Release' })) })
    expect(groupBtn.hasAttribute('aria-label')).toBe(false)
    const milestoneBtn = within(group).getByRole('button', { name: /Ship/ })
    expect(milestoneBtn.hasAttribute('aria-label')).toBe(false)
  })
})

describe('Persistent live status, controllable toast stack & focus retention', () => {
  it('mounts a persistent toast status container and supports hover pause, close button, and Escape', () => {
    vi.useFakeTimers()
    const { container } = render(
      <>
        <AchievementToasts />
        <GenuiBlock spec={{ items: [{ type: 'text', content: 'trigger achievement' }] }} />
      </>,
    )
    const region = container.querySelector('[data-genui-achievement-toasts][role="status"][aria-live="polite"]')
    expect(region).not.toBeNull()

    const closeBtn = screen.queryByRole('button', { name: t('ach.toast.close') })
    if (closeBtn !== null) {
      // Hover pauses auto-dismiss past the default 5s timeout
      fireEvent.mouseEnter(region!)
      act(() => { vi.advanceTimersByTime(6000) })
      expect(screen.getByRole('button', { name: t('ach.toast.close') })).toBeTruthy()

      // Escape dismisses the toast
      fireEvent.keyDown(closeBtn.parentElement!, { key: 'Escape' })
      expect(screen.queryByRole('button', { name: t('ach.toast.close') })).toBeNull()
      // Persistent live region stays mounted in DOM even when empty
      expect(container.querySelector('[data-genui-achievement-toasts][role="status"]')).not.toBeNull()
    }
  })

  it('retains focus on QuizNode option via aria-disabled and transfers focus on SubmitNode grading', () => {
    const spec: GenuiSpec = {
      items: [
        { type: 'quiz', id: 'q1', question: '2+2?', options: [{ label: '4', correct: true }, { label: '5' }] },
        { type: 'radio', group: 'r1', label: 'Pick A', options: ['A', 'B'], answer: 'A' },
        { type: 'submit', label: 'Grade', groups: ['r1'] },
      ],
    }
    render(<GenuiBlock spec={spec} />)
    const opt = screen.getByRole('button', { name: '4' })
    opt.focus()
    fireEvent.click(opt)
    expect(opt.getAttribute('aria-disabled')).toBe('true')
    expect(document.activeElement).toBe(opt)

    fireEvent.click(screen.getByRole('radio', { name: 'A' }))
    fireEvent.click(screen.getByRole('button', { name: 'Grade' }))
    const gradeWrap = document.querySelector('[data-genui-grade]')
    expect(gradeWrap).not.toBeNull()
    expect(document.activeElement).toBe(gradeWrap)
  })
})

describe('Accessible panel splitter and shared ViewportControls', () => {
  it('supports keyboard stepping on the single resize handle on GenuiPanel', () => {
    setLocalPanel('a11y-panel-test', { items: [{ type: 'text', content: 'Body' }] }, 'Demo Panel')
    requestPanelExpand('a11y-panel-test')
    render(<GenuiPanel sessionId="a11y-panel-test" />)

    const sep = screen.getByRole('separator')
    expect(sep.tabIndex).toBe(0)
    const initial = Number(sep.getAttribute('aria-valuenow'))
    expect(initial).toBeGreaterThanOrEqual(120)

    fireEvent.keyDown(sep, { key: 'ArrowUp' })
    expect(Number(sep.getAttribute('aria-valuenow'))).toBeGreaterThan(initial)

    fireEvent.keyDown(sep, { key: 'Home' })
    expect(Number(sep.getAttribute('aria-valuenow'))).toBe(Number(sep.getAttribute('aria-valuemin')))

    fireEvent.keyDown(sep, { key: 'End' })
    expect(Number(sep.getAttribute('aria-valuenow'))).toBe(Number(sep.getAttribute('aria-valuemax')))

    expect(screen.queryByRole('button', { name: t('panel.resize.decrease') })).toBeNull()
    const beforeDec = Number(sep.getAttribute('aria-valuenow'))
    fireEvent.keyDown(sep, { key: 'ArrowDown' })
    expect(Number(sep.getAttribute('aria-valuenow'))).toBeLessThan(beforeDec)
  })

  it('wires ViewportControls and keyboard panning/zooming on PlotBlock', () => {
    const { container } = render(
      <PlotBlock xMin={-5} xMax={5} series={[{ expr: 'x', label: 'y=x' }]} />,
    )
    const svg = container.querySelector('[data-genui-plot] svg') as SVGElement
    expect(svg.getAttribute('tabindex')).toBe('0')

    fireEvent.click(screen.getByRole('button', { name: t('viewport.panRight') }))
    expect(container.textContent).toContain('x ∈ [')

    fireEvent.keyDown(svg, { key: '0' })
    expect(container.textContent).toContain(t('plot.hint'))
  })
})

describe('Data visualization ARIA semantics, table cells, Gantt & EChart layout contracts', () => {
  it('uses role="group" on native chart wrappers and role="graphics-symbol img" on every focusable chart item', () => {
    const cases: Array<{ name: string; node: JSX.Element }> = [
      {
        name: 'vertical bars',
        node: <BarsNode chart={{ type: 'chart', kind: 'bars', data: [{ label: 'Q1', value: 10 }, { label: 'Q2', value: 20 }] }} />,
      },
      {
        name: 'horizontal bars',
        node: <BarsNode chart={{ type: 'chart', kind: 'bars', horizontal: true, data: [{ label: 'A', value: 40 }, { label: 'B', value: 60 }] }} />,
      },
      {
        name: 'multi-series horizontal bars',
        node: (
          <BarsNode chart={{
            type: 'chart',
            kind: 'bars',
            horizontal: true,
            data: [],
            series: [
              { label: 'S1', data: [{ label: 'Row', value: 10 }] },
              { label: 'S2', data: [{ label: 'Row', value: 20 }] },
            ],
          }} />
        ),
      },
      {
        name: 'multi-series vertical bars',
        node: (
          <BarsNode chart={{
            type: 'chart',
            kind: 'bars',
            data: [],
            series: [
              { label: 'S1', data: [{ label: 'Col', value: 10 }] },
              { label: 'S2', data: [{ label: 'Col', value: 20 }] },
            ],
          }} />
        ),
      },
      {
        name: 'line chart',
        node: <LineChartNode chart={{ type: 'chart', kind: 'line', data: [{ label: 'Mon', value: 5 }, { label: 'Tue', value: 9 }] }} />,
      },
      {
        name: 'donut chart',
        node: <DonutNode chart={{ type: 'chart', kind: 'donut', data: [{ label: 'A', value: 30 }, { label: 'B', value: 70 }] }} />,
      },
    ]

    for (const c of cases) {
      const view = render(c.node)
      const wrapper = view.container.querySelector('[data-genui-chart]')!
      expect(wrapper.getAttribute('role'), `${c.name} wrapper role`).toBe('group')
      const items = Array.from(wrapper.querySelectorAll('[data-genui-chart-item]'))
      expect(items.length, `${c.name} item count`).toBeGreaterThan(0)
      for (const item of items) {
        expect(item.getAttribute('role'), `${c.name} item role`).toBe('graphics-symbol img')
        expect(item.getAttribute('aria-label'), `${c.name} item aria-label`).toBeTruthy()
      }
      view.unmount()
    }
  })

  it('includes visible progress/done tag in Gantt task bar aria-label and marks boundary ruler ticks', () => {
    const view = render(
      <GanttNode
        node={{
          type: 'gantt',
          axis: { start: '2026-11-01', end: '2026-12-02' },
          rows: [{
            group: 'Build',
            items: [
              { label: 'Core', start: '2026-11-01', end: '2026-11-15', progress: 65 },
              { label: 'Ship', start: '2026-11-16', end: '2026-12-02', progress: 100 },
            ],
          }],
        }}
        onAction={undefined}
      />,
    )
    const coreBtn = view.getByRole('button', { name: /Core/ })
    expect(coreBtn.getAttribute('aria-label')).toContain('65%')
    const shipBtn = view.getByRole('button', { name: /Ship/ })
    expect(shipBtn.getAttribute('aria-label')).toContain('✓')

    const ticks = Array.from(view.container.querySelectorAll('[data-edge]'))
    expect(ticks.map(el => el.getAttribute('data-edge'))).toEqual(['start', 'end'])
  })

  it('provides CellSpark screen-reader trend summary, separates CellBar track/text, and hides decorative badge glyphs', () => {
    const spec: GenuiSpec = {
      items: [{
        type: 'table',
        columns: ['Item', 'Trend', 'Progress', 'Status'],
        types: ['text', 'spark', 'bar', 'badge'],
        rows: [
          ['Alpha', '10,25,18,42', '85%', '正常'],
          ['Beta', '5,2', '100%', '阻塞'],
          ['Gamma', '7', '0%', '待定'],
        ],
      }],
    }
    const { container } = render(<GenuiBlock spec={spec} />)
    const sparkSummaries = Array.from(container.querySelectorAll('[class*="cellSparkWrap"] [class*="visuallyHidden"]'))
    // 2 multi-point sparklines get trend summaries; 1 single-point sparkline does not
    expect(sparkSummaries).toHaveLength(2)
    expect(sparkSummaries[0]!.textContent).toContain('4')
    expect(sparkSummaries[0]!.textContent).toContain('10')
    expect(sparkSummaries[0]!.textContent).toContain('42')

    const tracks = container.querySelectorAll('[class*="cellBarTrack"]')
    const texts = container.querySelectorAll('[class*="cellBarText"]')
    expect(tracks).toHaveLength(3)
    expect(texts).toHaveLength(3)

    const decorativeSymbols = container.querySelectorAll('[class*="cellBadge"] [aria-hidden="true"]')
    expect(decorativeSymbols.length).toBeGreaterThanOrEqual(2)
  })

  it('assigns role="region" to AccordionNode panels, MermaidZoomDialog stage, and Scene3DNode canvas', () => {
    const acc = render(
      <GenuiBlock spec={{
        items: [{
          type: 'accordion',
          items: [{ title: 'Details', open: true, items: [{ type: 'text', content: 'Body' }] }],
        }],
      }} />,
    )
    expect(acc.getByRole('region', { name: 'Details' })).toBeTruthy()
    acc.unmount()

    const scene = render(
      <GenuiBlock spec={{
        items: [{
          type: 'scene3d',
          title: 'Cube Demo',
          meshes: [{ kind: 'box', size: [1, 1, 1] }],
        }],
      }} />,
    )
    expect(scene.getByRole('region', { name: /Cube Demo/ })).toBeTruthy()
    scene.unmount()

    const zoom = render(
      <MermaidZoomDialog open html="<svg><rect width='10' height='10'/></svg>" title="Flowchart" onClose={() => undefined} />,
    )
    const stage = zoom.container.querySelector('[data-genui-mermaid-stage]')
    expect(stage?.getAttribute('role')).toBe('region')
    expect(stage?.getAttribute('aria-label')).toBe('Flowchart')
    zoom.unmount()
  })

  it('enables containLabel on cartesian grids and scroll legends in EChartNode presets', () => {
    const lineOpt = presetOption({
      type: 'echart',
      preset: 'line',
      series: [
        { name: 'A', data: [1, 2] },
        { name: 'B', data: [3, 4] },
      ],
      xAxis: ['Q1', 'Q2'],
    }) as { grid?: { containLabel?: boolean }; legend?: { type?: string } }
    expect(lineOpt.grid?.containLabel).toBe(true)
    expect(lineOpt.legend?.type).toBe('scroll')

    const pieOpt = presetOption({
      type: 'echart',
      preset: 'pie',
      data: [{ label: 'X', value: 10 }, { label: 'Y', value: 20 }],
    }) as { legend?: { type?: string } }
    expect(pieOpt.legend?.type).toBe('scroll')
  })
})
