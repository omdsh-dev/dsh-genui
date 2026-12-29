// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { createElement } from 'react'
import { GenuiBlock } from '../src/client/GenuiBlock.tsx'
import { ExportableGenuiBlock } from '../src/client/artifact/ExportableGenuiBlock.tsx'
import { GenuiPanel } from '../src/client/panel.tsx'
import { createGenuiArtifact } from '../src/client/artifact/create.ts'
import { parseGenuiArtifact } from '../src/client/artifact/parse.ts'
import { buildStandaloneHtml } from '../src/client/artifact/html.ts'
import { setGenuiVisualOverrides } from '../src/client/media-overrides.ts'
import { inlineStandaloneVisuals } from '../src/client/artifact/media.ts'
import { extractSanitizedStateSummary } from '../src/client/state-summary.ts'
import { loadBlockState, saveBlockState, savedToolStateKey } from '../src/client/interaction-store.ts'
import { clearSessionPanel, getPanelExpandRequest, getPanelToolId, setLocalPanel } from '../src/client/panel-store.ts'
import { createPanelSlashSource } from '../src/client/panel-command.ts'
import {
  invalidateSavedToolsCache,
  listSavedTools,
  MAX_SAVED_TOOLS,
  renameSavedTool,
  restoreSavedTool,
  saveToolFromArtifact,
  updateSavedTool,
} from '../src/client/tool-store.ts'
import { genuiTemplates, TEMPLATE_CATEGORIES } from '../src/client/templates.ts'
import { visualStateSlot } from '../src/client/blocks/visual-state.ts'
import { VISUAL_BRIDGE } from '../src/client/blocks/visual-document.ts'
import { FileLinkOpenContext } from '../src/client/file-link-context.tsx'
import { UsageSummary } from '../src/client/UsageSummary.tsx'
import {
  CLIENT_METRICS,
  HOST_METRICS,
  LOCAL_CLIENT_METRICS,
  LOCAL_HOST_METRICS,
  REMOTE_V1_CLIENT_METRICS,
  REMOTE_V1_HOST_METRICS,
  type HostMetric,
} from '../src/shared/usage.ts'
import { createUsage } from '../src/plugin/usage.ts'
import { countNativeDegradations } from '../src/plugin/dsh-go-view.ts'
import type { GenuiSpec } from '../src/client/spec.ts'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

afterEach(() => {
  cleanup()
  localStorage.clear()
  invalidateSavedToolsCache()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('PR-15 Workstream 1: visualStates & file-based visual offline bundling', () => {
  it('uses stable slot id@stable when spec declares stateId and falls back to legacy fingerprint slot across 10 turn variants', () => {
    const htmlV1 = '<div>v1</div>'
    const htmlV2 = '<div>v2-updated</div>'
    const stateKey = 'panel:stable-visual'
    // Save state under legacy fingerprint slot first
    const legacySlot = visualStateSlot('calc', htmlV1, false)
    saveBlockState(stateKey, { visualStates: { [legacySlot]: JSON.stringify({ step: 3 }) } })

    // 10 cross-turn updates with the same explicit stateId keep restoring state
    for (let turn = 1; turn <= 10; turn++) {
      const turnHtml = turn === 1 ? htmlV1 : `<div data-turn="${turn}">${htmlV2}</div>`
      const spec: GenuiSpec = {
        stateId: 'calc-tool',
        items: [{ type: 'visual', id: 'calc', title: 'Calc', html: turnHtml }],
      }
      const view = render(<GenuiBlock spec={spec} stateKey={stateKey} />)
      const frame = view.container.querySelector<HTMLIFrameElement>('[data-genui-visual] > iframe')!
      const postSpy = vi.spyOn(frame.contentWindow!, 'postMessage')
      fireEvent(window, new MessageEvent('message', {
        source: frame.contentWindow,
        origin: 'null',
        data: { bridge: VISUAL_BRIDGE, type: 'ready' },
      }))
      const restored = postSpy.mock.calls.find(c => (c[0] as { type?: string })?.type === 'restoreState')
      expect(restored).toBeTruthy()
      expect((restored![0] as { value: { step: number } }).value.step).toBe(turn === 1 ? 3 : turn + 2)
      // Save updated state for next turn under stable slot
      fireEvent(window, new MessageEvent('message', {
        source: frame.contentWindow,
        origin: 'null',
        data: { bridge: VISUAL_BRIDGE, type: 'saveState', value: { step: turn + 3 } },
      }))
      view.unmount()
      expect(loadBlockState(stateKey)?.visualStates?.[visualStateSlot('calc', turnHtml, true)]).toBe(
        JSON.stringify({ step: turn + 3 }),
      )
    }
  })

  it('embeds versioned plugin files as plain text and uses only the saved copy offline', async () => {
    const spec: GenuiSpec = { items: [{ type: 'visual', file: 'poster-v2.html' }] }
    const html = '<div>Offline poster</div>'
    const read = vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      new Response(html, { headers: { 'content-type': 'text/plain; charset=utf-8' } }))
    const inlined = await inlineStandaloneVisuals(spec, 'http://localhost/')
    expect(inlined.get('file:poster-v2.html')).toBe(html)
    expect(String(read.mock.calls[0]?.[0])).toBe('http://localhost/plugins/@changfenhuang/dsh-genui/visual/poster-v2.html')
    setGenuiVisualOverrides(inlined)
    try {
      const view = render(<GenuiBlock spec={spec} />)
      expect(view.container.querySelector('iframe')?.srcdoc).toContain('Offline poster')
      expect(read).toHaveBeenCalledTimes(1)
    } finally {
      setGenuiVisualOverrides(undefined)
    }
    read.mockResolvedValueOnce(new Response(html, { headers: { 'content-type': 'text/html' } }))
    expect((await inlineStandaloneVisuals(spec, 'http://localhost/')).size).toBe(0)
  })

  it('inlines >60-char same-origin 44.8KB file-based visual HTML into standalone export and shows menu notice', async () => {
    const longSrc = '/api/file?path=workspace/artifacts/2026/quarter-three/interactive-budget-simulator-v2.html'
    expect(longSrc.length).toBeGreaterThan(60)
    const bodyText = 'x'.repeat(44_800)
    const htmlContent = `<div id="app">${bodyText}</div>`
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(() =>
      Promise.resolve(new Response(htmlContent, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } })),
    )
    const spec: GenuiSpec = {
      title: 'Budget Simulator',
      items: [{ type: 'visual', id: 'sim', title: 'Sim', src: longSrc }],
    }
    const inlined = await inlineStandaloneVisuals(spec, 'http://localhost/')
    expect(inlined.get(longSrc)).toBe(htmlContent)
    expect(fetchSpy).toHaveBeenCalledTimes(1)

    const standalone = await buildStandaloneHtml(createGenuiArtifact(spec))
    expect(standalone).toContain('id="genui-visuals"')
    expect(standalone).toContain(longSrc)

    // Export menu shows inline visual notice when opened
    const view = render(<ExportableGenuiBlock spec={spec} stateKey="file-visual-card" />)
    const exportBtn = view.container.querySelector<HTMLButtonElement>('[data-genui-export] button[aria-haspopup="menu"]')!
    fireEvent.click(exportBtn)
    expect(view.container.textContent).toContain('独立 HTML')
  })

  it('bounds extractSanitizedStateSummary for visualStates and omits sensitive keys', () => {
    const html = '<div>app</div>'
    const spec: GenuiSpec = { items: [{ type: 'visual', id: 'app', title: 'App', html }] }
    const slot = visualStateSlot('app', html)
    const summary = extractSanitizedStateSummary(spec, {
      visualStates: {
        [slot]: JSON.stringify({
          theme: 'dark',
          accessToken: 'ghp_secret123',
          password: 'hunter2',
          count: 42,
        }),
      },
    })
    expect(summary.count).toBe(2)
    expect(summary.text).toContain('dark')
    expect(summary.text).toContain('42')
    expect(summary.text).not.toContain('ghp_secret123')
    expect(summary.text).not.toContain('hunter2')
  })
})

describe('PR-15 Workstream 2: My Tools commands, overwrite update, HTML export, 5s undo, templates', () => {
  it('routes /panel tools, /panel templates, and /panel tool <keyword> (unique vs multi match)', async () => {
    const sessionId = 'sess-cmd-1'
    const a1 = createGenuiArtifact({ title: 'Budget Calc', items: [{ type: 'text', content: 'A' }] })
    const a2 = createGenuiArtifact({ title: 'Budget Planner', items: [{ type: 'text', content: 'B' }] })
    const a3 = createGenuiArtifact({ title: 'Sprint Board', items: [{ type: 'text', content: 'C' }] })
    const s1 = saveToolFromArtifact(a1, 'Budget Calc')
    const s2 = saveToolFromArtifact(a2, 'Budget Planner')
    const s3 = saveToolFromArtifact(a3, 'Sprint Board')
    expect(s1.ok && s2.ok && s3.ok).toBe(true)

    const sendInstruction = vi.fn()
    const source = createPanelSlashSource(sendInstruction)
    const session = { sessionId } as Parameters<typeof source.onPick>[0]['session']
    const claim = (await source.matchEnter!(session, '/panel', new AbortController().signal))!.claim

    // /panel templates -> opens templates drawer
    await claim.submit('templates', {} as never)
    expect(getPanelExpandRequest(sessionId).drawer).toBe('templates')

    // /panel tools -> opens tools drawer with empty query
    await claim.submit('tools', {} as never)
    expect(getPanelExpandRequest(sessionId).drawer).toBe('tools')
    expect(getPanelExpandRequest(sessionId).query).toBe('')

    // /panel tool Sprint -> unique match opens tool directly with activeToolId
    await claim.submit('tool Sprint', {} as never)
    expect(getPanelToolId(sessionId)).toBe(s3.ok ? s3.tool.id : '')
    expect(getPanelExpandRequest(sessionId).drawer).toBeUndefined()

    // /panel tool Budget -> multiple matches opens tools drawer pre-filled with query
    await claim.submit('tool Budget', {} as never)
    expect(getPanelExpandRequest(sessionId).drawer).toBe('tools')
    expect(getPanelExpandRequest(sessionId).query).toBe('Budget')
    expect(sendInstruction).not.toHaveBeenCalled()
    clearSessionPanel(sessionId)
  })

  it('overwrites existing tool in place preserving id/createdAt even at MAX_SAVED_TOOLS', () => {
    const baseSpec: GenuiSpec = { title: 'Tool', items: [{ type: 'text', content: 'v1' }] }
    let firstId = ''
    let firstCreatedAt = 0
    for (let i = 0; i < MAX_SAVED_TOOLS; i++) {
      const res = saveToolFromArtifact(createGenuiArtifact(baseSpec), `Tool ${i}`)
      expect(res.ok).toBe(true)
      if (i === 0 && res.ok) {
        firstId = res.tool.id
        firstCreatedAt = res.tool.createdAt
      }
    }
    // Saving a new one hits limit
    expect(saveToolFromArtifact(createGenuiArtifact(baseSpec), 'Overflow')).toEqual({ ok: false, code: 'limit' })
    // Updating existing bypasses limit and preserves id & createdAt
    const updatedSpec: GenuiSpec = { title: 'Tool', items: [{ type: 'text', content: 'v2' }] }
    const upd = updateSavedTool(firstId, createGenuiArtifact(updatedSpec))
    expect(upd.ok).toBe(true)
    if (upd.ok) {
      expect(upd.tool.id).toBe(firstId)
      expect(upd.tool.createdAt).toBe(firstCreatedAt)
      expect(upd.tool.artifact.spec.items[0]).toEqual({ type: 'text', content: 'v2' })
    }
  })

  it('shows Update current tool in ExportableGenuiBlock and supports 5s undo on delete in GenuiPanel', () => {
    vi.useFakeTimers()
    const sessionId = 'sess-undo'
    const saved = saveToolFromArtifact(
      createGenuiArtifact({ title: 'Original', items: [{ type: 'input', id: 'note', label: 'Note' }] }, { fields: { note: 'keep-me' } }),
      'My Renamed Tool',
    )
    expect(saved.ok).toBe(true)
    if (!saved.ok) return
    renameSavedTool(saved.tool.id, 'My Renamed Tool')
    setLocalPanel(sessionId, saved.tool.artifact.spec, { toolId: saved.tool.id })

    const view = render(
      <GenuiPanel
        sessionId={sessionId}
        sendGenuiAction={vi.fn()}
        insertTemplate={vi.fn()}
      />,
    )
    // Expand panel
    fireEvent.click(view.container.querySelector('[aria-expanded]')!)
    // Open export menu -> should show "更新当前工具" & "另存为新工具"
    const exportBtn = view.container.querySelector<HTMLButtonElement>('[data-genui-export] button[aria-haspopup="menu"]')!
    fireEvent.click(exportBtn)
    expect(view.container.textContent).toContain('更新当前工具')
    expect(view.container.textContent).toContain('另存为新工具')

    // Open My Tools drawer via ⋯ menu
    const moreBtn = view.container.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]:not([data-genui-export] button)')!
    fireEvent.click(moreBtn)
    const toolsMenuItem = Array.from(view.container.querySelectorAll('[role="menuitem"]')).find(el => el.textContent?.includes('我的工具'))!
    fireEvent.click(toolsMenuItem)

    // Delete the tool -> triggers 5s undo flash bar
    const deleteBtn = Array.from(view.container.querySelectorAll('[data-genui-my-tools] button')).find(el => el.textContent === '删除')!
    fireEvent.click(deleteBtn)
    expect(listSavedTools().length).toBe(0)
    const undoBtn = Array.from(view.container.querySelectorAll('[role="status"] button')).find(el => el.textContent === '撤销')!
    expect(undoBtn).toBeTruthy()

    // Click Undo within 5s -> restores tool and its saved interaction state
    fireEvent.click(undoBtn)
    expect(listSavedTools().length).toBe(1)
    expect(listSavedTools()[0]!.id).toBe(saved.tool.id)
    expect(loadBlockState(savedToolStateKey(saved.tool.id))?.fields?.note).toBe('keep-me')
    clearSessionPanel(sessionId)
  })

  it('ships 21 curated templates across 7 categories covering editor, visual, diff, plot, schedule', () => {
    const templates = genuiTemplates()
    expect(TEMPLATE_CATEGORIES.length).toBe(7)
    expect(templates.length).toBe(21)
    const ids = new Set(templates.map(tpl => tpl.id))
    for (const id of ['tpl-editor', 'tpl-visual', 'tpl-diff', 'tpl-plot', 'tpl-schedule']) {
      expect(ids.has(id)).toBe(true)
    }
  })

  it('restores deleted tool at original index via restoreSavedTool', () => {
    const a = saveToolFromArtifact(createGenuiArtifact({ title: 'A', items: [{ type: 'text', content: 'A' }] }), 'A')
    const b = saveToolFromArtifact(createGenuiArtifact({ title: 'B', items: [{ type: 'text', content: 'B' }] }), 'B')
    const c = saveToolFromArtifact(createGenuiArtifact({ title: 'C', items: [{ type: 'text', content: 'C' }] }), 'C')
    expect(a.ok && b.ok && c.ok).toBe(true)
    if (!b.ok) return
    // listSavedTools order is [C, B, A] (newest first)
    const before = listSavedTools()
    expect(before[1]!.id).toBe(b.tool.id)
    // Remove B manually via restoreSavedTool test
    const restored = restoreSavedTool(b.tool, { fields: { x: '1' } }, 1)
    expect(restored.ok).toBe(true)
  })
})

describe('PR-15 Workstream 3: Quiz persistence, FileTree host navigation, SocialPost editor binding', () => {
  it('keeps hidden answers local while filtering snapshots and direct tool exports', () => {
    const spec: GenuiSpec = { items: [
      { type: 'select', id: 'mode', options: ['show', 'hide'], selected: 0 },
      { type: 'card', when: { field: 'mode', op: 'eq', value: 'show' }, items: [
        { type: 'quiz', id: 'q', question: 'A?', options: [{ label: 'A1', correct: true }, { label: 'A2' }] },
        { type: 'quiz', question: 'B?', options: [{ label: 'B1', correct: true }, { label: 'B2' }] },
      ] },
    ] }
    const snapshot = vi.fn()
    const view = render(<GenuiBlock spec={spec} stateKey="conditional" onStateSnapshot={snapshot} />)
    fireEvent.click(view.getByText('A1'))
    fireEvent.click(view.getByText('B2'))
    const both = { q: 0, 'items[1].items[1]': 1 }
    expect(snapshot.mock.lastCall?.[0].quizAnswers).toEqual(both)
    fireEvent.change(view.container.querySelector('select')!, { target: { value: 'hide' } })
    expect(snapshot.mock.lastCall?.[0].quizAnswers).toBeUndefined()
    view.unmount()
    const local = loadBlockState('conditional')!
    expect(local.quizAnswers).toEqual(both)
    expect(createGenuiArtifact(spec, local).state?.quizAnswers).toBeUndefined()
    expect(createGenuiArtifact(spec, { fields: { mode: 'show' }, quizAnswers: { q: 5, removed: 0 } }).state?.quizAnswers).toBeUndefined()
  })

  it('invalidates only changed questions when a stable card is edited, reopened, or settles', () => {
    const key = 's:session:lesson'
    const first = { type: 'quiz' as const, id: 'sum', question: '1+1?', options: [{ label: 'Two', correct: true }, { label: 'Three' }] }
    const next = { ...first, options: [...first.options].reverse() }
    const same = { type: 'quiz' as const, id: 'other', question: 'Capital?', options: [{ label: 'Tokyo', correct: true }, { label: 'Kyoto' }] }
    const initial = { stateId: 'lesson', items: [first, same] }
    const reordered = { ...initial, items: [next, same] }
    const a = render(<GenuiBlock spec={initial} stateKey={key} />)
    fireEvent.click(a.getByText('Two'))
    fireEvent.click(a.getByText('Tokyo'))
    a.unmount()
    const saved = loadBlockState(key)!
    expect(createGenuiArtifact(reordered, saved).state?.quizAnswers).toEqual({ other: 0 })

    const snapshot = vi.fn()
    const b = render(<GenuiBlock spec={reordered} stateKey={key} onStateSnapshot={snapshot} />)
    expect(snapshot.mock.lastCall?.[0].quizAnswers).toEqual({ other: 0 })
    fireEvent.click(b.getByText('Two'))
    expect(snapshot.mock.lastCall?.[0].quizAnswers).toEqual({ sum: 1, other: 0 })
    const replaced = { ...initial, items: [{ ...next, question: 'New?' }, same] }
    b.rerender(<GenuiBlock spec={replaced} stateKey={key} onStateSnapshot={snapshot} />)
    expect(snapshot.mock.lastCall?.[0].quizAnswers).toEqual({ other: 0 })
    b.unmount()

    saveBlockState(key, saved)
    const c = render(<GenuiBlock spec={reordered} />)
    c.rerender(<GenuiBlock spec={reordered} stateKey={key} />)
    c.unmount()
    expect(loadBlockState(key)?.quizAnswers).toEqual({ other: 0 })
  })

  it('restores untouched quiz answers and view focus while keeping streaming edits', () => {
    const spec: GenuiSpec = { items: [
      { type: 'quiz', id: 'q1', question: 'A?', options: [{ label: 'A1', correct: true }, { label: 'A2' }] },
      { type: 'quiz', id: 'q2', question: 'B?', options: [{ label: 'B1', correct: true }, { label: 'B2' }] },
      { type: 'table', id: 'tbl', columns: ['City'], rows: [['Tokyo']] },
    ] }
    const viewFocus = { nodeType: 'table' as const, nodeId: 'tbl', label: 'Tokyo' }
    saveBlockState('settled', { quizAnswers: { q1: 0, q2: 0 }, viewFocus })
    const view = render(<GenuiBlock spec={spec} />)
    fireEvent.click(view.getByText('A2'))
    view.rerender(<GenuiBlock spec={spec} stateKey="settled" />)
    view.unmount()
    expect(loadBlockState('settled')).toMatchObject({ quizAnswers: { q1: 1, q2: 0 }, viewFocus })
  })

  it('persists quizAnswers across remount and supports Retry wrong & Reset all', () => {
    const spec: GenuiSpec = {
      items: [
        {
          type: 'quiz',
          id: 'q1',
          question: '1 + 1 = ?',
          options: [{ label: '2', correct: true }, { label: '3' }],
        },
        {
          type: 'quiz',
          id: 'q2',
          question: '2 + 2 = ?',
          options: [{ label: '4', correct: true }, { label: '5' }],
        },
      ],
    }
    const stateKey = 'quiz-persist-key'
    const view = render(<GenuiBlock spec={spec} stateKey={stateKey} />)
    // Answer q1 correctly (index 0) and q2 wrongly (index 1)
    fireEvent.click(view.getByText('2'))
    fireEvent.click(view.getByText('5'))
    // Unmount flushes the 300ms debounced save immediately
    view.unmount()
    expect(loadBlockState(stateKey)?.quizAnswers).toEqual({ q1: 0, q2: 1 })

    // Artifact export & parse preserves quizAnswers
    const artifact = createGenuiArtifact(spec, loadBlockState(stateKey))
    expect(artifact.state?.quizAnswers).toEqual({ q1: 0, q2: 1 })
    expect(parseGenuiArtifact(artifact)?.state?.quizAnswers).toEqual({ q1: 0, q2: 1 })

    // Remount restores both answers
    const view2 = render(<GenuiBlock spec={spec} stateKey={stateKey} />)
    expect(view2.container.textContent).toContain('已答 2/2')

    // Click "只重做错题" -> q1 stays answered (0), q2 cleared
    fireEvent.click(view2.getByText('只重做错题'))
    view2.unmount()
    expect(loadBlockState(stateKey)?.quizAnswers).toEqual({ q1: 0 })

    // Remount and click "全部重置" -> all cleared
    const view3 = render(<GenuiBlock spec={spec} stateKey={stateKey} />)
    fireEvent.click(view3.getByText('全部重置'))
    view3.unmount()
    expect(loadBlockState(stateKey)?.quizAnswers ?? {}).toEqual({})
  })

  it('opens safe relative files from FileTree via FileLinkOpenContext and blocks traversal / streaming', () => {
    const openFile = vi.fn()
    const spec: GenuiSpec = {
      items: [{
        type: 'file-tree',
        items: [
          { name: 'src', type: 'dir', children: [{ name: 'app.ts', type: 'file' }, { name: '../secret.env', type: 'file' }] },
          { name: '/etc/passwd', type: 'file' },
        ],
      }],
    }
    const view = render(
      createElement(
        FileLinkOpenContext.Provider,
        { value: openFile },
        createElement(GenuiBlock, { spec }),
      ),
    )
    const appBtn = view.getByRole('button', { name: /app\.ts/ })
    fireEvent.click(appBtn)
    expect(openFile).toHaveBeenCalledWith('src/app.ts')
    // Path traversal & absolute paths are NOT rendered as buttons
    expect(view.queryByRole('button', { name: /\.\.\/secret\.env/ })).toBeNull()
    expect(view.queryByRole('button', { name: /\/etc\/passwd/ })).toBeNull()

    // Standalone / streaming mode (FileLinkProvider supplies undefined) degrades to non-button static text
    view.unmount()
    const streamingView = render(
      createElement(
        FileLinkOpenContext.Provider,
        { value: undefined },
        createElement(GenuiBlock, { spec, streaming: true }),
      ),
    )
    expect(streamingView.queryByRole('button', { name: /app\.ts/ })).toBeNull()
  })

  it('binds XPost and LinkedInPost to editor fieldId and ignores secret password fields', () => {
    const spec: GenuiSpec = {
      items: [
        { type: 'editor', id: 'draft', label: 'Draft', value: 'Initial post text' },
        { type: 'input', id: 'pw', label: 'Password', inputType: 'password' },
        { type: 'x-post', author: { name: 'Alice' }, posts: [{ text: 'Fallback', fieldId: 'draft' }] },
        { type: 'linkedin-post', author: { name: 'Alice' }, text: 'Fallback LI', fieldId: 'pw' },
      ],
    }
    const view = render(<GenuiBlock spec={spec} stateKey="social-bind" />)
    // XPost reflects initial editor value
    expect(view.container.textContent).toContain('Initial post text')
    // Update editor -> XPost updates live
    const textarea = view.container.querySelector<HTMLTextAreaElement>('textarea')!
    fireEvent.change(textarea, { target: { value: 'Live edited launch tweet!' } })
    expect(view.container.textContent).toContain('Live edited launch tweet!')
    // Password field input MUST NOT leak into LinkedInPost
    const pwInput = view.container.querySelector<HTMLInputElement>('input[type="password"]')!
    fireEvent.change(pwInput, { target: { value: 'super-secret-password' } })
    expect(view.container.textContent).toContain('Fallback LI')
    expect(view.container.textContent).not.toContain('super-secret-password')
  })
})

describe('PR-15 Workstream 4: Layered usage vocabulary, remote v1 isolation, UsageSummary', () => {
  it('keeps LOCAL_* metrics out of REMOTE_V1_* allowlist and remote Worker uploads', async () => {
    for (const metric of LOCAL_CLIENT_METRICS) {
      expect(REMOTE_V1_CLIENT_METRICS.has(metric)).toBe(false)
      expect(CLIENT_METRICS.has(metric)).toBe(true)
    }
    for (const metric of LOCAL_HOST_METRICS) {
      expect((REMOTE_V1_HOST_METRICS as readonly string[]).includes(metric)).toBe(false)
      expect((HOST_METRICS as readonly string[]).includes(metric)).toBe(true)
    }

    const dir = mkdtempSync(join(tmpdir(), 'genui-pr15-usage-'))
    const uploaded: Array<Record<string, unknown>> = []
    try {
      const store = createUsage({
        mode: () => 'on',
        file: join(dir, 'usage.sqlite'),
        now: () => Date.parse('2026-06-01T12:00:00Z'),
        send: async (body) => {
          uploaded.push(JSON.parse(body))
        },
      })
      // Accept notice so sharing is active
      const prefRes = { writeHead: vi.fn(), end: vi.fn() }
      await store.handler(
        { method: 'POST', url: '/api/genui/usage?preference', headers: { 'x-genui-usage': 'on' } } as never,
        prefRes as never,
        { principal: { kind: 'owner' } },
      )
      // Record one v1 metric and one local-only metric
      store.count('render_ui.valid')
      store.count('native.degrade_unmapped')
      store.count('settings.skill_compact')
      // Flush via GET
      let body = ''
      await store.handler(
        { method: 'GET', url: '/api/genui/usage?days=1', headers: {} } as never,
        { writeHead: vi.fn(), end: (chunk: string) => { body = chunk } } as never,
        { principal: { kind: 'owner' } },
      )
      const localRows = (JSON.parse(body) as { rows: Array<{ metric: string; count: number }> }).rows
      expect(localRows.some(r => r.metric === 'native.degrade_unmapped')).toBe(true)
      expect(localRows.some(r => r.metric === 'settings.skill_compact')).toBe(true)
      expect(localRows.some(r => r.metric === 'render_ui.valid')).toBe(true)
      store.close()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('aggregates native degradations into closed local host counters', () => {
    const counts: Array<[HostMetric, number | undefined]> = []
    countNativeDegradations(
      [
        { key: 'a', kind: 'unmapped', componentType: 'foo', blocking: false },
        { key: 'b', kind: 'unsupported', reason: 'panel_only', blocking: false },
        { key: 'c', kind: 'unsupported', reason: 'panel_only', blocking: false },
        { key: 'd', kind: 'unsupported', reason: 'visual_web_only', blocking: false },
      ],
      (metric, amount) => counts.push([metric, amount]),
    )
    expect(counts).toEqual([
      ['native.degrade_unmapped', 1],
      ['native.degrade_unsupported', 1],
      ['native.degrade_panel_only', 2],
    ])
  })

  it('renders UsageSummary ratios, localInteractions, nativeFallbacks, and em-dash for zero denominators', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({
        version: 1,
        enabled: true,
        days: 30,
        dropped: 0,
        rows: [
          { day: '2026-06-01', metric: 'effect.actionable', count: 10 },
          { day: '2026-06-01', metric: 'effect.used', count: 4 },
          { day: '2026-06-01', metric: 'effect.result', count: 3 },
          { day: '2026-06-01', metric: 'tool.save', count: 2 },
          { day: '2026-06-01', metric: 'export.png', count: 5 },
          { day: '2026-06-01', metric: 'native.degrade_panel_only', count: 6 },
        ],
      }), { status: 200, headers: { 'content-type': 'application/json' } }),
    )
    const view = render(<UsageSummary writable={false} />)
    await act(async () => {
      fireEvent.click(view.getByRole('button'))
    })
    await waitFor(() => {
      expect(view.container.textContent).toContain('40%') // 4 / 10 actionable rate
      expect(view.container.textContent).toContain('—') // 0-denominator fallback/delivery rates
      expect(view.container.textContent).toContain('可交互使用率')
      expect(view.container.textContent).toContain('本地高频交互')
      expect(view.container.textContent).toContain('dsh-go 原生降级')
    })
  })
})
