// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { GenuiBlock } from '../src/client/GenuiBlock.tsx'
import { repairGenuiSpec } from '../src/client/guard.ts'
import { analyzeSubmissionRegistry } from '../src/client/submission-registry.ts'
import { boundField } from '../src/client/blocks/render-node.tsx'
import type { AnswersState } from '../src/client/blocks/state.ts'
import type { GenuiSpec } from '../src/client/spec.ts'

afterEach(() => {
  cleanup()
  localStorage.clear()
})

describe('Cross-link selection schema, guard, and submission registry', () => {
  it('sanitizes id, selectColumn, and filter on table, chart, and echart', () => {
    const raw = {
      items: [
        {
          type: 'chart',
          id: 'region_chart',
          kind: 'bars',
          data: [{ label: '华东', value: 420 }],
        },
        {
          type: 'table',
          id: 'customer_tbl',
          selectColumn: 99,
          columns: ['客户', '区域', '营收'],
          rows: [['A', '华东', 180]],
        },
        {
          type: 'echart',
          id: 'ec_region',
          filter: 'region_chart',
          variant: 'bar',
          data: [{ label: '华东', value: 420 }],
        },
      ],
    }
    const guarded = repairGenuiSpec(raw)
    expect(guarded).not.toBeNull()
    const [chart, table, echart] = guarded!.items
    expect(chart?.type === 'chart' && chart.id).toBe('region_chart')
    expect(table?.type === 'table' && table.id).toBe('customer_tbl')
    // selectColumn clamped to columns.length - 1 = 2
    expect(table?.type === 'table' && table.selectColumn).toBe(2)
    expect(echart?.type === 'echart' && echart.id).toBe('ec_region')
    expect(echart?.type === 'echart' && echart.filter).toBe('region_chart')
  })

  it('registers chart, echart, and table with id in submission-registry and flags duplicate ids', () => {
    const spec: GenuiSpec = {
      items: [
        { type: 'chart', id: 'region', kind: 'bars', data: [{ label: '华东', value: 420 }] },
        { type: 'table', id: 'picked', columns: ['客户', '区域'], rows: [['星辰', '华东']] },
        { type: 'echart', id: 'ec_pick', variant: 'pie', data: [{ label: '华北', value: 310 }] },
      ],
    }
    const { registry, diagnostics } = analyzeSubmissionRegistry(spec)
    expect(diagnostics).toHaveLength(0)
    expect(registry.members.get('region')).toMatchObject({ kind: 'field', fieldType: 'chart' })
    expect(registry.members.get('picked')).toMatchObject({ kind: 'field', fieldType: 'table' })
    expect(registry.members.get('ec_pick')).toMatchObject({ kind: 'field', fieldType: 'echart' })

    const dupSpec: GenuiSpec = {
      items: [
        { type: 'chart', id: 'dup', kind: 'bars', data: [{ label: 'A', value: 1 }] },
        { type: 'table', id: 'dup', columns: ['Col'], rows: [['A']] },
      ],
    }
    const dup = analyzeSubmissionRegistry(dupSpec)
    expect(dup.diagnostics.some(d => d.includes("'dup'"))).toBe(true)
  })

  it('boundField returns undefined for hidden or secretFields', () => {
    const answers: AnswersState = {
      answers: {},
      multiAnswers: {},
      fields: { region: '华东', secret_key: 's3cr3t', hidden_src: '华北' },
      hidden: new Set(['hidden_src']),
      secretFields: new Set(['secret_key']),
      locked: false,
      round: 0,
      setAnswer: () => {},
      setMultiAnswer: () => {},
      setField: () => {},
      setLocked: () => {},
      reset: () => {},
      setVisualState: () => {},
      visualStates: {},
    }
    expect(boundField(answers, 'region')).toBe('华东')
    expect(boundField(answers, 'secret_key')).toBeUndefined()
    expect(boundField(answers, 'hidden_src')).toBeUndefined()
  })
})

describe('Chart → Table instant cross-linking', () => {
  const q3Spec: GenuiSpec = {
    title: 'Q3 区域营收看板',
    items: [
      {
        type: 'chart',
        id: 'region',
        kind: 'bars',
        data: [
          { label: '华东', value: 420 },
          { label: '华北', value: 380 },
          { label: '华南', value: 370 },
        ],
      },
      {
        type: 'table',
        columns: ['客户', '区域', '营收'],
        types: ['text', 'text', 'number'],
        filter: 'region',
        total: true,
        rows: [
          ['客户A', '华东', 180],
          ['客户B', '华东', 140],
          ['客户C', '华东', 100],
          ['客户D', '华北', 200],
          ['客户E', '华北', 180],
          ['客户F', '华南', 220],
          ['客户G', '华南', 150],
        ],
      },
    ],
  }

  it('filters 7 rows to 3 rows and recalculates total 1,170 -> 420 -> 1,170 with zero action calls', () => {
    const onAction = vi.fn()
    const { container } = render(<GenuiBlock spec={q3Spec} onAction={onAction} />)

    const getBodyRows = () => container.querySelectorAll('tbody tr')
    const getFootText = () => Array.from(container.querySelectorAll('tfoot')).map(el => el.textContent ?? '').join(' ')

    expect(getBodyRows().length).toBe(7)
    expect(getFootText()).toContain('1,170')

    const eastBar = screen.getByLabelText('华东: 420')
    fireEvent.click(eastBar)

    expect(getBodyRows().length).toBe(3)
    expect(getFootText()).toContain('420')
    expect(eastBar.getAttribute('aria-pressed')).toBe('true')
    expect(onAction).not.toHaveBeenCalled()

    // Clicking the same bar again clears the filter and restores all 7 rows + 1,170 total
    fireEvent.click(eastBar)
    expect(getBodyRows().length).toBe(7)
    expect(getFootText()).toContain('1,170')
    expect(eastBar.getAttribute('aria-pressed')).toBe('false')
  })

  it('supports keyboard Enter and Space to toggle bar selection', () => {
    const { container } = render(<GenuiBlock spec={q3Spec} />)
    const getFootText = () => Array.from(container.querySelectorAll('tfoot')).map(el => el.textContent ?? '').join(' ')
    const northBar = screen.getByLabelText('华北: 380')

    fireEvent.keyDown(northBar, { key: 'Enter' })
    expect(container.querySelectorAll('tbody tr').length).toBe(2)
    expect(getFootText()).toContain('380')

    fireEvent.keyDown(northBar, { key: ' ' })
    expect(container.querySelectorAll('tbody tr').length).toBe(7)
  })

  it('clears downstream filter when source chart becomes hidden by when', () => {
    const spec: GenuiSpec = {
      items: [
        { type: 'select', id: 'mode', options: ['按区域', '全部'], selected: 0 },
        {
          type: 'chart',
          id: 'region',
          kind: 'bars',
          when: { field: 'mode', op: 'eq', value: '按区域' },
          data: [
            { label: '华东', value: 420 },
            { label: '华北', value: 380 },
          ],
        },
        {
          type: 'table',
          columns: ['客户', '区域', '营收'],
          filter: 'region',
          rows: [
            ['客户A', '华东', 180],
            ['客户B', '华北', 200],
          ],
        },
      ],
    }
    const { container } = render(<GenuiBlock spec={spec} />)
    fireEvent.click(screen.getByLabelText('华东: 420'))
    expect(container.querySelectorAll('tbody tr').length).toBe(1)

    // Hide the chart via select -> table recovers all rows because boundField ignores hidden keys
    const select = container.querySelector('select')!
    fireEvent.change(select, { target: { value: '全部' } })
    expect(container.querySelectorAll('tbody tr').length).toBe(2)
  })
})

describe('Table row single-select & interactive descendant safety', () => {
  it('selects row using selectColumn and does not toggle when clicking detail expand button', () => {
    const spec: GenuiSpec = {
      items: [
        {
          type: 'table',
          id: 'picked_region',
          selectColumn: 1,
          columns: ['客户', '区域', '营收'],
          rows: [
            ['客户A', '华东', 180],
            ['客户B', '华北', 200],
          ],
          details: [
            [{ type: 'text', content: '客户A 详细信息' }],
            [{ type: 'text', content: '客户B 详细信息' }],
          ],
        },
        {
          type: 'table',
          columns: ['订单', '区域'],
          filter: 'picked_region',
          rows: [
            ['ORD-1', '华东'],
            ['ORD-2', '华北'],
          ],
        },
      ],
    }
    const { container } = render(<GenuiBlock spec={spec} />)
    const tables = container.querySelectorAll('table')
    expect(tables.length).toBe(2)

    const secondTableRows = () => tables[1]!.querySelectorAll('tbody tr')
    expect(secondTableRows().length).toBe(2)

    // Clicking the detail expand button in row 0 should expand detail WITHOUT selecting the row
    const expandBtn = tables[0]!.querySelector('tbody tr button')!
    fireEvent.click(expandBtn)
    expect(tables[0]!.textContent).toContain('客户A 详细信息')
    expect(secondTableRows().length).toBe(2)

    // Clicking the row itself selects column 1 ('华东') and filters the second table
    const firstRow = tables[0]!.querySelector('tbody tr')!
    fireEvent.click(firstRow)
    expect(firstRow.getAttribute('aria-selected')).toBe('true')
    expect(secondTableRows().length).toBe(1)

    // Keyboard Enter toggles selection off
    fireEvent.keyDown(firstRow, { key: 'Enter' })
    expect(firstRow.getAttribute('aria-selected')).toBe('false')
    expect(secondTableRows().length).toBe(2)
  })
})
