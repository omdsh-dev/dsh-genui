import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { createGenuiArtifact } from '../src/client/artifact/create.ts'
import { ExportableGenuiBlock } from '../src/client/artifact/ExportableGenuiBlock.tsx'
import { TemplateDrawer } from '../src/client/TemplateDrawer.tsx'
import { GenuiPanel } from '../src/client/panel.tsx'
import { clearSessionPanel, getPanelStateKey, getPanelToolId, requestPanelExpand, setLocalPanel } from '../src/client/panel-store.ts'
import { savedToolStateKey } from '../src/client/interaction-store.ts'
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
  })
})
