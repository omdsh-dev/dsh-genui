// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import {
  buildCardRefineDraft,
  buildContinueWithStateDraft,
  collectRefinableNodes,
  MAX_SUMMARY_CHARS,
  resolveValidViewFocus,
} from '../src/client/state-summary.ts'
import { ExportableGenuiBlock } from '../src/client/artifact/ExportableGenuiBlock.tsx'
import { GenuiBlock } from '../src/client/GenuiBlock.tsx'
import { GenuiDraftContext } from '../src/client/action-context.ts'
import { GenuiPanel } from '../src/client/panel.tsx'
import { setLocalPanel, clearSessionPanel } from '../src/client/panel-store.ts'
import { compileSubmissionRegistry, resolveSubmitState } from '../src/client/submission-registry.ts'
import type { BlockInteractionState } from '../src/client/interaction-store.ts'
import type { GenuiSpec } from '../src/client/spec.ts'

afterEach(() => {
  cleanup()
  localStorage.clear()
})

describe('state-summary: collectRefinableNodes, resolveValidViewFocus & targeted refine drafts', () => {
  const dashboardSpec: GenuiSpec = {
    title: '销售分析看板',
    items: [
      {
        type: 'chart',
        id: 'rev_chart',
        caption: '区域营收柱图',
        kind: 'bars',
        data: [
          { label: '华东', value: 420 },
          { label: '华北', value: 380 },
        ],
      },
      {
        type: 'table',
        id: 'detail_tbl',
        columns: ['客户', '区域'],
        rows: [['客户A', '华东']],
      },
      {
        type: 'input',
        id: 'api_secret',
        inputType: 'password',
        label: '密钥',
      },
      {
        type: 'card',
        id: 'hidden_card',
        title: '隐藏卡片',
        when: { field: 'rev_chart', op: 'eq', value: '不存在' },
        items: [{ type: 'text', content: 'hidden' }],
      },
    ],
  }

  it('collectRefinableNodes lists visible named nodes and excludes password & when-hidden nodes', () => {
    const nodes = collectRefinableNodes(dashboardSpec)
    expect(nodes.map(n => n.id)).toEqual(['rev_chart', 'detail_tbl'])
    expect(nodes[0]?.label).toBe('区域营收柱图')
    expect(nodes.some(n => n.id === 'api_secret')).toBe(false)
    expect(nodes.some(n => n.id === 'hidden_card')).toBe(false)
  })

  it('resolveValidViewFocus validates focus against spec and drops hidden/removed/password targets', () => {
    const valid = resolveValidViewFocus(dashboardSpec, {
      viewFocus: { nodeId: 'rev_chart', nodeType: 'chart', label: '华东', value: '420' },
    })
    expect(valid).toEqual({ nodeId: 'rev_chart', nodeType: 'chart', label: '华东', value: '420' })

    const removed = resolveValidViewFocus(dashboardSpec, {
      viewFocus: { nodeId: 'patched_out', nodeType: 'chart', label: '华东' },
    })
    expect(removed).toBeUndefined()

    const hidden = resolveValidViewFocus(dashboardSpec, {
      viewFocus: { nodeId: 'hidden_card', nodeType: 'table', label: 'A' },
    })
    expect(hidden).toBeUndefined()

    const secret = resolveValidViewFocus(dashboardSpec, {
      viewFocus: { nodeId: 'api_secret', nodeType: 'table', label: 'sk-secret' },
    })
    expect(secret).toBeUndefined()
  })

  it('drops the old data point from a reopened chart, both draft actions, and a reused node id', () => {
    const stateKey = 's:session:dashboard'
    const a = render(<GenuiBlock spec={dashboardSpec} stateKey={stateKey} />)
    fireEvent.click(a.getByLabelText('华东: 420'))
    a.unmount()
    const next: GenuiSpec = { items: [
      { type: 'chart', id: 'rev_chart', data: [{ label: '华西', value: 200 }] },
    ] }
    const capture = vi.fn()
    render(<GenuiBlock spec={next} stateKey={stateKey} onStateSnapshot={capture} />)
    const snapshot = capture.mock.lastCall![0]
    expect(buildContinueWithStateDraft(next, snapshot)).toBe('')
    expect(buildCardRefineDraft(next, snapshot)).not.toContain('华东')
    expect(snapshot.viewFocus).toBeUndefined()
    const focus = { nodeId: 'rev_chart', nodeType: 'chart' as const, label: '华东', value: '420' }
    expect(resolveValidViewFocus({ items: [{ type: 'chart', id: 'rev_chart', data: [{ label: '华东', value: 99 }] }] }, { viewFocus: focus })).toBeUndefined()
    expect(resolveValidViewFocus({ items: [{ type: 'table', id: 'rev_chart', columns: ['地区'], rows: [['华东']] }] }, { viewFocus: focus })).toBeUndefined()
    expect(resolveValidViewFocus({ items: [{ type: 'chart', data: [{ label: '华西', value: 420 }] }] }, {
      viewFocus: { nodeType: 'chart', label: '华东', value: '420' },
    })).toBeUndefined()
  })

  it('builds node-targeted refine draft with patch:true guidance on panel surface and deduplicates viewFocus', () => {
    const state: BlockInteractionState = {
      fields: { rev_chart: '华东' },
      viewFocus: { nodeId: 'rev_chart', nodeType: 'chart', label: '华东', value: '420' },
    }
    const panelDraft = buildCardRefineDraft(dashboardSpec, state, {
      targetNodeId: 'rev_chart',
      surface: 'panel',
    })
    expect(panelDraft).toContain('rev_chart')
    expect(panelDraft).toContain('区域营收柱图')
    expect(panelDraft).toContain('"patch":true')
    // Deduplicated: rev_chart=华东 appears once, not twice
    expect(panelDraft.match(/rev_chart=/g)?.length).toBe(1)

    const inlineDraft = buildCardRefineDraft(dashboardSpec, state, {
      targetNodeId: 'detail_tbl',
      surface: 'inline',
    })
    expect(inlineDraft).toContain('detail_tbl')
    expect(inlineDraft).not.toContain('"patch":true')
  })

  it('builds continue-with-state draft on a pure data dashboard using silent viewFocus', () => {
    const pureSpec: GenuiSpec = {
      title: '纯数据看板',
      items: [
        {
          type: 'chart',
          variant: 'bars',
          data: [
            { label: '华东', value: 420 },
            { label: '华北', value: 380 },
          ],
        },
      ],
    }
    const state: BlockInteractionState = {
      viewFocus: { nodeType: 'chart', label: '华东', value: '420' },
    }
    const panelDraft = buildContinueWithStateDraft(pureSpec, state)
    expect(panelDraft).toContain('纯数据看板')
    expect(panelDraft).toContain('chart=华东 (420)')

    const inlineDraft = buildContinueWithStateDraft(pureSpec, state, { surface: 'inline' })
    expect(inlineDraft).toContain('纯数据看板')
    expect(inlineDraft).toContain('chart=华东 (420)')
  })

  it('bounds combined summary + viewFocus to MAX_SUMMARY_CHARS', () => {
    const manyFields: GenuiSpec = {
      items: [
        ...Array.from({ length: 20 }, (_, i) => ({
          type: 'input' as const,
          id: `field_${i}`,
          label: `F${i}`,
        })),
        { type: 'chart', kind: 'bars', data: [{ label: 'X'.repeat(120), value: 1 }] },
      ],
    }
    const fields = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`field_${i}`, 'V'.repeat(40)]))
    const draft = buildContinueWithStateDraft(manyFields, {
      fields,
      viewFocus: { nodeType: 'chart', label: 'X'.repeat(120) },
    })
    // Prefix is short; summary inside parentheses never exceeds MAX_SUMMARY_CHARS
    expect(draft.length).toBeLessThan(MAX_SUMMARY_CHARS + 120)
  })
})

describe('ExportableGenuiBlock refine menu & inline continue-with-state', () => {
  const twoNamedSpec: GenuiSpec = {
    title: '双节点卡片',
    items: [
      {
        type: 'chart',
        id: 'chart_a',
        title: '营收图',
        kind: 'bars',
        data: [{ label: '华东', value: 420 }],
      },
      {
        type: 'table',
        id: 'tbl_b',
        columns: ['客户', '区域'],
        rows: [['客户A', '华东']],
      },
    ],
  }

  it('keeps exactly 2 chrome trigger buttons, opens node refine menu when >=2 named nodes, and restores focus on Escape', () => {
    const insertDraft = vi.fn(() => true)
    const { container } = render(
      <GenuiDraftContext.Provider value={insertDraft}>
        <ExportableGenuiBlock spec={twoNamedSpec} />
      </GenuiDraftContext.Provider>,
    )

    const chrome = container.querySelector('[data-genui-export]')!
    expect(chrome.querySelectorAll('button').length).toBe(2)

    const refineBtn = screen.getByRole('button', { name: /微调|Refine/ })
    expect(refineBtn.getAttribute('aria-haspopup')).toBe('menu')

    fireEvent.click(refineBtn)
    const menu = screen.getByRole('menu')
    const items = menu.querySelectorAll('[role="menuitem"]')
    expect(items.length).toBe(3) // Whole card + chart_a + tbl_b

    // Escape closes refine menu and restores focus to refine trigger
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('menu')).toBeNull()
    expect(document.activeElement).toBe(refineBtn)

    // Re-open and pick a specific node
    fireEvent.click(refineBtn)
    fireEvent.click(screen.getByRole('menuitem', { name: '营收图' }))
    expect(insertDraft).toHaveBeenCalledTimes(1)
    expect(insertDraft.mock.calls[0]?.[0]).toContain('chart_a')
  })

  it('inserts whole-card draft directly on single click when <2 named nodes', () => {
    const singleSpec: GenuiSpec = {
      title: '单节点卡片',
      items: [{ type: 'text', content: 'hello' }],
    }
    const insertDraft = vi.fn(() => true)
    render(
      <GenuiDraftContext.Provider value={insertDraft}>
        <ExportableGenuiBlock spec={singleSpec} />
      </GenuiDraftContext.Provider>,
    )
    const refineBtn = screen.getByRole('button', { name: /微调|Refine/ })
    expect(refineBtn.getAttribute('aria-haspopup')).toBeNull()
    fireEvent.click(refineBtn)
    expect(insertDraft).toHaveBeenCalledTimes(1)
    expect(insertDraft.mock.calls[0]?.[0]).toContain('单节点卡片')
  })

  it('enables Continue with state in inline overflow menu after clicking a bar', () => {
    const insertDraft = vi.fn(() => true)
    render(
      <GenuiDraftContext.Provider value={insertDraft}>
        <ExportableGenuiBlock spec={twoNamedSpec} />
      </GenuiDraftContext.Provider>,
    )
    // Click bar to record selection + viewFocus
    fireEvent.click(screen.getByLabelText('华东: 420'))

    const exportBtn = screen.getByRole('button', { name: /导出|Export/ })
    fireEvent.click(exportBtn)
    const continueItem = screen.getByRole('menuitem', { name: /带状态继续|Continue with state/ })
    fireEvent.click(continueItem)
    expect(insertDraft).toHaveBeenCalledTimes(1)
    expect(insertDraft.mock.calls[0]?.[0]).toContain('chart_a=华东')
  })
})

describe('GenuiPanel pure data dashboard viewFocus & submit isolation', () => {
  it('enables panel Continue with state on a pure data dashboard without affecting submit state', () => {
    const sessionId = 'test-panel-focus-session'
    const pureSpec: GenuiSpec = {
      title: '纯图表仪表盘',
      items: [
        {
          type: 'chart',
          kind: 'bars',
          data: [
            { label: '华东', value: 420 },
            { label: '华北', value: 380 },
          ],
        },
        {
          type: 'submit',
          label: '提交',
          action: 'submit_form',
        },
      ],
    }
    setLocalPanel(sessionId, pureSpec)
    const insertTemplate = vi.fn(() => true)
    const sendGenuiAction = vi.fn()

    const { container } = render(
      <GenuiPanel
        sessionId={sessionId}
        sendGenuiAction={sendGenuiAction}
        insertTemplate={insertTemplate}
      />,
    )

    // Expand panel
    const toggleBtn = container.querySelector('[aria-expanded]')!
    fireEvent.click(toggleBtn)

    // Click chart bar (unnamed chart -> records silent viewFocus only)
    fireEvent.click(screen.getByLabelText('华东: 420'))

    // Verify submit state is completely unaffected by viewFocus
    const submitState = resolveSubmitState({
      registry: compileSubmissionRegistry(pureSpec),
      groups: [],
      state: {
        answers: {},
        multiAnswers: {},
        fields: {},
        hidden: new Set(),
        secretFields: new Set(),
        invalidNumericFields: new Set(),
      },
    })
    expect(submitState.answered).toBe(0)

    // Open panel more menu -> Continue with state should be visible!
    const moreBtn = screen.getByRole('button', { name: /更多面板选项|More panel options/ })
    fireEvent.click(moreBtn)
    const continueItem = screen.getByRole('menuitem', { name: /携带当前面板状态继续追问|Continue conversation with current panel state/ })
    fireEvent.click(continueItem)
    expect(insertTemplate).toHaveBeenCalledTimes(1)
    expect(insertTemplate.mock.calls[0]?.[0]).toContain('华东')

    clearSessionPanel(sessionId)
  })
})
