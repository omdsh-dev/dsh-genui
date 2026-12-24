// Lightweight panel `patch` primitive: recursive patchPanelSpecs merge,
// panel-store deterministic folding & stateIdentity preservation, fence
// publisher routing, and GenuiPanel form/slider/checkbox state retention +
// removed-field submission cleanup.
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { evaluateComputed } from '../src/client/computed.ts'
import { renderGenuiFence } from '../src/client/fence-render.tsx'
import { processGenuiSpec } from '../src/client/guard.ts'
import { setLocale } from '../src/client/i18n/index.ts'
import { loadBlockState } from '../src/client/interaction-store.ts'
import { GenuiPanel } from '../src/client/panel.tsx'
import {
  applyPanelOperation,
  clearSessionPanel,
  getPanelSpec,
  getPanelStateKey,
  patchPanelSpecs,
  requestPanelExpand,
  setPanelLimits,
} from '../src/client/panel-store.ts'
import type { GenuiSpec } from '../src/client/spec.ts'

const SESSION = 'panel-patch-session'

beforeEach(() => {
  setLocale('en')
})

afterEach(() => {
  cleanup()
  clearSessionPanel(SESSION)
  localStorage.clear()
  setPanelLimits({ maxNodes: 200, maxAppends: 200 })
})

const ctx = (seq: number, block = 0, fence = 0) => ({
  sessionId: SESSION,
  source: { id: JSON.stringify(['assistant', seq, block, fence]), order: [seq, block, fence] as const },
})

describe('patchPanelSpecs', () => {
  it('replaces top-level and nested nodes by id across row, col, grid, card, and tabs', () => {
    const prev: GenuiSpec = {
      title: 'Initial',
      items: [
        { type: 'stat', id: 'top-stat', label: 'Cost', value: '$100' },
        {
          type: 'row',
          items: [
            {
              type: 'col',
              items: [
                {
                  type: 'card',
                  title: 'Metrics',
                  items: [{ type: 'text', id: 'card-text', content: 'old card text' }],
                },
              ],
            },
            {
              type: 'grid',
              cols: 2,
              items: [{ type: 'badge', id: 'grid-badge', label: 'old' }],
            },
          ],
        },
        {
          type: 'tabs',
          tabs: [
            { label: 'Overview', items: [{ type: 'text', id: 'tab-item', content: 'old tab' }] },
          ],
        },
      ],
    }

    const patched = patchPanelSpecs(prev, {
      panel: true,
      patch: true,
      title: 'Updated',
      items: [
        { type: 'stat', id: 'top-stat', label: 'Cost', value: '$250' },
        { type: 'text', id: 'card-text', content: 'new card text' },
        { type: 'badge', id: 'grid-badge', label: 'new' },
        { type: 'text', id: 'tab-item', content: 'new tab' },
        { type: 'text', id: 'unmatched-tail', content: 'appended tail' },
      ],
    })

    expect(patched.title).toBe('Updated')
    expect(patched.patch).toBeUndefined()
    expect(patched.items).toHaveLength(4)
    expect(patched.items[0]).toEqual({ type: 'stat', id: 'top-stat', label: 'Cost', value: '$250' })
    expect(patched.items[3]).toEqual({ type: 'text', id: 'unmatched-tail', content: 'appended tail' })
    const row = patched.items[1] as { items: Array<{ items: unknown[] }> }
    const card = row.items[0]!.items[0] as { items: unknown[] }
    expect(card.items[0]).toEqual({ type: 'text', id: 'card-text', content: 'new card text' })
    expect(row.items[1]!.items[0]).toEqual({ type: 'badge', id: 'grid-badge', label: 'new' })
    const tabs = patched.items[2] as { tabs: Array<{ items: unknown[] }> }
    expect(tabs.tabs[0]!.items[0]).toEqual({ type: 'text', id: 'tab-item', content: 'new tab' })
  })

  it('removes nodes listed in removeIds and upserts computed fields by id', () => {
    const prev: GenuiSpec = {
      title: 'Dashboard',
      computed: [
        { id: 'subtotal', expr: 'qty * 10' },
        { id: 'tax', expr: 'subtotal * 0.1' },
      ],
      items: [
        { type: 'input', id: 'qty', inputType: 'number', value: '2' },
        { type: 'callout', id: 'stale-alert', title: 'Alert', content: 'expired' },
        {
          type: 'card',
          items: [
            { type: 'text', id: 'keep-me', content: 'Total {{total}}' },
            { type: 'text', id: 'nested-stale', content: 'remove me' },
          ],
        },
      ],
    }

    const patched = patchPanelSpecs(prev, {
      panel: true,
      patch: true,
      removeIds: ['stale-alert', 'nested-stale'],
      computed: [
        { id: 'subtotal', expr: 'qty * 20' },
        { id: 'total', expr: 'subtotal + tax' },
      ],
      items: [{ type: 'stat', id: 'latency-stat', label: 'Latency', value: '12ms' }],
    })

    expect(patched.title).toBe('Dashboard')
    expect(patched.removeIds).toBeUndefined()
    expect(patched.items.map(n => n.id)).toEqual(['qty', undefined, 'latency-stat'])
    const card = patched.items[1] as { items: Array<{ id?: string }> }
    expect(card.items.map(n => n.id)).toEqual(['keep-me'])
    expect(evaluateComputed(patched, {}).values).toEqual({
      subtotal: 40,
      tax: 4,
      total: 44,
    })
  })
})

describe('panel-store patch lifecycle and guard validation', () => {
  it('validates node id and removeIds in processGenuiSpec without unknown-field warnings', () => {
    const valid = processGenuiSpec({
      panel: true,
      patch: true,
      removeIds: ['stale'],
      items: [{ type: 'stat', id: 'cost', label: 'Cost', value: '10' }],
    }, { panelOperation: 'patch' })
    expect(valid.errors).toEqual([])
    expect(valid.warnings).toEqual([])
    expect(valid.spec?.items[0]?.id).toBe('cost')
    expect(valid.spec?.removeIds).toEqual(['stale'])

    const badId = processGenuiSpec({
      items: [{ type: 'text', id: '   ', content: 'hi' }],
    })
    expect(badId.errors.some(e => e.includes("'id' must be a non-empty string"))).toBe(true)

    const badRemove = processGenuiSpec({
      panel: true,
      patch: true,
      removeIds: ['ok', ''],
      items: [],
    }, { panelOperation: 'patch' })
    expect(badRemove.errors.some(e => e.includes('spec.removeIds[1]'))).toBe(true)
  })

  it('keeps stateIdentity stable across replace -> patch -> patch and handles out-of-order, replay, reload, and overflow', () => {
    expect(applyPanelOperation(SESSION, {
      sourceId: 'r:1',
      order: [1, 0, 0],
      mode: 'replace',
      spec: {
        title: 'Plan',
        items: [
          { type: 'stat', id: 'cost', label: 'Cost', value: '$100' },
          { type: 'text', id: 'status', content: 'v1' },
        ],
      },
    })).toBe('accepted')
    const keyAfterReplace = getPanelStateKey(SESSION)
    expect(keyAfterReplace).toBeDefined()

    // Patch 2 arrives before Patch 1 (out-of-order)
    expect(applyPanelOperation(SESSION, {
      sourceId: 'p:3',
      order: [3, 0, 0],
      mode: 'patch',
      spec: { panel: true, patch: true, items: [{ type: 'text', id: 'status', content: 'v3' }] },
    })).toBe('accepted')
    expect(getPanelStateKey(SESSION)).toBe(keyAfterReplace)

    expect(applyPanelOperation(SESSION, {
      sourceId: 'p:2',
      order: [2, 0, 0],
      mode: 'patch',
      spec: { panel: true, patch: true, items: [{ type: 'stat', id: 'cost', label: 'Cost', value: '$200' }] },
    })).toBe('accepted')
    expect(getPanelStateKey(SESSION)).toBe(keyAfterReplace)
    expect(getPanelSpec(SESSION)?.items).toEqual([
      { type: 'stat', id: 'cost', label: 'Cost', value: '$200' },
      { type: 'text', id: 'status', content: 'v3' },
    ])

    // Idempotent replay
    expect(applyPanelOperation(SESSION, {
      sourceId: 'p:2',
      order: [2, 0, 0],
      mode: 'patch',
      spec: { panel: true, patch: true, items: [{ type: 'stat', id: 'cost', label: 'Cost', value: '$200' }] },
    })).toBe('idempotent')

    // Reload hydration keeps snapshot and stateIdentity
    clearSessionPanel(SESSION)
    expect(getPanelStateKey(SESSION)).toBe(keyAfterReplace)
    expect(getPanelSpec(SESSION)?.items[0]).toEqual({ type: 'stat', id: 'cost', label: 'Cost', value: '$200' })

    // Over-budget patch is rejected atomically without corrupting existing snapshot
    setPanelLimits({ maxNodes: 3 })
    expect(applyPanelOperation(SESSION, {
      sourceId: 'p:4',
      order: [4, 0, 0],
      mode: 'patch',
      spec: {
        panel: true,
        patch: true,
        items: [
          { type: 'text', id: 'extra-1', content: '1' },
          { type: 'text', id: 'extra-2', content: '2' },
        ],
      },
    })).toBe('overflow')
    expect(getPanelSpec(SESSION)?.items).toHaveLength(2)
  })

  it('routes patch:true fences through FencePanelPublisher and gates incomplete JSON', () => {
    render(renderGenuiFence(JSON.stringify({
      panel: true,
      items: [{ type: 'stat', id: 's1', label: 'Score', value: '1' }],
    }), 'k1', ctx(1)) as never)

    // Incomplete JSON patch must not publish
    const truncated = JSON.stringify({
      panel: true,
      patch: true,
      items: [{ type: 'stat', id: 's1', label: 'Score', value: '2' }],
    }).slice(0, -4)
    render(renderGenuiFence(truncated, 'k2', ctx(2)) as never)
    expect(getPanelSpec(SESSION)?.items[0]).toEqual({ type: 'stat', id: 's1', label: 'Score', value: '1' })

    // Complete JSON patch publishes and updates in place
    render(renderGenuiFence(JSON.stringify({
      panel: true,
      patch: true,
      items: [{ type: 'stat', id: 's1', label: 'Score', value: '99' }],
    }), 'k3', ctx(3)) as never)
    expect(getPanelSpec(SESSION)?.items[0]).toEqual({ type: 'stat', id: 's1', label: 'Score', value: '99' })
  })
})

describe('GenuiPanel interactive state preservation across patch updates', () => {
  it('preserves input, slider, and checkbox values on patch and excludes removed fields from submit payload', () => {
    const initialSpec: GenuiSpec = {
      title: 'Cloud Budget',
      items: [
        { type: 'input', id: 'budget', label: 'Budget', value: '1000' },
        { type: 'slider', id: 'qps', label: 'Concurrency', min: 10, max: 100, value: 20 },
        { type: 'checkbox', group: 'compliance', label: 'SOC2' },
        { type: 'input', id: 'tempNote', label: 'Temp Note', value: '' },
        { type: 'stat', id: 'cost-summary', label: 'Estimated', value: '$500' },
        { type: 'submit', label: 'Apply', action: 'apply' },
      ],
    }
    applyPanelOperation(SESSION, { sourceId: 'base:1', order: [1, 0, 0], mode: 'replace', spec: initialSpec })

    const sent: Array<Record<string, unknown>> = []
    const view = render(
      <GenuiPanel
        sessionId={SESSION}
        sendGenuiAction={(_action, payload) => { sent.push(payload) }}
        insertTemplate={() => {}}
      />,
    )
    act(() => requestPanelExpand(SESSION))

    // User modifies input, slider, checkbox, and temporary input
    fireEvent.change(view.getByLabelText('Budget'), { target: { value: '2500' } })
    fireEvent.change(view.getByRole('slider', { name: 'Concurrency' }), { target: { value: '80' } })
    fireEvent.click(view.getByRole('checkbox', { name: 'SOC2' }))
    fireEvent.change(view.getByLabelText('Temp Note'), { target: { value: 'will be removed' } })

    // Apply patch: update cost-summary in place and remove tempNote via removeIds
    act(() => {
      applyPanelOperation(SESSION, {
        sourceId: 'patch:2',
        order: [2, 0, 0],
        mode: 'patch',
        spec: {
          panel: true,
          patch: true,
          removeIds: ['tempNote'],
          items: [{ type: 'stat', id: 'cost-summary', label: 'Estimated', value: '$1280' }],
        },
      })
    })

    // Patched node updated in place; untouched user inputs preserved; removed field gone
    expect(view.getByText('$1280')).toBeTruthy()
    expect(view.queryByText('$500')).toBeNull()
    expect(view.getByLabelText('Budget')).toHaveProperty('value', '2500')
    expect(view.getByRole('slider', { name: 'Concurrency' })).toHaveProperty('value', '80')
    expect((view.getByRole('checkbox', { name: 'SOC2' }) as HTMLInputElement).checked).toBe(true)
    expect(view.queryByLabelText('Temp Note')).toBeNull()

    // Submit payload contains preserved values and excludes removed field
    fireEvent.click(view.getByRole('button', { name: 'Apply', exact: true }))
    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({
      fields: { budget: '2500', qps: '80' },
      answers: { compliance: ['SOC2'] },
    })
    expect((sent[0]!.fields as Record<string, unknown>)).not.toHaveProperty('tempNote')

    view.unmount()
    const persisted = loadBlockState(getPanelStateKey(SESSION)!)
    expect(persisted?.fields).toEqual({ budget: '2500', qps: '80' })
    expect(persisted?.multiAnswers).toEqual({ compliance: ['SOC2'] })
  })
})
