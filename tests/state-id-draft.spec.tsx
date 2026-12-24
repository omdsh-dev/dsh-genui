// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GenuiActionContext } from '../src/client/action-context.ts'
import { renderGenuiFence } from '../src/client/fence-render.tsx'
import { repairGenuiSpec, validateCanonicalGenuiSpec } from '../src/client/guard.ts'
import { fenceStateKey, panelStateKey } from '../src/client/interaction-store.ts'
import { applyPanelOperation, clearSessionPanel, getPanelStateKey } from '../src/client/panel-store.ts'
import type { GenuiSpec } from '../src/client/spec.ts'

beforeEach(() => {
  localStorage.clear()
})

afterEach(() => {
  cleanup()
  localStorage.clear()
})

describe('stateId schema, guard, and key helpers', () => {
  it('validates and repairs optional stateId on GenuiSpec', () => {
    expect(validateCanonicalGenuiSpec({ stateId: 'order-form', items: [{ type: 'text', content: 'hi' }] }).ok).toBe(true)
    expect(validateCanonicalGenuiSpec({ stateId: 123, items: [{ type: 'text', content: 'hi' }] }).ok).toBe(false)

    const repaired = repairGenuiSpec({ stateId: '  order-form  ', items: [{ type: 'text', content: 'hi' }] })
    expect(repaired?.stateId).toBe('order-form')

    const blank = repairGenuiSpec({ stateId: '   ', items: [{ type: 'text', content: 'hi' }] })
    expect(blank?.stateId).toBeUndefined()

    const longId = 'a'.repeat(200)
    expect(repairGenuiSpec({ stateId: longId, items: [{ type: 'text', content: 'hi' }] })?.stateId).toHaveLength(128)
  })

  it('prefers sessionId + stateId and falls back to content fingerprint when omitted', () => {
    const k1 = fenceStateKey('sess-1', 'slot-1', '{"v":1}', 'draft-form')
    const k2 = fenceStateKey('sess-1', 'slot-2', '{"v":2}', 'draft-form')
    const otherSession = fenceStateKey('sess-2', 'slot-1', '{"v":1}', 'draft-form')
    expect(k1).toBe(k2)
    expect(k1).not.toBe(otherSession)

    const noId1 = fenceStateKey('sess-1', 'slot-1', '{"v":1}')
    const noId2 = fenceStateKey('sess-1', 'slot-2', '{"v":2}')
    expect(noId1).not.toBe(noId2)
    expect(noId1.startsWith('f:sess-1:')).toBe(true)

    expect(panelStateKey('sess-1', '{"v":1}', 'panel-form')).toBe(panelStateKey('sess-1', '{"v":2}', 'panel-form'))
    expect(panelStateKey('sess-1', '{"v":1}', 'panel-form')).not.toBe(panelStateKey('sess-2', '{"v":1}', 'panel-form'))
  })

  it('keeps the same panel stateKey across replace operations sharing stateId', () => {
    const sid = 'panel-state-id-session'
    applyPanelOperation(sid, {
      sourceId: 'op-1',
      order: [1, 0, 0],
      mode: 'replace',
      spec: { stateId: 'shared-panel', title: 'v1', items: [{ type: 'input', id: 'name', label: 'Name' }] },
    })
    const key1 = getPanelStateKey(sid)
    applyPanelOperation(sid, {
      sourceId: 'op-2',
      order: [2, 0, 0],
      mode: 'replace',
      spec: { stateId: 'shared-panel', title: 'v2', items: [{ type: 'input', id: 'name', label: 'Full Name' }] },
    })
    const key2 = getPanelStateKey(sid)
    expect(key1).toBe(key2)
    clearSessionPanel(sid)
  })
})

describe('multi-turn stateId draft continuity and safe pruning', () => {
  const specV1: GenuiSpec = {
    stateId: 'release-form',
    title: '发布单 v1',
    items: [
      { type: 'input', id: 'service', label: '服务名' },
      { type: 'input', id: 'legacyNote', label: '旧备注' },
      { type: 'input', id: 'token', label: '密钥', inputType: 'password' },
      { type: 'select', id: 'region', label: '区域', options: ['cn-east', 'us-west'] },
      { type: 'date-picker', id: 'due', label: '截止日期', max: '2026-12-31' },
      { type: 'radio', group: 'tier', label: '规格', options: ['standard', 'pro'] },
      { type: 'checkbox', group: 'checks', label: '单测通过' },
      { type: 'checkbox', group: 'checks', label: '旧检查项' },
      { type: 'submit', label: '提交', action: 'submit-release' },
    ],
  }

  const specV2: GenuiSpec = {
    stateId: 'release-form',
    title: '发布单 v2（微调文案并调整字段）',
    items: [
      { type: 'input', id: 'service', label: '目标服务名' },
      { type: 'input', id: 'owner', label: '负责人' },
      { type: 'input', id: 'token', label: '密钥', inputType: 'password' },
      // Removed 'us-west' option
      { type: 'select', id: 'region', label: '区域', options: ['cn-east', 'eu-central'] },
      // Tightened max date so 2026-12-20 becomes out-of-range
      { type: 'date-picker', id: 'due', label: '截止日期', max: '2026-11-30' },
      { type: 'radio', group: 'tier', label: '规格', options: ['standard', 'pro'] },
      // Removed '旧检查项'
      { type: 'checkbox', group: 'checks', label: '单测通过' },
      { type: 'submit', label: '提交', action: 'submit-release' },
    ],
  }

  it('preserves surviving drafts across turns, prunes removed fields/options/out-of-range dates, and never persists passwords', () => {
    const onAction = vi.fn(async () => ({ status: 'sent' as const }))
    const view1 = render(
      <GenuiActionContext.Provider value={onAction}>
        {renderGenuiFence(JSON.stringify(specV1), 'turn-1', {
          sessionId: 'sess-alpha',
          source: { id: 'msg-1:0', order: [1, 0, 0] },
        })}
      </GenuiActionContext.Provider>,
    )

    fireEvent.change(screen.getByLabelText('服务名'), { target: { value: 'billing-api' } })
    fireEvent.change(screen.getByLabelText('旧备注'), { target: { value: 'should-be-pruned' } })
    fireEvent.change(screen.getByLabelText('密钥'), { target: { value: 'top-secret-password' } })
    fireEvent.change(screen.getByLabelText('区域'), { target: { value: 'us-west' } })
    fireEvent.change(screen.getByLabelText('截止日期'), { target: { value: '2026-12-20' } })
    fireEvent.click(screen.getByLabelText('pro'))
    fireEvent.click(screen.getByLabelText('单测通过'))
    fireEvent.click(screen.getByLabelText('旧检查项'))

    // Unmount flushes durable state immediately to localStorage.
    view1.unmount()

    // Password must never be written to localStorage.
    expect(localStorage.getItem('dsh.genui.interaction')).not.toContain('top-secret-password')

    // Render v2 in the SAME session with the SAME stateId.
    render(
      <GenuiActionContext.Provider value={onAction}>
        {renderGenuiFence(JSON.stringify(specV2), 'turn-2', {
          sessionId: 'sess-alpha',
          source: { id: 'msg-2:0', order: [2, 0, 0] },
        })}
      </GenuiActionContext.Provider>,
    )

    // Surviving draft & valid selections are preserved.
    expect((screen.getByLabelText('目标服务名') as HTMLInputElement).value).toBe('billing-api')
    expect((screen.getByLabelText('密钥') as HTMLInputElement).value).toBe('')
    expect((screen.getByLabelText('pro') as HTMLInputElement).checked).toBe(true)
    expect((screen.getByLabelText('单测通过') as HTMLInputElement).checked).toBe(true)
    // Invalid select option and out-of-range date were pruned.
    expect((screen.getByLabelText('区域') as HTMLSelectElement).value).toBe('')
    expect((screen.getByLabelText('截止日期') as HTMLInputElement).value).toBe('')

    // Fill the newly added field + valid region + valid date and submit.
    fireEvent.change(screen.getByLabelText('负责人'), { target: { value: 'Alice' } })
    fireEvent.change(screen.getByLabelText('区域'), { target: { value: 'eu-central' } })
    fireEvent.change(screen.getByLabelText('截止日期'), { target: { value: '2026-11-15' } })
    fireEvent.click(screen.getByRole('button', { name: '提交' }))

    expect(onAction).toHaveBeenCalledTimes(1)
    expect(onAction).toHaveBeenCalledWith('submit-release', expect.objectContaining({
      type: 'submit',
      answers: { tier: 'pro', checks: ['单测通过'] },
      fields: {
        service: 'billing-api',
        owner: 'Alice',
        region: 'eu-central',
        due: '2026-11-15',
      },
    }))
    // Removed field and password must not leak into submit payload.
    const submittedPayload = onAction.mock.calls[0]![1] as { fields: Record<string, string> }
    expect(submittedPayload.fields).not.toHaveProperty('legacyNote')
    expect(submittedPayload.fields).not.toHaveProperty('token')
  })

  it('isolates cards across different sessions even with the same stateId, and isolates cards without stateId', () => {
    const view1 = render(
      <GenuiActionContext.Provider value={vi.fn()}>
        {renderGenuiFence(JSON.stringify(specV1), 'turn-1', {
          sessionId: 'sess-A',
          source: { id: 'msg-1:0', order: [1, 0, 0] },
        })}
      </GenuiActionContext.Provider>,
    )
    fireEvent.change(screen.getByLabelText('服务名'), { target: { value: 'only-in-A' } })
    view1.unmount()

    // Different session with same stateId must NOT inherit draft.
    const viewB = render(
      <GenuiActionContext.Provider value={vi.fn()}>
        {renderGenuiFence(JSON.stringify(specV2), 'turn-2', {
          sessionId: 'sess-B',
          source: { id: 'msg-1:0', order: [1, 0, 0] },
        })}
      </GenuiActionContext.Provider>,
    )
    expect((screen.getByLabelText('目标服务名') as HTMLInputElement).value).toBe('')
    viewB.unmount()

    // Without stateId, two cards with different content in the same session are isolated.
    const noId1: GenuiSpec = { title: 'Card 1', items: [{ type: 'input', id: 'name', label: '姓名' }] }
    const noId2: GenuiSpec = { title: 'Card 2', items: [{ type: 'input', id: 'name', label: '姓名' }] }
    const vNoId1 = render(
      <GenuiActionContext.Provider value={vi.fn()}>
        {renderGenuiFence(JSON.stringify(noId1), 'k1', {
          sessionId: 'sess-A',
          source: { id: 'msg-10:0', order: [10, 0, 0] },
        })}
      </GenuiActionContext.Provider>,
    )
    fireEvent.change(screen.getByLabelText('姓名'), { target: { value: 'Bob' } })
    vNoId1.unmount()

    render(
      <GenuiActionContext.Provider value={vi.fn()}>
        {renderGenuiFence(JSON.stringify(noId2), 'k2', {
          sessionId: 'sess-A',
          source: { id: 'msg-11:0', order: [11, 0, 0] },
        })}
      </GenuiActionContext.Provider>,
    )
    expect((screen.getByLabelText('姓名') as HTMLInputElement).value).toBe('')
  })
})
