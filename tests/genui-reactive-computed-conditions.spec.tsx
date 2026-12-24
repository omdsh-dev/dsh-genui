// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { GenuiBlock } from '../src/client/GenuiBlock.tsx'
import { GenuiActionContext } from '../src/client/action-context.ts'
import { evaluateComputed, resolveComputedSpec } from '../src/client/computed.ts'
import { EChartNode } from '../src/client/EChartNode.tsx'
import { repairGenuiSpec, validateGenuiSpec } from '../src/client/guard.ts'
import { GENUI_CHECKBOX_VALUE, type GenuiSpec } from '../src/client/spec.ts'
import { compileDshGo } from '../src/plugin/dsh-go-compiler.ts'

afterEach(() => { cleanup() })

describe('structural sharing and precompiled computed pipeline', () => {
  it('returns the exact same spec reference for static specs with no computed formulas or placeholders', () => {
    const spec: GenuiSpec = {
      title: 'Static Report',
      items: [
        { type: 'text', content: 'Plain text with no placeholders' },
        { type: 'table', columns: ['Name', 'Value'], rows: [['Alpha', '10'], ['Beta', '20']] },
        { type: 'echart', title: 'Sales', preset: 'bar', data: [{ label: 'Q1', value: 10 }, { label: 'Q2', value: 20 }] },
      ],
    }
    const result = evaluateComputed(spec, {})
    const resolved = resolveComputedSpec(spec, result)
    expect(resolved).toBe(spec)
  })

  it('preserves unrelated subtree references when only one computed target changes', () => {
    const echartNode = {
      type: 'echart' as const,
      title: 'Unrelated Chart',
      preset: 'bar' as const,
      data: [{ label: 'A', value: 10 }, { label: 'B', value: 20 }],
    }
    const tableNode = {
      type: 'table' as const,
      columns: ['Item', 'Qty'],
      rows: [['Widget', '3']],
    }
    const spec: GenuiSpec = {
      computed: [
        { id: 'total', expr: 'qty * 10' },
      ],
      items: [
        { type: 'slider', id: 'qty', label: 'Quantity', min: 1, max: 10, value: 2 },
        { type: 'stat', label: 'Total', value: '{{total}}' },
        echartNode,
        tableNode,
      ],
    }
    const r1 = resolveComputedSpec(spec, evaluateComputed(spec, { qty: '2' }))
    const r2 = resolveComputedSpec(spec, evaluateComputed(spec, { qty: '5' }))
    expect(r1).not.toBe(spec)
    expect(r2).not.toBe(r1)
    expect(r1.items[1]).not.toBe(r2.items[1])
    // Static siblings keep exact referential identity (copy-on-write)
    expect(r1.items[2]).toBe(echartNode)
    expect(r2.items[2]).toBe(echartNode)
    expect(r1.items[3]).toBe(tableNode)
    expect(r2.items[3]).toBe(tableNode)
  })

  it('still resolves {{missing}} placeholders when spec.computed is absent', () => {
    const spec: GenuiSpec = {
      items: [{ type: 'text', content: 'Value: {{missing}}' }],
    }
    const resolved = resolveComputedSpec(spec, evaluateComputed(spec, {}))
    expect(resolved).not.toBe(spec)
    expect((resolved.items[0] as { content: string }).content).not.toContain('{{missing}}')
    expect((resolved.items[0] as { content: string }).content).toMatch(/^Value: /)
  })

  it('attaches GENUI_CHECKBOX_VALUE only when a checkbox label is dynamically interpolated', () => {
    const spec: GenuiSpec = {
      computed: [{ id: 'price', expr: 'qty * 5' }],
      items: [
        { type: 'slider', id: 'qty', label: 'Qty', min: 1, max: 5, value: 2 },
        { type: 'checkbox', label: 'Static option', group: 'opts' },
        { type: 'checkbox', label: 'Add-on (${{price}})', group: 'opts' },
      ],
    }
    const resolved = resolveComputedSpec(spec, evaluateComputed(spec, { qty: '3' }))
    const staticCb = resolved.items[1] as Record<PropertyKey, unknown>
    const dynamicCb = resolved.items[2] as Record<PropertyKey, unknown>
    expect(staticCb).toBe(spec.items[1])
    expect(GENUI_CHECKBOX_VALUE in staticCb).toBe(false)
    expect(dynamicCb.label).toBe('Add-on ($15)')
    expect(dynamicCb[GENUI_CHECKBOX_VALUE]).toBe('Add-on (${{price}})')
  })

  it('wraps EChartNode in React.memo', () => {
    expect((EChartNode as unknown as { $$typeof?: symbol }).$$typeof).toBe(Symbol.for('react.memo'))
  })
})

describe('expanded 10-control computed input whitelist', () => {
  it('evaluates switch, segmented-control, radio, choices, checkbox, and date-picker inputs deterministically', () => {
    const spec: GenuiSpec = {
      computed: [
        { id: 'swVal', expr: 'express * 50' },
        { id: 'segVal', expr: 'tier * 10' },
        { id: 'radioVal', expr: 'plan * 2' },
        { id: 'choiceSingleVal', expr: 'region * 3' },
        { id: 'choiceMultiVal', expr: 'addons * 100' },
        { id: 'cbCountVal', expr: 'extras * 25' },
        { id: 'daysVal', expr: 'trip_dates * 200' },
        { id: 'total', expr: 'swVal + segVal + radioVal + choiceSingleVal + choiceMultiVal + cbCountVal + daysVal' },
      ],
      items: [
        { type: 'switch', id: 'express', label: 'Express shipping', checked: true },
        { type: 'segmented-control', id: 'tier', options: ['Basic', 'Pro', 'Max'], value: 'Pro', numericValues: { Basic: 1, Pro: 2, Max: 5 } },
        { type: 'radio', group: 'plan', options: ['Starter', 'Growth'], numericValues: { Starter: 10, Growth: 30 } },
        { type: 'choices', group: 'region', mode: 'single', items: [{ label: 'US' }, { label: 'EU' }], numericValues: { US: 5, EU: 8 } },
        { type: 'choices', group: 'addons', mode: 'multi', items: [{ label: 'Backup' }, { label: 'CDN' }, { label: 'WAF' }] },
        { type: 'checkbox', group: 'extras', label: 'A', checked: true },
        { type: 'checkbox', group: 'extras', label: 'B', checked: false },
        { type: 'date-picker', id: 'trip_dates', mode: 'range', value: '2026-05-01/2026-05-04' },
        { type: 'stat', label: 'Total', value: '{{total}}' },
      ],
    }

    const res = evaluateComputed(spec, {}, {
      answers: { plan: 'Growth', region: 'EU' },
      multiAnswers: { addons: ['Backup', 'CDN'], extras: ['A', 'B'] },
    })
    // express=1 -> 50; tier=Pro(2) -> 20; plan=Growth(30) -> 60; region=EU(8) -> 24;
    // addons=2 -> 200; extras=2 -> 50; trip_dates=3 days -> 600
    expect(res.values.swVal).toBe(50)
    expect(res.values.segVal).toBe(20)
    expect(res.values.radioVal).toBe(60)
    expect(res.values.choiceSingleVal).toBe(24)
    expect(res.values.choiceMultiVal).toBe(200)
    expect(res.values.cbCountVal).toBe(50)
    expect(res.values.daysVal).toBe(600)
    expect(res.values.total).toBe(1004)
  })

  it('excludes password inputs and editor controls from computed inputs', () => {
    const spec: GenuiSpec = {
      computed: [
        { id: 'leakSecret', expr: 'secret + 1' },
        { id: 'leakEditor', expr: 'doc + 1' },
      ],
      items: [
        { type: 'input', id: 'secret', inputType: 'password', label: 'Password', value: '123' },
        { type: 'editor', id: 'doc', value: '456' },
      ],
    }
    const validation = validateGenuiSpec(spec)
    expect(validation.ok).toBe(false)
    expect(validation.errors.some(e => e.includes('leakSecret'))).toBe(true)
    expect(validation.errors.some(e => e.includes('leakEditor'))).toBe(true)
  })

  it('updates computed values and submit payload when toggling a switch with id', () => {
    const onAction = vi.fn()
    const spec: GenuiSpec = {
      computed: [
        { id: 'cost', expr: '100 + rush * 40', format: 'currency:USD' },
      ],
      items: [
        { type: 'switch', id: 'rush', label: 'Rush delivery', checked: false },
        { type: 'stat', label: 'Cost', value: '{{cost}}' },
        { type: 'submit', label: 'Confirm', action: 'confirm_order', groups: ['rush'] },
      ],
    }
    const { getByRole, getByText } = render(
      <GenuiActionContext.Provider value={onAction}>
        <GenuiBlock spec={spec} animateEntrance={false} />
      </GenuiActionContext.Provider>,
    )
    expect(getByText(/100/)).toBeTruthy()

    const sw = getByRole('switch')
    fireEvent.click(sw)
    expect(getByText(/140/)).toBeTruthy()

    fireEvent.click(getByRole('button', { name: 'Confirm' }))
    expect(onAction).toHaveBeenCalledWith('confirm_order', expect.objectContaining({
      fields: expect.objectContaining({ rush: 'true' }),
    }))
  })
})

describe('compound and computed-driven when/enableWhen conditions', () => {
  it('evaluates and/or/not/all/any and computed values in when and enableWhen', () => {
    const onAction = vi.fn()
    const spec: GenuiSpec = {
      computed: [
        { id: 'total', expr: 'qty * price' },
      ],
      items: [
        { type: 'slider', id: 'qty', label: 'Qty', min: 1, max: 10, value: 2 },
        { type: 'slider', id: 'price', label: 'Price', min: 10, max: 100, step: 10, value: 30 },
        { type: 'switch', id: 'vip', label: 'VIP', checked: false },
        {
          type: 'callout',
          tone: 'warning',
          title: 'Over budget',
          content: 'Total exceeds 100 without VIP',
          when: {
            and: [
              { field: 'total', op: 'gt', value: 100 },
              { not: { field: 'vip', op: 'eq', value: 'true' } },
            ],
          },
        },
        {
          type: 'button',
          label: 'Approve',
          action: 'approve',
          enableWhen: {
            or: [
              { field: 'total', op: 'lte', value: 100 },
              { field: 'vip', op: 'eq', value: 'true' },
            ],
          },
        },
      ],
    }

    const { container, getByRole, queryByText } = render(
      <GenuiActionContext.Provider value={onAction}>
        <GenuiBlock spec={spec} animateEntrance={false} />
      </GenuiActionContext.Provider>,
    )
    // Initially total = 2 * 30 = 60 <= 100 -> warning hidden, Approve enabled
    expect(queryByText('Over budget')).toBeNull()
    expect(container.querySelector('[data-genui-gated]')).toBeNull()

    // Raise qty to 5 -> total = 150 > 100, vip=false -> warning shown, Approve gated
    const qtySlider = getByRole('slider', { name: 'Qty' })
    fireEvent.change(qtySlider, { target: { value: '5' } })
    expect(queryByText('Over budget')).toBeTruthy()
    expect(container.querySelector('[data-genui-gated]')).not.toBeNull()

    // Toggle VIP on -> warning hidden again, Approve enabled
    fireEvent.click(getByRole('switch'))
    expect(queryByText('Over budget')).toBeNull()
    expect(container.querySelector('[data-genui-gated]')).toBeNull()
  })

  it('excludes hidden input fields from downstream computed formulas and submit payload', () => {
    const onAction = vi.fn()
    const spec: GenuiSpec = {
      computed: [
        { id: 'total', expr: 'base + bonus' },
      ],
      items: [
        { type: 'switch', id: 'use_bonus', label: 'Include bonus', checked: true },
        { type: 'slider', id: 'base', label: 'Base', min: 0, max: 100, value: 100 },
        {
          type: 'slider',
          id: 'bonus',
          label: 'Bonus',
          min: 0,
          max: 100,
          value: 50,
          when: { field: 'use_bonus', op: 'eq', value: 'true' },
        },
        { type: 'stat', label: 'Total', value: '{{total}}' },
        { type: 'submit', label: 'Send', action: 'send_budget', groups: ['use_bonus', 'base', 'bonus'] },
      ],
    }

    const { getByRole, getByText, queryByText } = render(
      <GenuiActionContext.Provider value={onAction}>
        <GenuiBlock spec={spec} animateEntrance={false} />
      </GenuiActionContext.Provider>,
    )
    expect(getByText('150')).toBeTruthy()

    // Hide bonus -> bonus becomes invalid/absent in computed (no longer 150), and excluded from submit
    fireEvent.click(getByRole('switch'))
    expect(queryByText('150')).toBeNull()

    fireEvent.click(getByRole('button', { name: 'Send' }))
    expect(onAction).toHaveBeenCalledWith('send_budget', expect.objectContaining({
      fields: expect.not.objectContaining({ bonus: expect.anything() }),
    }))
  })

  it('rejects compound when exceeding depth 3 or 8 atoms, and rejects cross-layer when -> computed -> input cycles', () => {
    const tooDeep: GenuiSpec = {
      items: [
        { type: 'input', id: 'a', label: 'A' },
        {
          type: 'text',
          content: 'Too deep',
          when: {
            and: [{ or: [{ not: { and: [{ field: 'a', op: 'not-empty' }] } }] }],
          },
        },
      ],
    }
    expect(validateGenuiSpec(tooDeep).ok).toBe(false)

    const tooManyAtoms: GenuiSpec = {
      items: [
        { type: 'input', id: 'a', label: 'A' },
        {
          type: 'text',
          content: 'Too many',
          when: {
            and: Array.from({ length: 9 }, () => ({ field: 'a', op: 'not-empty' as const })),
          },
        },
      ],
    }
    expect(validateGenuiSpec(tooManyAtoms).ok).toBe(false)

    const crossLayerCycle: GenuiSpec = {
      computed: [
        { id: 'doubled', expr: 'x * 2' },
      ],
      items: [
        {
          type: 'slider',
          id: 'x',
          label: 'X',
          min: 0,
          max: 10,
          value: 5,
          when: { field: 'doubled', op: 'gt', value: 4 },
        },
      ],
    }
    const cycleRes = validateGenuiSpec(crossLayerCycle)
    expect(cycleRes.ok).toBe(false)
    expect(cycleRes.errors.some(e => /circular|cycle|循环/i.test(e))).toBe(true)
  })

  it('remains compatible with dsh-go compilation and repairGenuiSpec', () => {
    const spec: GenuiSpec = {
      computed: [
        { id: 'pct', expr: 'done * 10' },
      ],
      items: [
        { type: 'switch', id: 'flag', label: 'Flag', checked: true },
        { type: 'slider', id: 'done', label: 'Done', min: 0, max: 10, value: 4 },
        { type: 'progress', label: 'Completion', value: { $computed: 'pct' } },
      ],
    }
    const repaired = repairGenuiSpec(spec)
    expect(repaired).not.toBeNull()
    expect(validateGenuiSpec(repaired!).ok).toBe(true)
    const dshGo = compileDshGo(repaired!)
    expect(dshGo).toBeTruthy()
  })
})
