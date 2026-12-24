// Regression & consistency tests for:
// 1. Dual-channel (DOM fence + render_ui) unified seq scale & hydration baseline/local separation.
// 2. partialRepairGenuiSpec node pruning in GenuiToolView & panel-store (replace/append/patch).
// 3. O(N) incremental tail-fold fast path equivalence, structural samePanelSpec, and performance.
import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ToolCallBlock } from '@deepseek-ai/dsh-client-ui-chat/client'
import type { ToolCallViewProps } from '@deepseek-ai/dsh-client-ui-tool/client'
import { installDomFenceRenderer } from '../src/client/dom-fence.tsx'
import {
  applyPanelOperation,
  clearSessionPanel,
  getPanelOperationError,
  getPanelSpec,
  setLocalPanel,
  setPanelLimits,
} from '../src/client/panel-store.ts'
import { GenuiToolView } from '../src/client/toolview.tsx'
import { resolveFence } from '../src/shared/fence-resolve.ts'
import type { GenuiSpec } from '../src/client/spec.ts'

const SESSION = 'panel-hardening'

afterEach(() => {
  cleanup()
  document.body.innerHTML = ''
  clearSessionPanel(SESSION)
  clearSessionPanel('seq-fast')
  clearSessionPanel('seq-full')
  localStorage.clear()
  setPanelLimits({ maxNodes: 200, maxAppends: 200 })
})

const tick = (ms = 25) => new Promise(resolve => setTimeout(resolve, ms))

async function waitFor(predicate: () => boolean, timeoutMs = 1500): Promise<boolean> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (predicate()) return true
    await tick(10)
  }
  return predicate()
}

function makeToolBlock(seq: number, callId: string, meta: unknown): ToolCallBlock {
  return {
    kind: 'tool-result',
    seq,
    time: 0,
    callId,
    call: { name: 'render_ui', argsRaw: '{}' },
    callTime: 1,
    content: [],
    isError: false,
    meta,
  } as ToolCallBlock
}

function makeToolProps(block: ToolCallBlock, sessionId = SESSION): ToolCallViewProps {
  return {
    callId: block.callId,
    toolName: 'render_ui',
    block,
    openFile: () => {},
    sessionId,
  } as unknown as ToolCallViewProps
}

describe('dual-channel sequence unification and hydration separation', () => {
  function makeHostCtx(sessionId: string, chatNodes: Map<string, unknown>) {
    const chatSnapshot = { nodes: chatNodes }
    return {
      get: (name: string) => {
        if (name === 'uiConversation') {
          return {
            binding: () => ({
              target: () => ({
                getSnapshot: () => chatSnapshot,
                subscribe: () => () => {},
              }),
            }),
          }
        }
        return undefined
      },
      sessions: {
        list: { getSnapshot: () => ({ ids: [sessionId], byId: { [sessionId]: {} } }) },
        retainInfo: () => ({ getSnapshot: () => ({ retainedBy: { mainView: 1 } }) }),
      },
    } as never
  }

  function makeFenceRow(anchorKey: string, nodeKey: string, panelJson: string): HTMLDivElement {
    const row = document.createElement('div')
    row.setAttribute('data-chat-anchor-key', anchorKey)
    row.setAttribute('data-chat-node-key', nodeKey)
    row.setAttribute('data-chat-flow-kind', 'assistant-step')
    const block = document.createElement('div')
    block.className = 'md-code-block'
    const label = document.createElement('div')
    label.className = 'md-code-block-lang'
    label.textContent = 'dsh-ui'
    const pre = document.createElement('pre')
    const code = document.createElement('code')
    code.textContent = panelJson
    pre.appendChild(code)
    block.appendChild(label)
    block.appendChild(pre)
    row.appendChild(block)
    return row
  }

  it('A1/A2/A3: render_ui updates succeed after DOM panel in same session, after hydration, and after /panel clear', async () => {
    const domPanelJson = JSON.stringify({
      panel: true,
      title: 'DOM Turn 3',
      items: [{ type: 'text', content: 'from dom' }],
    })
    const nodes = new Map<string, unknown>([
      ['node-3-0', {
        kind: 'assistant-step',
        anchorSeq: 5,
        data: {
          turn: 3,
          step: 0,
          finalNode: { seq: 5 },
          blocks: [{ kind: 'text', text: `\`\`\`dsh-ui\n${domPanelJson}\n\`\`\`` }],
        },
      }],
    ])
    const row = makeFenceRow('14:assistant-step3:0', 'node-3-0', domPanelJson)
    document.body.appendChild(row)
    const dispose = installDomFenceRenderer(makeHostCtx(SESSION, nodes), vi.fn())
    try {
      expect(await waitFor(() => getPanelSpec(SESSION)?.title === 'DOM Turn 3')).toBe(true)

      // A1: Same session render_ui at seq 6 replaces DOM panel at seq 5 (no 3000 vs 6 conflict)
      render(<GenuiToolView {...makeToolProps(makeToolBlock(6, 'call-a1', {
        title: 'Tool A1',
        items: [{ type: 'text', content: 'tool a1' }],
      }))} />)
      expect(getPanelSpec(SESSION)?.title).toBe('Tool A1')

      // A2: After hydration (clearSessionPanel), old replay is blocked while new render_ui at seq 7 succeeds
      clearSessionPanel(SESSION)
      expect(getPanelSpec(SESSION)?.title).toBe('Tool A1')
      expect(applyPanelOperation(SESSION, {
        sourceId: 'old-tool',
        order: [4, -1, 0],
        mode: 'replace',
        spec: { title: 'Stale', items: [{ type: 'text', content: 'stale' }] },
      })).toBe('blocked')
      render(<GenuiToolView {...makeToolProps(makeToolBlock(7, 'call-a2', {
        title: 'Tool A2',
        items: [{ type: 'text', content: 'tool a2' }],
      }))} />)
      expect(getPanelSpec(SESSION)?.title).toBe('Tool A2')

      // A3: After explicit /panel clear, new render_ui at seq 8 succeeds
      setLocalPanel(SESSION, null)
      expect(getPanelSpec(SESSION)).toBeNull()
      render(<GenuiToolView {...makeToolProps(makeToolBlock(8, 'call-a3', {
        title: 'Tool A3',
        items: [{ type: 'text', content: 'tool a3' }],
      }))} />)
      expect(getPanelSpec(SESSION)?.title).toBe('Tool A3')
    } finally {
      dispose()
    }
  })

  it('B: separates hydratedBase from persisted local so corrupted new snapshot never resurrects old Panel A', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const panelA: GenuiSpec = { title: 'Panel A', items: [{ type: 'text', content: 'A' }] }
      const panelB: GenuiSpec = { title: 'Panel B', items: [{ type: 'text', content: 'B' }] }

      expect(applyPanelOperation(SESSION, { sourceId: 'op:1', order: [1, 0, 0], mode: 'replace', spec: panelA })).toBe('accepted')
      clearSessionPanel(SESSION) // reload #1
      expect(getPanelSpec(SESSION)?.title).toBe('Panel A')

      // Cross-refresh append uses hydratedBase without polluting persisted `local`
      expect(applyPanelOperation(SESSION, {
        sourceId: 'op:2',
        order: [2, 0, 0],
        mode: 'append',
        spec: { items: [{ type: 'text', content: 'A2' }] },
      })).toBe('accepted')
      expect(getPanelSpec(SESSION)?.items).toHaveLength(2)
      let stored = JSON.parse(localStorage.getItem('dsh.genui.panel') ?? '{}') as {
        sessions: Record<string, { local: unknown; snapshot: unknown }>
      }
      expect(stored.sessions[SESSION]?.local).toBeNull()

      // Replace with Panel B -> persisted `local` remains null
      expect(applyPanelOperation(SESSION, { sourceId: 'op:3', order: [3, 0, 0], mode: 'replace', spec: panelB })).toBe('accepted')
      stored = JSON.parse(localStorage.getItem('dsh.genui.panel') ?? '{}') as {
        sessions: Record<string, { local: unknown; snapshot: unknown }>
      }
      expect(stored.sessions[SESSION]?.local).toBeNull()

      // Corrupt Panel B in localStorage and re-hydrate -> must return null, NOT resurrect Panel A
      stored.sessions[SESSION]!.snapshot = { items: [{ type: 'unknown-corrupted' }] }
      localStorage.setItem('dsh.genui.panel', JSON.stringify(stored))
      clearSessionPanel(SESSION)
      expect(getPanelSpec(SESSION)).toBeNull()
    } finally {
      warn.mockRestore()
    }
  })

  it('ignores legacy polluted local snapshot on corrupted snapshot but preserves explicit /panel override', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      // Legacy polluted record: localBarrier === -1, maxSeenSeq >= 0, local holds stale Panel A
      localStorage.setItem('dsh.genui.panel', JSON.stringify({
        order: [SESSION],
        sessions: {
          [SESSION]: {
            snapshot: { items: [{ type: 'unknown-corrupted' }] },
            local: { title: 'Legacy Polluted A', items: [{ type: 'text', content: 'stale' }] },
            localBarrier: -1,
            maxSeenSeq: 5,
          },
        },
      }))
      expect(getPanelSpec(SESSION)).toBeNull()

      // Explicit /panel override keeps localBarrier and falls back when a later snapshot corrupts
      clearSessionPanel(SESSION)
      localStorage.clear()
      const explicitDefault: GenuiSpec = { title: 'User Default', items: [{ type: 'text', content: 'default' }] }
      applyPanelOperation(SESSION, { sourceId: 'm:1', order: [1, 0, 0], mode: 'replace', spec: { items: [{ type: 'text', content: 'm1' }] } })
      setLocalPanel(SESSION, explicitDefault)
      applyPanelOperation(SESSION, { sourceId: 'm:2', order: [2, 0, 0], mode: 'replace', spec: { title: 'Model B', items: [{ type: 'text', content: 'm2' }] } })
      const stored = JSON.parse(localStorage.getItem('dsh.genui.panel') ?? '{}') as {
        sessions: Record<string, { local: unknown; snapshot: unknown; localBarrier: number }>
      }
      expect(stored.sessions[SESSION]?.localBarrier).toBe(1)
      stored.sessions[SESSION]!.snapshot = { items: [{ type: 'unknown-corrupted' }] }
      localStorage.setItem('dsh.genui.panel', JSON.stringify(stored))
      clearSessionPanel(SESSION)
      expect(getPanelSpec(SESSION)?.title).toBe('User Default')
    } finally {
      warn.mockRestore()
    }
  })
})

describe('partialRepairGenuiSpec across GenuiToolView, panel-store, and inline fence', () => {
  const mixedSpec = {
    title: 'Mixed',
    items: [
      { type: 'text', content: 'Healthy summary' },
      { type: 'chart', kind: 'bars', data: [] }, // invalid empty chart
    ],
  }

  it('prunes bad node in GenuiToolView and publishes healthy subset to panel-store', () => {
    const view = render(<GenuiToolView {...makeToolProps(makeToolBlock(1, 'call-mixed', mixedSpec))} />)
    expect(view.container.querySelector('[data-genui]')).not.toBeNull()
    expect(view.getByText('Healthy summary')).toBeTruthy()
    const published = getPanelSpec(SESSION)
    expect(published?.items).toEqual([{ type: 'text', content: 'Healthy summary' }])

    // Matches inline fence resolution
    const fenceResolved = resolveFence(JSON.stringify(mixedSpec), { settled: true }).spec
    expect(published?.items).toEqual(fenceResolved?.items)
  })

  it('prunes bad node in panel-store replace, append (with deferred references), and patch', () => {
    expect(applyPanelOperation(SESSION, {
      sourceId: 'r:1',
      order: [1, 0, 0],
      mode: 'replace',
      spec: {
        computed: [{ id: 'base', expr: 'amount * 2' }],
        items: [
          { type: 'input', id: 'amount', inputType: 'number', value: '5' },
          { type: 'chart', kind: 'bars', data: [] } as never,
        ],
      },
    })).toBe('accepted')
    expect(getPanelOperationError(SESSION, 'r:1')).toBeNull()
    expect(getPanelSpec(SESSION)?.items).toHaveLength(1)

    // Append with external reference {{base}} + one bad chart node
    expect(applyPanelOperation(SESSION, {
      sourceId: 'a:2',
      order: [2, 0, 0],
      mode: 'append',
      spec: {
        items: [
          { type: 'text', id: 'calc-text', content: 'Double {{base}}' },
          { type: 'chart', kind: 'bars', data: [] } as never,
        ],
      },
    })).toBe('accepted')
    expect(getPanelOperationError(SESSION, 'a:2')).toBeNull()
    expect(getPanelSpec(SESSION)?.items).toHaveLength(2)

    // Patch with one healthy replacement + one bad chart node
    expect(applyPanelOperation(SESSION, {
      sourceId: 'p:3',
      order: [3, 0, 0],
      mode: 'patch',
      spec: {
        panel: true,
        patch: true,
        items: [
          { type: 'text', id: 'calc-text', content: 'Updated {{base}}' },
          { type: 'chart', kind: 'bars', data: [] } as never,
        ],
      },
    })).toBe('accepted')
    expect(getPanelSpec(SESSION)?.items[1]).toEqual({ type: 'text', id: 'calc-text', content: 'Updated {{base}}' })

    // All-bad spec is still rejected as invalid
    expect(applyPanelOperation(SESSION, {
      sourceId: 'bad:4',
      order: [4, 0, 0],
      mode: 'append',
      spec: { items: [{ type: 'chart', kind: 'bars', data: [] } as never] },
    })).toBe('invalid')
  })
})

describe('incremental tail-fold fast path, structural samePanelSpec, and performance', () => {
  it('matches full fold output across sequential vs out-of-order, ties, pending invalid, and setPanelLimits', () => {
    const ops = [
      { sourceId: 'r:1', order: [1, 0, 0] as const, mode: 'replace' as const, spec: { title: 'T', items: [{ type: 'text' as const, content: '0' }] } },
      { sourceId: 'a:2', order: [2, 0, 0] as const, mode: 'append' as const, spec: { items: [{ type: 'text' as const, content: '1' }] } },
      { sourceId: 'a:3', order: [3, 0, 0] as const, mode: 'append' as const, spec: { items: [{ type: 'text' as const, content: '2' }] } },
      { sourceId: 'a:4', order: [4, 0, 0] as const, mode: 'append' as const, spec: { items: [{ type: 'text' as const, content: '3' }] } },
    ]
    // Sequential (fast path)
    for (const op of ops) expect(applyPanelOperation('seq-fast', op)).toBe('accepted')
    // Out-of-order (full fold fallback)
    for (const op of [ops[2]!, ops[0]!, ops[3]!, ops[1]!]) {
      expect(applyPanelOperation('seq-full', op)).toBe('accepted')
    }
    expect(getPanelSpec('seq-fast')).toEqual(getPanelSpec('seq-full'))

    // Same-order tie falls back to full fold: later publish wins
    const first = { items: [{ type: 'text' as const, content: 'first' }] }
    const second = { items: [{ type: 'text' as const, content: 'second' }] }
    applyPanelOperation(SESSION, { sourceId: 'tie:1', order: [10, 0, 0], mode: 'replace', spec: first })
    applyPanelOperation(SESSION, { sourceId: 'tie:2', order: [10, 0, 0], mode: 'replace', spec: second })
    expect(getPanelSpec(SESSION)).toBe(second)

    // setPanelLimits invalidates fast path immediately
    setPanelLimits({ maxNodes: 2 })
    expect(applyPanelOperation(SESSION, {
      sourceId: 'lim:11',
      order: [11, 0, 0],
      mode: 'append',
      spec: { items: [{ type: 'text', content: 'fit' }] },
    })).toBe('accepted')
    expect(applyPanelOperation(SESSION, {
      sourceId: 'lim:12',
      order: [12, 0, 0],
      mode: 'append',
      spec: { items: [{ type: 'text', content: 'over' }] },
    })).toBe('overflow')
  })

  it('preserves object identity for canonical specs with undefined properties or reordered keys', () => {
    const specWithUndefined = {
      items: [{ content: 'hello', type: 'text', id: undefined }],
      title: undefined,
    } as unknown as GenuiSpec
    expect(applyPanelOperation(SESSION, {
      sourceId: 'id:1',
      order: [1, 0, 0],
      mode: 'replace',
      spec: specWithUndefined,
    })).toBe('accepted')
    expect(getPanelSpec(SESSION)).toBe(specWithUndefined)
  })

  it('folds 60 sequential appends in O(A*N) time without quadratic main-thread stalls', () => {
    applyPanelOperation(SESSION, {
      sourceId: 'perf:0',
      order: [0, 0, 0],
      mode: 'replace',
      spec: { title: 'Perf', items: [{ type: 'text', content: 'seed' }] },
    })
    const start = performance.now()
    for (let i = 1; i <= 60; i++) {
      expect(applyPanelOperation(SESSION, {
        sourceId: `perf:${i}`,
        order: [i, 0, 0],
        mode: 'append',
        spec: {
          items: [
            { type: 'stat', label: `Metric ${i}`, value: `${i}` },
            { type: 'text', content: `Row ${i}` },
          ],
        },
      })).toBe('accepted')
    }
    const elapsedMs = performance.now() - start
    expect(getPanelSpec(SESSION)?.items).toHaveLength(121)
    // Previously ~2430ms with O(A^2*N); O(A*N) should complete well under 500ms
    expect(elapsedMs).toBeLessThan(500)
  })
})
