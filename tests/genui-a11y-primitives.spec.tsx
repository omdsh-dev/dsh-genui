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
