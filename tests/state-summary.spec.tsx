import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import {
  buildCardRefineDraft,
  buildContinueWithStateDraft,
  extractSanitizedStateSummary,
  MAX_SUMMARY_CHARS,
  MAX_SUMMARY_ENTRIES,
} from '../src/client/state-summary.ts'
import { ExportableGenuiBlock } from '../src/client/artifact/ExportableGenuiBlock.tsx'
import { GenuiDraftContext } from '../src/client/action-context.ts'
import { GenuiPanel } from '../src/client/panel.tsx'
import { clearSessionPanel, requestPanelExpand, setLocalPanel } from '../src/client/panel-store.ts'
import { setLocale } from '../src/client/i18n/index.ts'
import { EN } from '../src/client/i18n/en.ts'
import { ZH } from '../src/client/i18n/zh.ts'
import type { GenuiSpec } from '../src/client/spec.ts'

const S1 = 'session-state-1' as SessionId

beforeEach(() => {
  localStorage.clear()
  setLocale('zh')
})

afterEach(() => {
  cleanup()
  clearSessionPanel(S1)
  localStorage.clear()
  setLocale('zh')
  vi.restoreAllMocks()
})

describe('state-summary & continue-with-state / card-refine', () => {
  it('includes a visible field controlled by a formula, without reviving removed or hidden values', () => {
    const spec: GenuiSpec = {
      computed: [{ id: 'total', expr: 'qty * 50' }],
      items: [
        { type: 'slider', id: 'qty', label: '件数', min: 1, max: 10, value: 1 },
        { type: 'input', id: 'approval', label: '审批人', when: { field: 'total', op: 'gt', value: 100 } },
      ],
    }
    const state = { fields: { qty: '3', approval: '小王', removed: '旧信息' }, answers: { obsolete: '旧选项' } }
    const draft = buildContinueWithStateDraft(spec, state)
    expect(draft).toContain('approval=小王')
    expect(draft).not.toMatch(/旧信息|旧选项/)
    expect(buildCardRefineDraft(spec, { fields: { ...state.fields, qty: '1' } })).not.toContain('小王')
  })

  it('excludes inputType: password fields and when-hidden fields from sanitized summary', () => {
    const spec: GenuiSpec = {
      items: [
        { type: 'input', id: 'city', label: '城市', value: '上海' },
        { type: 'input', id: 'secret', label: 'API 密钥', inputType: 'password', value: 'sk-top-secret-123' },
        { type: 'choices', group: 'mode', title: '模式', items: [{ label: 'standard' }, { label: 'advanced' }] },
        {
          type: 'input',
          id: 'advanced_opt',
          label: '高级参数',
          value: 'hidden-secret-opt',
          when: { field: 'mode', op: 'eq', value: 'advanced' },
        },
        { type: 'slider', id: 'budget', label: '预算', min: 0, max: 100, value: 40 },
      ],
    }

    const summary = extractSanitizedStateSummary(spec, {
      fields: {
        city: '北京',
        secret: 'sk-user-typed-password',
        advanced_opt: 'should-not-leak',
        budget: '75',
      },
      answers: {
        mode: 'standard',
      },
    })

    expect(summary.text).toContain('city=北京')
    expect(summary.text).toContain('mode=standard')
    expect(summary.text).toContain('budget=75')
    expect(summary.text).not.toContain('secret')
    expect(summary.text).not.toContain('sk-user-typed-password')
    expect(summary.text).not.toContain('sk-top-secret-123')
    expect(summary.text).not.toContain('advanced_opt')
    expect(summary.text).not.toContain('should-not-leak')

    // Once the `when` condition is met, the previously hidden field is included.
    const revealed = extractSanitizedStateSummary(spec, {
      fields: {
        city: '北京',
        secret: 'sk-user-typed-password',
        advanced_opt: 'gpu-fast',
        budget: '75',
      },
      answers: {
        mode: 'advanced',
      },
    })
    expect(revealed.text).toContain('advanced_opt=gpu-fast')
    expect(revealed.text).not.toContain('sk-user-typed-password')
  })

  it('caps summary deterministically at 16 entries and 600 chars', () => {
    const items = Array.from({ length: 24 }, (_, idx) => ({
      type: 'input' as const,
      id: `f${idx}`,
      label: `字段${idx}`,
      value: `值_${idx}_${'x'.repeat(30)}`,
    }))
    const summary = extractSanitizedStateSummary({ items }, {
      fields: Object.fromEntries(items.map((item, idx) => [item.id, `用户输入_${idx}_${'a'.repeat(40)}`])),
    })
    expect(summary.count).toBeLessThanOrEqual(MAX_SUMMARY_ENTRIES)
    expect(summary.text.length).toBeLessThanOrEqual(MAX_SUMMARY_CHARS)
    expect(summary.truncated).toBe(true)
  })

  it('formats continue-with-state and card-refine drafts in zh and en', () => {
    const spec: GenuiSpec = {
      title: '预算测算表',
      items: [
        { type: 'slider', id: 'rate', label: '利率', min: 1, max: 10, value: 4 },
      ],
    }
    setLocale('zh')
    expect(buildContinueWithStateDraft(spec, { fields: { rate: '6' } })).toContain('预算测算表')
    expect(buildContinueWithStateDraft(spec, { fields: { rate: '6' } })).toContain('rate=6')
    expect(buildCardRefineDraft(spec, { fields: { rate: '6' } })).toContain('针对卡片')

    setLocale('en')
    expect(buildContinueWithStateDraft(spec, { fields: { rate: '6' } })).toContain('rate=6')
    expect(buildCardRefineDraft(spec, { fields: { rate: '6' } })).toContain('Refine the card')
  })

  it('injects card refine draft via GenuiDraftContext and falls back to clipboard when absent', async () => {
    const spec: GenuiSpec = {
      items: [
        { type: 'input', id: 'name', label: '名称', value: '项目A' },
        { type: 'input', id: 'pwd', label: '口令', inputType: 'password', value: 'secret-pwd' },
      ],
    }

    const onDraft = vi.fn().mockReturnValue(true)
    const { rerender } = render(
      <GenuiDraftContext.Provider value={onDraft}>
        <ExportableGenuiBlock spec={spec} />
      </GenuiDraftContext.Provider>,
    )

    fireEvent.click(screen.getByRole('button', { name: '针对此卡微调' }))
    expect(onDraft).toHaveBeenCalledTimes(1)
    const injected = onDraft.mock.calls[0]![0] as string
    expect(injected).toContain('name=项目A')
    expect(injected).not.toContain('secret-pwd')
    expect(injected).not.toContain('pwd')

    // Fallback to clipboard when no GenuiDraftContext is provided
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    })

    rerender(<ExportableGenuiBlock spec={spec} />)
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '针对此卡微调' }))
    })
    expect(writeText).toHaveBeenCalledTimes(1)
    expect(writeText.mock.calls[0]![0]).toContain('name=项目A')
  })

  it('shows panel "带状态继续" only when state exists, injects sanitized draft, and falls back to clipboard', async () => {
    const spec: GenuiSpec = {
      title: '复盘面板',
      items: [
        { type: 'input', id: 'topic', label: '主题', value: '' },
        { type: 'input', id: 'token', label: '令牌', inputType: 'password', value: 'tok-hidden' },
      ],
    }
    setLocalPanel(S1, spec)
    requestPanelExpand(S1)

    const insertTemplate = vi.fn().mockReturnValue(true)
    render(
      <GenuiPanel
        sessionId={S1}
        sendGenuiAction={vi.fn()}
        insertTemplate={insertTemplate}
      />,
    )

    // Initially empty (topic is blank, token is password), so button should not appear
    const more = screen.getByRole('button', { name: '更多面板选项' })
    fireEvent.click(more)
    expect(screen.queryByText('带状态继续')).toBeNull()
    fireEvent.click(more)

    // Type into topic input -> button appears
    const input = screen.getByLabelText('主题')
    fireEvent.change(input, { target: { value: '季度复盘' } })

    fireEvent.click(more)
    const continueBtn = screen.getByText('带状态继续')
    fireEvent.click(continueBtn)

    expect(insertTemplate).toHaveBeenCalledTimes(1)
    const draft = insertTemplate.mock.calls[0]![0] as string
    expect(draft).toContain('复盘面板')
    expect(draft).toContain('topic=季度复盘')
    expect(draft).not.toContain('tok-hidden')
    expect(draft).not.toContain('token')

    // When insertTemplate returns false, falls back to clipboard
    insertTemplate.mockReturnValue(false)
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    })
    fireEvent.click(more)
    await act(async () => {
      fireEvent.click(screen.getByText('带状态继续'))
    })
    expect(writeText).toHaveBeenCalledTimes(1)
    expect(writeText.mock.calls[0]![0]).toContain('topic=季度复盘')
  })

  it('keeps EN and ZH i18n keys in parity', () => {
    expect(Object.keys(EN).sort()).toEqual(Object.keys(ZH).sort())
  })
})
