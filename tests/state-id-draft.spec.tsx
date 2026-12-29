// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GenuiActionContext } from '../src/client/action-context.ts'
import { VISUAL_BRIDGE } from '../src/client/blocks/visual-document.ts'
import { visualStateSlot } from '../src/client/blocks/visual-state.ts'
import { renderGenuiFence } from '../src/client/fence-render.tsx'
import { repairGenuiSpec, validateCanonicalGenuiSpec } from '../src/client/guard.ts'
import { fenceStateKey, loadBlockState, panelStateKey, sessionStateKey } from '../src/client/interaction-store.ts'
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

  it('Path A: hydrates surviving drafts and prunes invalid values when a streaming stateId fence settles, without overwriting on first edit', () => {
    const onAction = vi.fn(async () => ({ status: 'sent' as const }))
    const view1 = render(
      <GenuiActionContext.Provider value={onAction}>
        {renderGenuiFence(JSON.stringify(specV1), 'turn-1', {
          sessionId: 'sess-stream-a',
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
    view1.unmount()

    // Turn 2 mounts while streaming (source === undefined -> stateKey === undefined).
    const view2 = render(
      <GenuiActionContext.Provider value={onAction}>
        {renderGenuiFence(JSON.stringify(specV2), 'turn-2', {
          sessionId: 'sess-stream-a',
          mountKey: 'mount-turn-2',
        })}
      </GenuiActionContext.Provider>,
    )
    expect((screen.getByLabelText('目标服务名') as HTMLInputElement).value).toBe('')

    // Streaming settles: source arrives on the same mountKey -> delayed hydration without remounting.
    view2.rerender(
      <GenuiActionContext.Provider value={onAction}>
        {renderGenuiFence(JSON.stringify(specV2), 'turn-2', {
          sessionId: 'sess-stream-a',
          mountKey: 'mount-turn-2',
          source: { id: 'msg-2:0', order: [2, 0, 0] },
        })}
      </GenuiActionContext.Provider>,
    )

    expect((screen.getByLabelText('目标服务名') as HTMLInputElement).value).toBe('billing-api')
    expect((screen.getByLabelText('密钥') as HTMLInputElement).value).toBe('')
    expect((screen.getByLabelText('pro') as HTMLInputElement).checked).toBe(true)
    expect((screen.getByLabelText('单测通过') as HTMLInputElement).checked).toBe(true)
    expect((screen.getByLabelText('区域') as HTMLSelectElement).value).toBe('')
    expect((screen.getByLabelText('截止日期') as HTMLInputElement).value).toBe('')

    // First edit on the newly added field must merge with hydrated fields instead of wiping them.
    fireEvent.change(screen.getByLabelText('负责人'), { target: { value: 'Alice' } })
    view2.unmount()

    const stored = loadBlockState(sessionStateKey('sess-stream-a', 'release-form'))
    expect(stored?.fields).toEqual({
      service: 'billing-api',
      owner: 'Alice',
      region: '',
      due: '',
    })
    expect(stored?.answers).toEqual({ tier: 'pro' })
    expect(stored?.multiAnswers).toEqual({ checks: ['单测通过'] })
    expect(stored?.fields).not.toHaveProperty('legacyNote')
    expect(stored?.fields).not.toHaveProperty('token')
  })

  it('Path B: merges streaming-phase user edits (including explicit clear to empty string) with prior drafts on settle', () => {
    const specWithTwoFields: GenuiSpec = {
      stateId: 'release-form',
      title: '发布单',
      items: [
        { type: 'input', id: 'service', label: '服务名' },
        { type: 'input', id: 'notes', label: '备注' },
        { type: 'input', id: 'owner', label: '负责人' },
        { type: 'radio', group: 'tier', label: '规格', options: ['standard', 'pro'] },
        { type: 'checkbox', group: 'checks', label: '单测通过' },
      ],
    }

    const view1 = render(
      <GenuiActionContext.Provider value={vi.fn()}>
        {renderGenuiFence(JSON.stringify(specWithTwoFields), 'turn-1', {
          sessionId: 'sess-stream-b',
          source: { id: 'msg-1:0', order: [1, 0, 0] },
        })}
      </GenuiActionContext.Provider>,
    )
    fireEvent.change(screen.getByLabelText('服务名'), { target: { value: 'billing-api' } })
    fireEvent.change(screen.getByLabelText('备注'), { target: { value: 'old-note' } })
    fireEvent.click(screen.getByLabelText('pro'))
    fireEvent.click(screen.getByLabelText('单测通过'))
    view1.unmount()

    // Turn 2 mounts while streaming; user edits `owner` and explicitly clears `notes` to '' BEFORE settle.
    const view2 = render(
      <GenuiActionContext.Provider value={vi.fn()}>
        {renderGenuiFence(JSON.stringify(specWithTwoFields), 'turn-2', {
          sessionId: 'sess-stream-b',
          mountKey: 'mount-turn-2',
        })}
      </GenuiActionContext.Provider>,
    )
    fireEvent.change(screen.getByLabelText('负责人'), { target: { value: 'Alice' } })
    fireEvent.change(screen.getByLabelText('备注'), { target: { value: 'temp' } })
    fireEvent.change(screen.getByLabelText('备注'), { target: { value: '' } })

    // Settle -> field-level merge preserves streaming edits (`owner='Alice'`, `notes=''`) and restores untouched drafts.
    view2.rerender(
      <GenuiActionContext.Provider value={vi.fn()}>
        {renderGenuiFence(JSON.stringify(specWithTwoFields), 'turn-2', {
          sessionId: 'sess-stream-b',
          mountKey: 'mount-turn-2',
          source: { id: 'msg-2:0', order: [2, 0, 0] },
        })}
      </GenuiActionContext.Provider>,
    )

    expect((screen.getByLabelText('服务名') as HTMLInputElement).value).toBe('billing-api')
    expect((screen.getByLabelText('负责人') as HTMLInputElement).value).toBe('Alice')
    expect((screen.getByLabelText('备注') as HTMLInputElement).value).toBe('')
    expect((screen.getByLabelText('pro') as HTMLInputElement).checked).toBe(true)
    expect((screen.getByLabelText('单测通过') as HTMLInputElement).checked).toBe(true)

    const stored = loadBlockState(sessionStateKey('sess-stream-b', 'release-form'))
    expect(stored?.fields).toEqual({
      service: 'billing-api',
      notes: '',
      owner: 'Alice',
    })
    expect(stored?.answers).toEqual({ tier: 'pro' })
    expect(stored?.multiAnswers).toEqual({ checks: ['单测通过'] })
    view2.unmount()
  })

  it('Path C: sends delayed restoreState once to a ready VisualFrame on settle, and skips restoreState if iframe already saved locally during streaming', () => {
    const html = '<div id="app">counter</div>'
    const vizSpec: GenuiSpec = {
      stateId: 'viz-card',
      items: [{ type: 'visual', id: 'counter', title: '计数器', html }],
    }
    const slot = visualStateSlot('counter', html, true)

    // Turn 1: persist visual state { count: 7 }
    const view1 = render(
      <GenuiActionContext.Provider value={vi.fn()}>
        {renderGenuiFence(JSON.stringify(vizSpec), 'v1', {
          sessionId: 'sess-viz',
          source: { id: 'msg-1:0', order: [1, 0, 0] },
        })}
      </GenuiActionContext.Provider>,
    )
    const frame1 = view1.container.querySelector('iframe')!
    act(() => {
      window.dispatchEvent(new MessageEvent('message', {
        source: frame1.contentWindow,
        origin: 'null',
        data: { bridge: VISUAL_BRIDGE, type: 'saveState', value: { count: 7 } },
      }))
    })
    view1.unmount()
    expect(loadBlockState(sessionStateKey('sess-viz', 'viz-card'))?.visualStates?.[slot]).toBe(JSON.stringify({ count: 7 }))

    // Sub-case 1: Turn 2 iframe becomes ready during streaming, then settles -> receives restoreState once.
    const view2 = render(
      <GenuiActionContext.Provider value={vi.fn()}>
        {renderGenuiFence(JSON.stringify(vizSpec), 'v2', {
          sessionId: 'sess-viz',
          mountKey: 'viz-mount-2',
        })}
      </GenuiActionContext.Provider>,
    )
    const frame2 = view2.container.querySelector('iframe')!
    const postSpy2 = vi.spyOn(frame2.contentWindow!, 'postMessage')

    act(() => {
      window.dispatchEvent(new MessageEvent('message', {
        source: frame2.contentWindow,
        origin: 'null',
        data: { bridge: VISUAL_BRIDGE, type: 'ready' },
      }))
    })
    expect(postSpy2.mock.calls.filter(([msg]) => (msg as { type?: string })?.type === 'restoreState')).toHaveLength(0)

    view2.rerender(
      <GenuiActionContext.Provider value={vi.fn()}>
        {renderGenuiFence(JSON.stringify(vizSpec), 'v2', {
          sessionId: 'sess-viz',
          mountKey: 'viz-mount-2',
          source: { id: 'msg-2:0', order: [2, 0, 0] },
        })}
      </GenuiActionContext.Provider>,
    )
    const restoreCalls = postSpy2.mock.calls.filter(([msg]) => (msg as { type?: string })?.type === 'restoreState')
    expect(restoreCalls).toHaveLength(1)
    expect(restoreCalls[0]![0]).toEqual({ bridge: VISUAL_BRIDGE, type: 'restoreState', value: { count: 7 } })
    view2.unmount()

    // Sub-case 2: Turn 3 iframe sends ready AND saveState({ count: 99 }) during streaming -> settle keeps { count: 99 } and does NOT replay old { count: 7 }.
    const view3 = render(
      <GenuiActionContext.Provider value={vi.fn()}>
        {renderGenuiFence(JSON.stringify(vizSpec), 'v3', {
          sessionId: 'sess-viz',
          mountKey: 'viz-mount-3',
        })}
      </GenuiActionContext.Provider>,
    )
    const frame3 = view3.container.querySelector('iframe')!
    const postSpy3 = vi.spyOn(frame3.contentWindow!, 'postMessage')

    act(() => {
      window.dispatchEvent(new MessageEvent('message', {
        source: frame3.contentWindow,
        origin: 'null',
        data: { bridge: VISUAL_BRIDGE, type: 'ready' },
      }))
      window.dispatchEvent(new MessageEvent('message', {
        source: frame3.contentWindow,
        origin: 'null',
        data: { bridge: VISUAL_BRIDGE, type: 'saveState', value: { count: 99 } },
      }))
    })

    view3.rerender(
      <GenuiActionContext.Provider value={vi.fn()}>
        {renderGenuiFence(JSON.stringify(vizSpec), 'v3', {
          sessionId: 'sess-viz',
          mountKey: 'viz-mount-3',
          source: { id: 'msg-3:0', order: [3, 0, 0] },
        })}
      </GenuiActionContext.Provider>,
    )
    expect(postSpy3.mock.calls.filter(([msg]) => (msg as { type?: string })?.type === 'restoreState')).toHaveLength(0)
    expect(loadBlockState(sessionStateKey('sess-viz', 'viz-card'))?.visualStates?.[slot]).toBe(JSON.stringify({ count: 99 }))
    view3.unmount()
  })
})
