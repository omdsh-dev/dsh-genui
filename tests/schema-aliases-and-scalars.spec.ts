import { describe, expect, it } from 'vitest'
import { isRenderableProcess, processGenuiSpec } from '../src/client/guard.ts'
import { normalizeGenuiSpec } from '../src/client/genui-runtime/normalize.ts'
import { createValidateDshUiTool } from '../src/plugin/tool.ts'

describe('declarative tone valueAliases across all 8 tone-bearing components', () => {
  it('normalizes cross-component tone aliases without error', () => {
    const cases: Array<{ node: Record<string, unknown>; expectedTone: string; pathCheck?: (n: Record<string, unknown>) => unknown }> = [
      { node: { type: 'callout', content: 'hi', tone: 'danger' }, expectedTone: 'error' },
      { node: { type: 'callout', content: 'hi', tone: 'warn' }, expectedTone: 'warning' },
      { node: { type: 'badge', label: 'ok', tone: 'warning' }, expectedTone: 'warn' },
      { node: { type: 'badge', label: 'ok', tone: 'error' }, expectedTone: 'danger' },
      { node: { type: 'badge', label: 'ok', tone: 'info' }, expectedTone: 'accent' },
      { node: { type: 'card', title: 'C', tone: 'error', items: [{ type: 'text', content: 'x' }] }, expectedTone: 'danger' },
      { node: { type: 'card', title: 'C', tone: 'warn', items: [{ type: 'text', content: 'x' }] }, expectedTone: 'warning' },
      { node: { type: 'icon', name: 'Info', tone: 'error' }, expectedTone: 'danger' },
      { node: { type: 'icon', name: 'Info', tone: 'warn' }, expectedTone: 'warning' },
      { node: { type: 'icon', name: 'Info', tone: 'accent' }, expectedTone: 'info' },
      { node: { type: 'hero', title: 'H', value: '1', label: 'L', tone: 'error' }, expectedTone: 'danger' },
      { node: { type: 'hero', title: 'H', value: '1', label: 'L', tone: 'warn' }, expectedTone: 'warning' },
      { node: { type: 'hero', title: 'H', value: '1', label: 'L', tone: 'info' }, expectedTone: 'accent' },
      { node: { type: 'text', content: 'T', tone: 'error' }, expectedTone: 'danger' },
      { node: { type: 'text', content: 'T', tone: 'warn' }, expectedTone: 'warning' },
      { node: { type: 'text', content: 'T', tone: 'accent' }, expectedTone: 'info' },
    ]
    for (const { node, expectedTone } of cases) {
      const processed = processGenuiSpec({ items: [node] })
      expect(processed.errors, JSON.stringify(node)).toEqual([])
      expect(isRenderableProcess(processed), JSON.stringify(node)).toBe(true)
      expect((processed.spec?.items[0] as Record<string, unknown>).tone).toBe(expectedTone)
    }
  })

  it('normalizes nested tone aliases in schedule and gantt rows', () => {
    const schedule = processGenuiSpec({
      items: [{
        type: 'schedule',
        axis: { start: '08:00', end: '18:00' },
        rows: [{ group: 'Mon', items: [{ label: 'Math', start: '09:00', end: '10:00', tone: 'error' }, { label: 'Lab', start: '11:00', end: '12:00', tone: 'info' }] }],
      }],
    })
    expect(schedule.errors).toEqual([])
    expect(isRenderableProcess(schedule)).toBe(true)
    const schedRows = ((schedule.spec?.items[0] as Record<string, unknown>).rows as Array<{ items: Array<{ tone: string }> }>)
    expect(schedRows[0]!.items[0]!.tone).toBe('danger')
    expect(schedRows[0]!.items[1]!.tone).toBe('accent')

    const gantt = processGenuiSpec({
      items: [{
        type: 'gantt',
        rows: [{ label: 'Build', start: '2026-01-01', end: '2026-01-05', tone: 'warn' }],
      }],
    })
    expect(gantt.errors).toEqual([])
    expect(isRenderableProcess(gantt)).toBe(true)
    const ganttRows = ((gantt.spec?.items[0] as Record<string, unknown>).rows as Array<{ tone: string }>)
    expect(ganttRows[0]!.tone).toBe('warning')
  })

  it('keeps button.tone strict without coercing warning or error', () => {
    const norm = normalizeGenuiSpec({ items: [{ type: 'button', label: 'Go', action: 'go', tone: 'warning' }] })
    expect((norm.value as { items: Array<{ tone: string }> }).items[0]!.tone).toBe('warning')
  })
})

describe('controlled scalar coercion boundaries', () => {
  it('coerces finite numbers to strings on stat.value, keyvalue.pairs[].value, hero.value, and badge.label', () => {
    const processed = processGenuiSpec({
      items: [
        { type: 'stat', label: 'Count', value: 42 },
        { type: 'keyvalue', pairs: [{ key: 'port', value: 8080 }, ['timeout', 30]] },
        { type: 'hero', title: 'Uptime', value: 99.96, label: 'SLA' },
        { type: 'badge', label: 3 },
        { type: 'progress', label: 'Done', value: '75' },
      ],
    })
    expect(processed.errors).toEqual([])
    expect(isRenderableProcess(processed)).toBe(true)
    expect(processed.renderedCount).toBe(5)
    const items = processed.spec!.items as Array<Record<string, unknown>>
    expect(items[0]!.value).toBe('42')
    expect((items[1]!.pairs as Array<{ key: string; value: string }>)[0]!.value).toBe('8080')
    expect((items[1]!.pairs as Array<{ key: string; value: string }>)[1]!.value).toBe('30')
    expect(items[2]!.value).toBe('99.96')
    expect(items[3]!.label).toBe('3')
    expect(items[4]!.value).toBe(75)
  })

  it('rejects unsafe scalars without silent coercion', () => {
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, true, { nested: 1 }]) {
      const stat = processGenuiSpec({ items: [{ type: 'stat', label: 'X', value: bad }] })
      expect(stat.errors.length > 0 || stat.renderedCount === 0).toBe(true)
    }
    for (const bad of ['75%', 'abc', '']) {
      const progress = processGenuiSpec({ items: [{ type: 'progress', label: 'P', value: bad }] })
      expect(progress.errors.length > 0 || progress.renderedCount === 0).toBe(true)
    }
  })
})

describe('symmetric structural, form, and record aliases', () => {
  it('normalizes container children/panels/sections aliases cleanly', () => {
    const processed = processGenuiSpec({
      items: [
        { type: 'row', children: [{ type: 'text', content: 'A' }] },
        { type: 'col', children: [{ type: 'text', content: 'B' }] },
        { type: 'grid', cols: 2, children: [{ type: 'text', content: 'C' }] },
        { type: 'card', title: 'Card', children: [{ type: 'text', content: 'D' }] },
        { type: 'tabs', panels: [{ title: 'T1', children: [{ type: 'text', content: 'E' }] }] },
        { type: 'accordion', sections: [{ label: 'A1', children: [{ type: 'text', content: 'F' }] }] },
      ],
    })
    expect(processed.errors).toEqual([])
    expect(isRenderableProcess(processed)).toBe(true)
    expect(processed.renderedCount).toBe(12)
  })

  it('normalizes label, form, choice, quiz, diagram, and echart record aliases', () => {
    const processed = processGenuiSpec({
      items: [
        { type: 'button', text: 'Run', action: 'run' },
        { type: 'checkbox', text: 'Accept' },
        { type: 'switch', text: 'Dark' },
        { type: 'link', text: 'Docs', href: 'https://example.com' },
        { type: 'stat', title: 'Users', value: '12' },
        { type: 'popover', title: 'Help', content: 'Info' },
        { type: 'segmented-control', id: 'seg', items: ['A', 'B'], value: 'A' },
        { type: 'steps', items: [{ label: 'S1', description: 'D1' }] },
        { type: 'timeline', steps: [{ label: 'T1', description: 'D2', date: '2026' }] },
        { type: 'choices', options: ['Opt A', { title: 'Opt B', description: 'Hint B' }] },
        { type: 'quiz', question: 'Q?', options: [{ text: 'Yes', correct: true }, { text: 'No' }] },
        {
          type: 'diagram',
          kind: 'flowchart',
          nodes: [{ id: 'a', name: 'Start', desc: 'Begin' }, { id: 'b', title: 'End' }],
          edges: [{ source: 'a', target: 'b' }],
        },
        {
          type: 'echart',
          preset: 'sankey',
          links: [{ source: 'A', target: 'B', value: 10 }],
        },
      ],
    })
    expect(processed.errors).toEqual([])
    expect(isRenderableProcess(processed)).toBe(true)
    expect(processed.renderedCount).toBe(13)
  })

  it('preserves strict semantic boundaries and validate_dsh_ui warning diagnostics', async () => {
    expect(processGenuiSpec({ items: [{ type: 'chart', variant: 'bars', data: [{ label: 'A', value: 1 }] }] }).errors.length).toBeGreaterThan(0)
    expect(processGenuiSpec({ items: [{ type: 'chart', kind: 'donut', data: [{ label: 'A', value: 1 }], series: [{ label: 'S', data: [{ label: 'A', value: 1 }] }] }] }).errors.length).toBeGreaterThan(0)
    expect(processGenuiSpec({ items: [{ type: 'compare', before: { src: '/a.png', label: 'A' } }] }).renderedCount).toBe(0)

    const vtool = createValidateDshUiTool()
    const aliasResult = String(await vtool.execute({ spec: JSON.stringify({ items: [{ type: 'row', children: [{ type: 'text', content: 'hi' }] }] }) }))
    expect(aliasResult).toContain('status=valid')
    expect(aliasResult).toContain('warning=alias_normalized')

    const unknownResult = String(await vtool.execute({ spec: JSON.stringify({ items: [{ type: 'text', content: 'hi', bogusField: 1 }] }) }))
    expect(unknownResult).toContain('warning=unknown_field')
  })
})
