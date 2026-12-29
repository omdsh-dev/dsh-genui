import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { createGenuiArtifact } from '../src/client/artifact/create.ts'
import { ExportableGenuiBlock } from '../src/client/artifact/ExportableGenuiBlock.tsx'
import { TemplateDrawer } from '../src/client/TemplateDrawer.tsx'
import { GenuiPanel } from '../src/client/panel.tsx'
import { clearSessionPanel, getPanelStateKey, getPanelToolId, requestPanelExpand, setLocalPanel } from '../src/client/panel-store.ts'
import { loadBlockState, saveBlockState, savedToolStateKey } from '../src/client/interaction-store.ts'
import {
  deleteSavedTool,
  getSavedTool,
  importToolFromJson,
  invalidateSavedToolsCache,
  listSavedTools,
  MAX_SAVED_TOOLS,
  renameSavedTool,
  saveToolFromArtifact,
  SAVED_TOOLS_STORAGE_KEY,
} from '../src/client/tool-store.ts'
import { setLocale } from '../src/client/i18n/index.ts'
import type { GenuiSpec } from '../src/client/spec.ts'

const S1 = 'session-tools-1' as SessionId
const S2 = 'session-tools-2' as SessionId

const sampleSpec: GenuiSpec = {
  items: [
    { type: 'text', content: '房贷测算器' },
    { type: 'input', id: 'amount', label: '贷款金额', value: '100' },
    { type: 'input', id: 'secret', label: '银行密码', inputType: 'password', value: 'secret-999' },
  ],
}

beforeEach(() => {
  localStorage.clear()
  invalidateSavedToolsCache()
  setLocale('zh')
})

afterEach(() => {
  cleanup()
  clearSessionPanel(S1)
  clearSessionPanel(S2)
  localStorage.clear()
  invalidateSavedToolsCache()
  vi.restoreAllMocks()
})

describe('My Tools store, drawer, and panel integration', () => {
  it('isolates the first new write from v0.22 rewrites and never resurrects a deleted library', () => {
    const legacyKey = 'dsh.genui.tools'
    const legacy = { id: 'old', name: 'Old', createdAt: 1, updatedAt: 1, artifact: createGenuiArtifact(sampleSpec) }
    const original = JSON.stringify([legacy])
    localStorage.setItem(legacyKey, original)
    expect(listSavedTools().map(t => t.id)).toEqual(['old'])

    const file = saveToolFromArtifact(createGenuiArtifact({
      items: [{ type: 'visual', file: 'board-0123456789.html' }],
    }), 'Board')
    expect(file.ok).toBe(true)
    if (!file.ok) return
    expect(localStorage.getItem(legacyKey)).toBe(original)
    // The downgraded client only writes the tools it understands.
    localStorage.setItem(legacyKey, JSON.stringify([{ ...legacy, name: 'Renamed' }]))
    invalidateSavedToolsCache()
    expect(listSavedTools().map(t => t.name)).toEqual(['Board', 'Old'])
    expect(getSavedTool(file.tool.id)?.artifact.spec.items[0]).toMatchObject({ file: 'board-0123456789.html' })
    expect(deleteSavedTool(file.tool.id)).toBe(true)
    expect(deleteSavedTool('old')).toBe(true)
    invalidateSavedToolsCache()
    expect(listSavedTools()).toEqual([])
  })

  it('keeps the legacy library and live draft intact if the first write exceeds quota', () => {
    const saved = { id: 'old', name: 'Old', artifact: createGenuiArtifact(sampleSpec) }
    localStorage.setItem('dsh.genui.tools', JSON.stringify([saved]))
    const key = savedToolStateKey(saved.id)
    saveBlockState(key, { fields: { amount: '321' } })
    const write = Storage.prototype.setItem
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, k, v) {
      if (k === SAVED_TOOLS_STORAGE_KEY) throw new DOMException('Full', 'QuotaExceededError')
      write.call(this, k, v)
    })
    expect(deleteSavedTool(saved.id)).toBe(false)
    expect(getSavedTool(saved.id)?.name).toBe('Old')
    expect(loadBlockState(key)?.fields?.amount).toBe('321')
  })

  it('supports save, list, rename, delete, import, and strips password fields', () => {
    const artifact = createGenuiArtifact(sampleSpec, {
      fields: { amount: '250', secret: 'must-strip' },
    })
    const saved = saveToolFromArtifact(artifact, '房贷工具')
    expect(saved.ok).toBe(true)
    if (!saved.ok) return

    expect(listSavedTools()).toHaveLength(1)
    expect(getSavedTool(saved.tool.id)?.name).toBe('房贷工具')
    // Password field must be stripped when persisted
    expect(saved.tool.artifact.state?.fields?.secret).toBeUndefined()
    expect(saved.tool.artifact.state?.fields?.amount).toBe('250')

    // Rename
    const renamed = renameSavedTool(saved.tool.id, '商业房贷测算')
    expect(renamed).toBe(true)
    expect(getSavedTool(saved.tool.id)?.name).toBe('商业房贷测算')

    // Import valid .genui.json
    const imported = importToolFromJson(JSON.stringify(artifact), '导入工具')
    expect(imported.ok).toBe(true)
    expect(listSavedTools()).toHaveLength(2)

    // Reject invalid JSON
    const badJson = importToolFromJson('{bad json')
    expect(badJson.ok).toBe(false)
    if (!badJson.ok) expect(badJson.code).toBe('parse')

    // Reject invalid artifact schema
    const badSchema = importToolFromJson(JSON.stringify({ kind: 'wrong', version: 99 }))
    expect(badSchema.ok).toBe(false)
    if (!badSchema.ok) expect(badSchema.code).toBe('invalid')

    // Delete
    deleteSavedTool(saved.tool.id)
    expect(getSavedTool(saved.tool.id)).toBeUndefined()
    expect(listSavedTools()).toHaveLength(1)
  })

  it('enforces MAX_SAVED_TOOLS limit and handles QuotaExceededError cleanly', () => {
    const artifact = createGenuiArtifact({ items: [{ type: 'text', content: 't' }] })
    for (let i = 0; i < MAX_SAVED_TOOLS; i++) {
      const res = saveToolFromArtifact(artifact, `Tool ${i}`)
      expect(res.ok).toBe(true)
    }
    const overflow = saveToolFromArtifact(artifact, 'Overflow')
    expect(overflow.ok).toBe(false)
    if (!overflow.ok) expect(overflow.code).toBe('limit')

    // Simulate QuotaExceededError on setItem
    localStorage.clear()
    invalidateSavedToolsCache()
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Quota exceeded', 'QuotaExceededError')
    })
    const quota = saveToolFromArtifact(artifact, 'Quota Tool')
    expect(quota.ok).toBe(false)
    if (!quota.ok) expect(quota.code).toBe('quota')
  })

  it('saves a card to My Tools from ExportableGenuiBlock export menu', () => {
    render(<ExportableGenuiBlock spec={sampleSpec} />)
    fireEvent.click(screen.getByRole('button', { name: '导出' }))
    fireEvent.click(screen.getByRole('menuitem', { name: '收藏为工具' }))
    expect(listSavedTools()).toHaveLength(1)
    expect(localStorage.getItem(SAVED_TOOLS_STORAGE_KEY)).toBeTruthy()
  })

  it('renders My Tools tab in TemplateDrawer with search, rename, zero-LLM open, and delete', () => {
    const artifact = createGenuiArtifact(sampleSpec)
    const saved = saveToolFromArtifact(artifact, '复利计算器')
    expect(saved.ok).toBe(true)

    const onUse = vi.fn()
    const onOpenTool = vi.fn()
    render(
      <TemplateDrawer
        tab="tools"
        onUse={onUse}
        onOpenTool={onOpenTool}
      />,
    )

    expect(screen.getByText('复利计算器')).toBeTruthy()

    // Search filters tools
    const search = screen.getByRole('searchbox')
    fireEvent.change(search, { target: { value: '不存在' } })
    expect(screen.queryByText('复利计算器')).toBeNull()
    fireEvent.change(search, { target: { value: '复利' } })
    expect(screen.getByText('复利计算器')).toBeTruthy()
    fireEvent.change(search, { target: { value: '' } })

    // Open triggers zero-LLM onOpenTool, never onUse
    fireEvent.click(screen.getByRole('button', { name: '打开' }))
    expect(onOpenTool).toHaveBeenCalledTimes(1)
    expect(onUse).not.toHaveBeenCalled()

    // Inline rename: entering edit focuses input, Enter save and Escape cancel return focus to rename button
    const renameBtn = screen.getByRole('button', { name: '重命名' })
    renameBtn.focus()
    fireEvent.click(renameBtn)
    const renameInput = screen.getByDisplayValue('复利计算器')
    expect(document.activeElement).toBe(renameInput)
    fireEvent.keyDown(renameInput, { key: 'Escape' })
    expect(document.activeElement).toBe(screen.getByRole('button', { name: '重命名' }))

    fireEvent.click(screen.getByRole('button', { name: '重命名' }))
    const renameInput2 = screen.getByDisplayValue('复利计算器')
    expect(document.activeElement).toBe(renameInput2)
    fireEvent.change(renameInput2, { target: { value: '新名称' } })
    fireEvent.keyDown(renameInput2, { key: 'Enter' })
    expect(screen.getByText('新名称')).toBeTruthy()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: '重命名' }))

    // Delete
    fireEvent.click(screen.getByRole('button', { name: '删除' }))
    expect(listSavedTools()).toHaveLength(0)
  })

  it('opens saved tool in GenuiPanel without LLM, persists isolated tool:<id> state across sessions, and resets cleanly', () => {
    const artifact = createGenuiArtifact(sampleSpec, { fields: { amount: '120' } })
    const saved = saveToolFromArtifact(artifact, '个人工具A')
    expect(saved.ok).toBe(true)
    if (!saved.ok) return

    const sendAction = vi.fn()
    const insertTemplate = vi.fn()

    setLocalPanel(S1, { items: [{ type: 'text', content: '初始面板' }] })
    requestPanelExpand(S1)
    const { rerender } = render(
      <GenuiPanel
        sessionId={S1}
        sendGenuiAction={sendAction}
        insertTemplate={insertTemplate}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: '更多面板选项' }))
    fireEvent.click(screen.getByRole('menuitem', { name: '我的工具' }))
    fireEvent.click(screen.getByRole('button', { name: '打开' }))

    // Zero LLM calls!
    expect(sendAction).not.toHaveBeenCalled()
    expect(insertTemplate).not.toHaveBeenCalled()
    expect(getPanelToolId(S1)).toBe(saved.tool.id)
    expect(getPanelStateKey(S1)).toBe(savedToolStateKey(saved.tool.id))

    // Initial state from artifact is seeded; edit it
    const input = screen.getByLabelText('贷款金额') as HTMLInputElement
    expect(input.value).toBe('120')
    fireEvent.change(input, { target: { value: '500' } })
    expect(input.value).toBe('500')

    // Switch to another session S2 and open the same saved tool -> state 500 persists
    setLocalPanel(S2, { items: [{ type: 'text', content: 'S2' }] })
    requestPanelExpand(S2)
    rerender(
      <GenuiPanel
        sessionId={S2}
        sendGenuiAction={sendAction}
        insertTemplate={insertTemplate}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: '更多面板选项' }))
    fireEvent.click(screen.getByRole('menuitem', { name: '我的工具' }))
    fireEvent.click(screen.getByRole('button', { name: '打开' }))
    expect((screen.getByLabelText('贷款金额') as HTMLInputElement).value).toBe('500')

    // Click "重置状态" -> resets back to spec default ('100')
    fireEvent.click(screen.getByRole('button', { name: '更多面板选项' }))
    fireEvent.click(screen.getByText('重置状态'))
    expect((screen.getByLabelText('贷款金额') as HTMLInputElement).value).toBe('100')
    expect(loadBlockState(savedToolStateKey(saved.tool.id))).toBeNull()
  })

  it('prevents unmount cleanup from resurrecting old state after resetting a tool with defaults', () => {
    const artifact = createGenuiArtifact(sampleSpec, { fields: { amount: '320' } })
    const saved = saveToolFromArtifact(artifact, '默认工具')
    expect(saved.ok).toBe(true)
    if (!saved.ok) return
    const key = savedToolStateKey(saved.tool.id)

    setLocalPanel(S1, { items: [{ type: 'text', content: 'S1' }] })
    requestPanelExpand(S1)
    const view1 = render(
      <GenuiPanel sessionId={S1} sendGenuiAction={vi.fn()} insertTemplate={vi.fn()} />,
    )

    fireEvent.click(screen.getByRole('button', { name: '更多面板选项' }))
    fireEvent.click(screen.getByRole('menuitem', { name: '我的工具' }))
    fireEvent.click(screen.getByRole('button', { name: '打开' }))

    const input = screen.getByLabelText('贷款金额') as HTMLInputElement
    expect(input.value).toBe('320')
    fireEvent.change(input, { target: { value: '888' } })

    fireEvent.click(screen.getByRole('button', { name: '更多面板选项' }))
    fireEvent.click(screen.getByText('重置状态'))
    expect((screen.getByLabelText('贷款金额') as HTMLInputElement).value).toBe('100')
    expect(loadBlockState(key)).toBeNull()

    // Simulate reload: unmount and remount panel; default must stay '100', never resurrect '888' or '320'.
    view1.unmount()
    expect(loadBlockState(key)).toBeNull()

    requestPanelExpand(S1)
    const view2 = render(
      <GenuiPanel sessionId={S1} sendGenuiAction={vi.fn()} insertTemplate={vi.fn()} />,
    )
    expect((screen.getByLabelText('贷款金额') as HTMLInputElement).value).toBe('100')

    // Subsequent edits on the newly mounted instance persist normally.
    fireEvent.change(screen.getByLabelText('贷款金额'), { target: { value: '450' } })
    view2.unmount()
    expect(loadBlockState(key)?.fields?.amount).toBe('450')
  })

  it('prevents resurrecting old input on remount and cross-session reopen for tools without default values', () => {
    const noDefaultSpec: GenuiSpec = {
      items: [
        { type: 'input', id: 'memo', label: '备忘录' },
      ],
    }
    const saved = saveToolFromArtifact(createGenuiArtifact(noDefaultSpec), '无默认工具')
    expect(saved.ok).toBe(true)
    if (!saved.ok) return
    const key = savedToolStateKey(saved.tool.id)

    setLocalPanel(S1, { items: [{ type: 'text', content: 'S1' }] })
    requestPanelExpand(S1)
    const view1 = render(
      <GenuiPanel sessionId={S1} sendGenuiAction={vi.fn()} insertTemplate={vi.fn()} />,
    )
    fireEvent.click(screen.getByRole('button', { name: '更多面板选项' }))
    fireEvent.click(screen.getByRole('menuitem', { name: '我的工具' }))
    fireEvent.click(screen.getByRole('button', { name: '打开' }))

    fireEvent.change(screen.getByLabelText('备忘录'), { target: { value: '临时内容' } })
    fireEvent.click(screen.getByRole('button', { name: '更多面板选项' }))
    fireEvent.click(screen.getByText('重置状态'))
    expect((screen.getByLabelText('备忘录') as HTMLInputElement).value).toBe('')
    expect(loadBlockState(key)).toBeNull()
    view1.unmount()
    expect(loadBlockState(key)).toBeNull()

    // Reopen in another session S2 -> remains empty.
    setLocalPanel(S2, { items: [{ type: 'text', content: 'S2' }] })
    requestPanelExpand(S2)
    render(<GenuiPanel sessionId={S2} sendGenuiAction={vi.fn()} insertTemplate={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: '更多面板选项' }))
    fireEvent.click(screen.getByRole('menuitem', { name: '我的工具' }))
    fireEvent.click(screen.getByRole('button', { name: '打开' }))
    expect((screen.getByLabelText('备忘录') as HTMLInputElement).value).toBe('')
  })

  it('blocks stale debounced save when reset is clicked within the 300ms debounce window', () => {
    vi.useFakeTimers()
    try {
      const noDefaultSpec: GenuiSpec = {
        items: [{ type: 'input', id: 'memo', label: '快速备忘' }],
      }
      const saved = saveToolFromArtifact(createGenuiArtifact(noDefaultSpec), '防抖窗口工具')
      expect(saved.ok).toBe(true)
      if (!saved.ok) return
      const key = savedToolStateKey(saved.tool.id)

      setLocalPanel(S1, { items: [{ type: 'text', content: 'S1' }] })
      requestPanelExpand(S1)
      const view = render(
        <GenuiPanel sessionId={S1} sendGenuiAction={vi.fn()} insertTemplate={vi.fn()} />,
      )
      fireEvent.click(screen.getByRole('button', { name: '更多面板选项' }))
      fireEvent.click(screen.getByRole('menuitem', { name: '我的工具' }))
      fireEvent.click(screen.getByRole('button', { name: '打开' }))

      // Edit without advancing timers (nothing written to localStorage yet), then immediately reset.
      fireEvent.change(screen.getByLabelText('快速备忘'), { target: { value: '未落盘输入' } })
      expect(loadBlockState(key)).toBeNull()

      fireEvent.click(screen.getByRole('button', { name: '更多面板选项' }))
      fireEvent.click(screen.getByText('重置状态'))

      act(() => { vi.advanceTimersByTime(400) })
      view.unmount()
      expect(loadBlockState(key)).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('does not leave orphan tool:<id> interaction state after deleting the currently open tool and closing panel', () => {
    const saved = saveToolFromArtifact(createGenuiArtifact(sampleSpec, { fields: { amount: '200' } }), '待删除工具')
    expect(saved.ok).toBe(true)
    if (!saved.ok) return
    const key = savedToolStateKey(saved.tool.id)

    setLocalPanel(S1, { items: [{ type: 'text', content: 'S1' }] })
    requestPanelExpand(S1)
    const view = render(
      <GenuiPanel sessionId={S1} sendGenuiAction={vi.fn()} insertTemplate={vi.fn()} />,
    )
    fireEvent.click(screen.getByRole('button', { name: '更多面板选项' }))
    fireEvent.click(screen.getByRole('menuitem', { name: '我的工具' }))
    fireEvent.click(screen.getByRole('button', { name: '打开' }))

    fireEvent.change(screen.getByLabelText('贷款金额'), { target: { value: '999' } })

    // Open My Tools drawer (hides panel content without unmounting) and delete the active tool.
    fireEvent.click(screen.getByRole('button', { name: '更多面板选项' }))
    fireEvent.click(screen.getByRole('menuitem', { name: '我的工具' }))
    fireEvent.click(screen.getByRole('button', { name: '删除' }))
    expect(loadBlockState(key)).toBeNull()

    // Unmount/close panel -> hidden old GenuiBlockInstance must NOT write back orphan tool:<id>.
    view.unmount()
    expect(loadBlockState(key)).toBeNull()
  })
})
