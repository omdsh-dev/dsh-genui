// @vitest-environment jsdom
// Tests for PR-17 presentation efficiency enhancements:
// 1. Card title primary color, keyvalue elastic grid + regular key weight, table header casing, index column unbolding, idle sort indicators
// 2. Table default prose wrapping + overflow frame, accordion multi-open (+ multiple: false), copy default 2-line preview, LineChart full-column hover hit-zones
// 3. Nested container de-boxing (8/8 components inside .card), on-demand top-right export overlay, panel adaptive height + overflow menu
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { GenuiBlock } from '../src/client/GenuiBlock.tsx'
import { ExportableGenuiBlock } from '../src/client/artifact/ExportableGenuiBlock.tsx'
import { GenuiPanel } from '../src/client/panel.tsx'
import { applyPanelOperation, clearSessionPanel } from '../src/client/panel-store.ts'
import { processGenuiSpec } from '../src/client/guard.ts'

afterEach(() => {
  cleanup()
  clearSessionPanel('pe-panel')
  localStorage.clear()
})

describe('Solution 1: card title, keyvalue elastic width, and table typography', () => {
  it('uses primary foreground color for .cardTitle and elastic grid + regular weight for .kvKey', () => {
    const css = readFileSync(join(process.cwd(), 'src/client/GenuiBlock.module.css'), 'utf8')
    const cardTitle = /\.cardTitle\s*\{([^}]+)\}/.exec(css)?.[1] ?? ''
    expect(cardTitle).toContain('color: var(--dsw-alias-label-primary)')

    const keyvalue = /\.keyvalue\s*\{([^}]+)\}/.exec(css)?.[1] ?? ''
    expect(keyvalue).toContain('display: grid')
    expect(keyvalue).toContain('fit-content(')

    const kvKey = /\.kvKey\s*\{([^}]+)\}/.exec(css)?.[1] ?? ''
    expect(kvKey).toContain('font-weight: 400')
    expect(kvKey).not.toContain('width: 120px')

    const tableTh = /\.table th\s*\{([^}]+)\}/.exec(css)?.[1] ?? ''
    expect(tableTh).not.toContain('text-transform: uppercase')
  })

  it('marks index column cells to skip first-column bolding and renders idle sort indicators on inactive headers', () => {
    const { container } = render(
      <GenuiBlock
        spec={{
          items: [
            {
              type: 'table',
              columns: ['#', 'p95 延迟', 'iOS 状态'],
              types: ['index', 'num', 'badge'],
              rows: [['', '42ms', '正常'], ['', '88ms', '警告']],
            },
          ],
        }}
      />,
    )

    const headers = container.querySelectorAll('th')
    expect(headers).toHaveLength(3)
    expect(headers[0]!.className).toContain('thIndex')
    // All 3 inactive headers render an idle sort SVG icon without polluting button textContent.
    expect(container.querySelectorAll('th svg[aria-hidden="true"]')).toHaveLength(3)
    expect(headers[1]!.textContent).toBe('p95 延迟')

    // Clicking a header replaces its idle icon with the active sort mark.
    fireEvent.click(screen.getByRole('button', { name: 'p95 延迟' }))
    expect(headers[1]!.getAttribute('aria-sort')).toBe('ascending')
    expect(container.querySelectorAll('th svg[aria-hidden="true"]')).toHaveLength(2)

    // First-column index cells carry tdIndex so CSS skips font-weight: 600.
    const firstRowCells = container.querySelectorAll('tbody tr:first-child td')
    expect(firstRowCells[0]!.className).toContain('tdIndex')
    expect(firstRowCells[0]!.className).toContain('tdNumNowrap')
    // Badge cells also keep nowrap in default prose mode.
    expect(firstRowCells[2]!.className).toContain('tdNumNowrap')
  })
})

describe('Solution 2: accordion multi-open, copy default 2-line preview, and LineChart column hit-zones', () => {
  it('supports opening multiple accordion items by default and single-open when multiple is false', () => {
    const multiSpec = processGenuiSpec({
      items: [
        {
          type: 'accordion',
          items: [
            { title: '方案一', items: [{ type: 'text', content: '详情一' }] },
            { title: '方案二', items: [{ type: 'text', content: '详情二' }] },
          ],
        },
      ],
    })
    expect(multiSpec.errors).toEqual([])
    const view = render(<GenuiBlock spec={multiSpec.spec!} />)
    expect(screen.getByText('详情一')).toBeTruthy()
    expect(screen.queryByText('详情二')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '方案二' }))
    expect(screen.getByText('详情一')).toBeTruthy()
    expect(screen.getByText('详情二')).toBeTruthy()
    view.unmount()

    const singleSpec = processGenuiSpec({
      items: [
        {
          type: 'accordion',
          multiple: false,
          items: [
            { title: '方案一', items: [{ type: 'text', content: '详情一' }] },
            { title: '方案二', items: [{ type: 'text', content: '详情二' }] },
          ],
        },
      ],
    })
    expect(singleSpec.errors).toEqual([])
    expect(singleSpec.spec!.items[0]).toMatchObject({ type: 'accordion', multiple: false })
    render(<GenuiBlock spec={singleSpec.spec!} />)
    fireEvent.click(screen.getByRole('button', { name: '方案二' }))
    expect(screen.queryByText('详情一')).toBeNull()
    expect(screen.getByText('详情二')).toBeTruthy()
  })

  it('triggers LineChart tooltip when hovering full-column hit-zone rect away from circle dots', () => {
    const { container } = render(
      <GenuiBlock
        spec={{
          items: [
            {
              type: 'chart',
              kind: 'line',
              data: [
                { label: '1月', value: 120 },
                { label: '2月', value: 185 },
                { label: '3月', value: 240 },
              ],
            },
          ],
        }}
      />,
    )
    const hitZones = container.querySelectorAll('rect[data-genui-line-hit]')
    expect(hitZones).toHaveLength(3)
    fireEvent.mouseEnter(hitZones[1]!, { clientX: 120, clientY: 20 })
    expect(container.textContent).toContain('2月')
    expect(container.textContent).toContain('185')
  })
})

describe('Solution 3: nested container de-boxing, on-demand export chrome, and panel chrome', () => {
  it('marks .card with data-genui-card and defines de-boxing rules for all 8 component families', () => {
    const { container } = render(
      <GenuiBlock
        spec={{
          items: [
            {
              type: 'card',
              title: '外层卡片',
              items: [{ type: 'callout', tone: 'info', content: '内层说明' }],
            },
          ],
        }}
      />,
    )
    expect(container.querySelector('[data-genui-card]')).not.toBeNull()

    const mainCss = readFileSync(join(process.cwd(), 'src/client/GenuiBlock.module.css'), 'utf8')
    for (const selector of ['.card .stat', '.card .card', '.card .callout', '.card .accordion', '.card .quiz', '.card .echartWrap']) {
      expect(mainCss).toContain(selector)
    }
    const entityCss = readFileSync(join(process.cwd(), 'src/client/blocks/entity-card.module.css'), 'utf8')
    expect(entityCss).toContain(':global([data-genui-card]) .card')
    const choicesCss = readFileSync(join(process.cwd(), 'src/client/blocks/choices.module.css'), 'utf8')
    expect(choicesCss).toContain(':global([data-genui-card]) .list')
  })

  it('keeps ExportableGenuiBlock chrome in normal flow below content to prevent occlusion and updates data-open when menu toggles', () => {
    const { container } = render(<ExportableGenuiBlock spec={{ items: [{ type: 'text', content: '轻量内容' }] }} />)
    const exportChrome = container.querySelector('[data-genui-export]')!
    expect(exportChrome.getAttribute('data-open')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '导出' }))
    expect(exportChrome.getAttribute('data-open')).toBe('true')
    // Export chrome must stay in normal flow (`position: relative`) so it never occludes
    // first-line text, long titles, sortable table headers, or chart toolbars/legends.
    const exportCss = readFileSync(join(process.cwd(), 'src/client/artifact/ArtifactExport.module.css'), 'utf8')
    expect(exportCss).toMatch(/\.chrome\s*\{[^}]*position:\s*relative/)
    expect(exportCss).not.toMatch(/\.chrome\s*\{[^}]*position:\s*absolute/)

    // Global visual redline: no deprecated --dsl-callout-accent and no duplicate .panelMoreWrap/.panelMenu definitions.
    const mainCss = readFileSync(join(process.cwd(), 'src/client/GenuiBlock.module.css'), 'utf8')
    expect(mainCss).not.toContain('--dsl-callout-accent')
    expect(mainCss.match(/\.panelMoreWrap\s*\{/g)).toHaveLength(1)
    expect(mainCss.match(/\.panelMenu\s*\{/g)).toHaveLength(1)
  })

  it('tucks templates and trophies into the panel overflow menu and uses auto max-height on .panelBody', () => {
    applyPanelOperation('pe-panel', {
      sourceId: 'pe:1',
      order: [1, -1, 0],
      mode: 'replace',
      spec: { title: '精简面板', items: [{ type: 'text', content: '短内容' }] },
    })
    render(<GenuiPanel sessionId="pe-panel" sendGenuiAction={() => {}} insertTemplate={() => {}} />)
    // Templates and trophies are no longer permanently stacked in the header.
    expect(screen.queryByRole('button', { name: '模板中心' })).toBeNull()
    expect(screen.queryByRole('button', { name: '探索成就' })).toBeNull()

    // Opening the compact overflow menu reveals both entries.
    const moreBtn = screen.getByRole('button', { name: '更多面板选项' })
    fireEvent.click(moreBtn)
    const tplItem = screen.getByRole('menuitem', { name: '模板中心' })
    expect(screen.getByRole('menuitem', { name: '探索成就' })).toBeTruthy()
    fireEvent.click(tplItem)
    expect(screen.getByText('项目仪表盘')).toBeTruthy()

    const mainCss = readFileSync(join(process.cwd(), 'src/client/GenuiBlock.module.css'), 'utf8')
    const panelBodyRules = [...mainCss.matchAll(/\.panelBody\s*\{([^}]+)\}/g)].map(m => m[1]!).join('\n')
    expect(panelBodyRules).toContain('height: auto')
    expect(panelBodyRules).toContain('max-height: 360px')
  })
})
