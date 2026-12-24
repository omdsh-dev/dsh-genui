// @vitest-environment jsdom
// Interaction & panel storage resilience:
// 1) isEmptyBlockState preserves explicit clears ('' / []) while treating default empty states as empty
// 2) Scenario A: mounting/unmounting 200 display-only or untouched GenuiBlocks & sidechat cards
//    never writes empty entries and never evicts real user drafts
// 3) Scenario B1: interaction-store evicts oldest LRU entries and retries on QuotaExceededError
// 4) Scenario B2: panel-store evicts oldest LRU sessions and retries on QuotaExceededError
// 5) Unrecoverable quota or privacy mode degrades safely without throwing and rate-limits console.warn
// 6) Explicit field/checkbox clear persists; quiz clear() removes the storage slot
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GenuiBlock } from '../src/client/GenuiBlock.tsx'
import { GenuiActionContext } from '../src/client/action-context.ts'
import {
  clearBlockState,
  isEmptyBlockState,
  isQuotaExceededError,
  loadBlockState,
  saveBlockState,
} from '../src/client/interaction-store.ts'
import { applyPanelOperation, clearSessionPanel, getPanelSpec } from '../src/client/panel-store.ts'
import { mountSidechatSurface } from '../src/client/sidechat-surface.tsx'

const INTERACTION_KEY = 'dsh.genui.interaction'
const PANEL_KEY = 'dsh.genui.panel'

function makeQuotaError(): DOMException {
  return new DOMException('The quota has been exceeded.', 'QuotaExceededError')
}

function readRawInteractionStore(): { order: string[]; blocks: Record<string, unknown> } | null {
  const raw = localStorage.getItem(INTERACTION_KEY)
  return raw === null ? null : JSON.parse(raw)
}

beforeEach(() => {
  localStorage.clear()
  vi.useFakeTimers()
})

afterEach(() => {
  cleanup()
  localStorage.clear()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('isEmptyBlockState & isQuotaExceededError', () => {
  it('classifies default empty states as empty and preserves explicit clears', () => {
    expect(isEmptyBlockState(null)).toBe(true)
    expect(isEmptyBlockState(undefined)).toBe(true)
    expect(isEmptyBlockState({})).toBe(true)
    expect(isEmptyBlockState({ answers: {}, locked: false })).toBe(true)
    expect(isEmptyBlockState({ answers: {}, multiAnswers: {}, fields: {}, locked: false })).toBe(true)

    expect(isEmptyBlockState({ locked: true })).toBe(false)
    expect(isEmptyBlockState({ answers: { q1: 'A' }, locked: false })).toBe(false)
    // Explicit clear semantics must remain non-empty so defaults do not resurrect on reload.
    expect(isEmptyBlockState({ answers: {}, fields: { note: '' }, locked: false })).toBe(false)
    expect(isEmptyBlockState({ answers: {}, multiAnswers: { g1: [] }, locked: false })).toBe(false)
  })

  it('detects standard and legacy browser quota errors', () => {
    expect(isQuotaExceededError(makeQuotaError())).toBe(true)
    expect(isQuotaExceededError({ name: 'NS_ERROR_DOM_QUOTA_REACHED' })).toBe(true)
    expect(isQuotaExceededError({ code: 22 })).toBe(true)
    expect(isQuotaExceededError({ code: 1014 })).toBe(true)
    expect(isQuotaExceededError(new DOMException('blocked', 'SecurityError'))).toBe(false)
    expect(isQuotaExceededError(null)).toBe(false)
  })

  it('saveBlockState removes existing key on empty state and is a no-op for absent keys', () => {
    const setSpy = vi.spyOn(Storage.prototype, 'setItem')
    saveBlockState('never-saved', { answers: {}, locked: false })
    expect(setSpy).not.toHaveBeenCalled()
    expect(readRawInteractionStore()).toBeNull()

    saveBlockState('real-key', { answers: { q1: 'A' }, locked: false })
    expect(loadBlockState('real-key')).toEqual({ answers: { q1: 'A' }, locked: false })

    saveBlockState('real-key', { answers: {}, locked: false })
    expect(loadBlockState('real-key')).toBeNull()
    expect(readRawInteractionStore()?.order).toEqual([])
  })
})

describe('Scenario A: non-empty dirty state persistence only', () => {
  it('mounting and unmounting 200 display-only GenuiBlocks does not write or evict real user drafts', () => {
    const realKey = 'f:session-1:real-quiz:abc'
    const realDraft = { answers: { q1: '北京' }, locked: false, fields: { note: '重要草稿' } }
    saveBlockState(realKey, realDraft)

    const displaySpec = {
      title: '纯展示卡片',
      items: [{ type: 'text', content: '只读内容，无用户交互' }],
    }

    for (let i = 0; i < 200; i++) {
      const view = render(<GenuiBlock spec={displaySpec as never} stateKey={`f:session-1:display:${i}`} />)
      act(() => { vi.advanceTimersByTime(300) })
      view.unmount()
    }

    expect(loadBlockState(realKey)).toEqual(realDraft)
    const raw = readRawInteractionStore()
    expect(raw?.order).toEqual([realKey])
    expect(Object.keys(raw?.blocks ?? {})).toEqual([realKey])
  })

  it('sidechat-surface does not persist untouched display cards on capture or dispose', () => {
    const realKey = 'f:session-1:real-note:xyz'
    saveBlockState(realKey, { fields: { memo: '保留笔记' } })

    const root = document.createElement('div')
    root.setAttribute('data-genui-surface', 'sidechat')
    const specJson = JSON.stringify({ items: [{ type: 'text', content: '侧聊纯展示' }] })
    root.innerHTML = `<pre><code>${specJson}</code></pre>`
    document.body.append(root)

    const dispose = mountSidechatSurface({
      root,
      source: 'sidechat',
      threadId: 'thread-1',
      eventSeq: 1,
      contentBlockIndex: 0,
      text: `\`\`\`dsh-ui\n${specJson}\n\`\`\``,
      sendPrompt: async () => {},
    })

    act(() => { vi.advanceTimersByTime(300) })
    dispose()
    root.remove()

    expect(loadBlockState(realKey)).toEqual({ fields: { memo: '保留笔记' } })
    expect(readRawInteractionStore()?.order).toEqual([realKey])
  })
})

describe('Scenario B1 & B2: LRU eviction retry on QuotaExceededError', () => {
  it('evicts oldest interaction drafts in LRU order and retries until the new draft persists', () => {
    const originalSetItem = Storage.prototype.setItem
    let maxBytes = Number.POSITIVE_INFINITY
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key: string, value: string) {
      if (key === INTERACTION_KEY && value.length > maxBytes) {
        throw makeQuotaError()
      }
      return originalSetItem.call(this, key, value)
    })

    // Seed 3 large old drafts (~2KB each).
    saveBlockState('old-1', { fields: { editor: 'A'.repeat(2000) } })
    saveBlockState('old-2', { fields: { editor: 'B'.repeat(2000) } })
    saveBlockState('old-3', { fields: { editor: 'C'.repeat(2000) } })

    // Restrict quota so at most ~2 entries fit, then write a new draft.
    maxBytes = 4600
    const newDraft = { fields: { editor: 'D'.repeat(2000) } }
    saveBlockState('new-draft', newDraft)

    expect(loadBlockState('new-draft')).toEqual(newDraft)
    // Oldest entries were evicted from the LRU tail; newer entry survived.
    expect(loadBlockState('old-1')).toBeNull()
    expect(loadBlockState('old-3')).not.toBeNull()
  })

  it('evicts oldest panel sessions in LRU order on QuotaExceededError and rehydrates the new panel', () => {
    const originalSetItem = Storage.prototype.setItem
    let maxBytes = Number.POSITIVE_INFINITY
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key: string, value: string) {
      if (key === PANEL_KEY && value.length > maxBytes) {
        throw makeQuotaError()
      }
      return originalSetItem.call(this, key, value)
    })

    const makeSpec = (label: string, fill: string) => ({
      title: label,
      items: [{ type: 'text' as const, content: fill.repeat(1800) }],
    })

    applyPanelOperation('sess-old-1', { sourceId: 's1', order: [1, 0, 0], mode: 'replace', spec: makeSpec('Old 1', '1') })
    applyPanelOperation('sess-old-2', { sourceId: 's2', order: [1, 0, 0], mode: 'replace', spec: makeSpec('Old 2', '2') })
    applyPanelOperation('sess-old-3', { sourceId: 's3', order: [1, 0, 0], mode: 'replace', spec: makeSpec('Old 3', '3') })

    // Cap panel storage so old sessions must be evicted for the new session to fit.
    maxBytes = 4600
    const newSpec = makeSpec('New Panel', 'N')
    applyPanelOperation('sess-new', { sourceId: 'sn', order: [1, 0, 0], mode: 'replace', spec: newSpec })

    // Clear in-memory panel cache and verify rehydration from localStorage succeeds.
    clearSessionPanel('sess-new')
    clearSessionPanel('sess-old-1')
    clearSessionPanel('sess-old-2')
    clearSessionPanel('sess-old-3')

    expect(getPanelSpec('sess-new')).toEqual(newSpec)
    expect(getPanelSpec('sess-old-1')).toBeNull()

    clearSessionPanel('sess-new')
  })

  it('degrades safely without throwing and rate-limits warnings when quota is unrecoverable', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw makeQuotaError()
    })

    expect(() => saveBlockState('huge-1', { fields: { a: 'x'.repeat(500) } })).not.toThrow()
    expect(() => saveBlockState('huge-2', { fields: { b: 'y'.repeat(500) } })).not.toThrow()
    expect(warnSpy.mock.calls.length).toBeLessThanOrEqual(1)

    expect(() => applyPanelOperation('sess-huge', {
      sourceId: 'sh',
      order: [1, 0, 0],
      mode: 'replace',
      spec: { title: 'Huge', items: [{ type: 'text', content: 'z' }] },
    })).not.toThrow()
    clearSessionPanel('sess-huge')
  })
})

describe('Explicit clear preservation and quiz reset cleanup', () => {
  it('persists explicit empty input and unchecked checkbox group so defaults do not resurrect', () => {
    const key = 'f:session-1:explicit-clear'
    const spec = {
      items: [
        { type: 'input', id: 'title', label: '标题', value: '默认标题' },
        { type: 'checkbox', label: '默认勾选', group: 'opts', checked: true },
      ],
    }

    const first = render(<GenuiBlock spec={spec as never} stateKey={key} />)
    const input = first.container.querySelector('input[type="text"]') as HTMLInputElement
    const checkbox = first.container.querySelector('input[type="checkbox"]') as HTMLInputElement
    expect(input.value).toBe('默认标题')
    expect(checkbox.checked).toBe(true)

    fireEvent.change(input, { target: { value: '' } })
    fireEvent.click(checkbox)
    act(() => { vi.advanceTimersByTime(300) })
    first.unmount()

    expect(loadBlockState(key)).toEqual({
      answers: {},
      multiAnswers: { opts: [] },
      locked: false,
      fields: { title: '' },
    })

    // Remounting must keep both controls cleared instead of resurrecting defaults.
    const second = render(<GenuiBlock spec={spec as never} stateKey={key} />)
    expect((second.container.querySelector('input[type="text"]') as HTMLInputElement).value).toBe('')
    expect((second.container.querySelector('input[type="checkbox"]') as HTMLInputElement).checked).toBe(false)
  })

  it('removes the storage entry when a graded quiz is reset via clear()', () => {
    const key = 'f:session-1:quiz-reset'
    const quizSpec = {
      items: [
        { type: 'radio', label: '1+1=?', group: 'q1', answer: 1, options: ['1', '2'] },
        { type: 'submit', label: '交卷', action: 'grade', groups: ['q1'] },
      ],
    }

    const view = render(
      <GenuiActionContext.Provider value={() => {}}>
        <GenuiBlock spec={quizSpec as never} stateKey={key} />
      </GenuiActionContext.Provider>,
    )
    fireEvent.click(view.container.querySelectorAll('[role="radiogroup"] input')[1]!)
    fireEvent.click(view.container.querySelector('[class*="submitRow"] button')!)
    act(() => { vi.advanceTimersByTime(300) })
    expect(loadBlockState(key)?.locked).toBe(true)

    // Click 重新作答 (clear()) -> resets back to empty and deletes the storage slot.
    fireEvent.click(view.container.querySelector('[data-genui-grade] button')!)
    act(() => { vi.advanceTimersByTime(300) })
    expect(loadBlockState(key)).toBeNull()
    expect(readRawInteractionStore()?.order).toEqual([])
    clearBlockState(key)
  })
})
