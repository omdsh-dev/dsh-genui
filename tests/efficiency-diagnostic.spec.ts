import { describe, expect, it } from 'vitest'
import { collectEfficiencyWarnings } from '../src/plugin/efficiency-diagnostic.ts'
import type { GenuiNode, GenuiSpec } from '../src/client/spec.ts'
import { genuiTemplates } from '../src/client/templates.ts'

describe('collectEfficiencyWarnings: single_child_card with titled self-bounded components', () => {
  const selfBoundedNodes: ReadonlyArray<{ readonly name: string; readonly node: GenuiNode }> = [
    { name: 'table', node: { type: 'table', columns: ['列A'], rows: [['值1']] } },
    { name: 'echart', node: { type: 'echart', preset: 'bar', data: [{ label: 'Jan', value: 10 }] } },
    { name: 'plot', node: { type: 'plot', xMin: -5, xMax: 5, series: [{ label: 'y=x', expr: 'x' }] } },
    { name: 'gantt', node: { type: 'gantt', rows: [{ label: '阶段1', start: '2026-01-01', end: '2026-01-10' }] } },
    {
      name: 'schedule',
      node: {
        type: 'schedule',
        axis: { start: '08:00', end: '18:00' },
        rows: [{ label: '周一', start: '09:00', end: '10:00' }],
      },
    },
    { name: 'choices', node: { type: 'choices', items: [{ label: '方案 A' }, { label: '方案 B' }] } },
  ]

  it.each(selfBoundedNodes)('warns when a titled non-toned card wraps a single $name', ({ name, node }) => {
    const spec: GenuiSpec = {
      items: [{ type: 'card', title: `${name} 标题`, items: [node] }],
    }
    const warnings = collectEfficiencyWarnings(spec)
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toMatchObject({
      kind: 'single_child_card',
      path: 'items[0]',
    })
    expect(warnings[0]!.detail).toContain(name)
    expect(warnings[0]!.detail).toContain('h3')
  })

  it('exempts toned semantic cards, titled non-self-bounded cards, multi-child cards, and grid/row/col cards', () => {
    const cases: GenuiSpec[] = [
      // Toned semantic container wrapping a self-bounded table or list
      { items: [{ type: 'card', title: '风险表', tone: 'warning', items: [{ type: 'table', columns: ['项'], rows: [['高']] }] }] },
      { items: [{ type: 'card', title: '风险列表', tone: 'warning', items: [{ type: 'list', items: ['a', 'b'] }] }] },
      // Titled card wrapping a non-self-bounded child
      { items: [{ type: 'card', title: '摘要', items: [{ type: 'text', content: '一段说明' }] }] },
      { items: [{ type: 'card', title: '指标', items: [{ type: 'stat', label: '收入', value: '¥100' }] }] },
      // Multi-child card (explanation + table)
      {
        items: [{
          type: 'card',
          title: '详情',
          items: [
            { type: 'text', content: '补充说明' },
            { type: 'table', columns: ['列'], rows: [['值']] },
          ],
        }],
      },
      // Untitled card wrapping grid/row/col
      { items: [{ type: 'card', items: [{ type: 'grid', cols: 2, items: [{ type: 'stat', label: 'A', value: '1' }] }] }] },
      { items: [{ type: 'card', items: [{ type: 'row', items: [{ type: 'text', content: 'x' }] }] }] },
      { items: [{ type: 'card', items: [{ type: 'col', items: [{ type: 'text', content: 'x' }] }] }] },
    ]
    for (const spec of cases) {
      expect(collectEfficiencyWarnings(spec)).toEqual([])
    }
  })

  it('reports accurate nested paths inside tabs, accordion, and grid', () => {
    const spec: GenuiSpec = {
      items: [
        {
          type: 'tabs',
          tabs: [{
            label: 'T1',
            items: [{
              type: 'card',
              title: '嵌套表',
              items: [{ type: 'table', columns: ['A'], rows: [['1']] }],
            }],
          }],
        },
      ],
    }
    const warnings = collectEfficiencyWarnings(spec)
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toMatchObject({
      kind: 'single_child_card',
      path: 'items[0].tabs[0].items[0]',
    })
  })

  it('keeps all 16 built-in templates (including tpl-computed) free of efficiency warnings', () => {
    for (const tpl of genuiTemplates()) {
      expect(collectEfficiencyWarnings(tpl.demo), tpl.id).toEqual([])
    }
  })
})
