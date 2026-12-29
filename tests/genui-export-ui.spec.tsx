import { readFileSync } from 'node:fs'
import { Blob as NodeBlob } from 'node:buffer'
import { URL as NodeURL } from 'node:url'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as artifactCreate from '../src/client/artifact/create.ts'
import * as artifactPortability from '../src/client/artifact/portability.ts'
import { ExportableGenuiBlock } from '../src/client/artifact/ExportableGenuiBlock.tsx'
import { visualStateSlot } from '../src/client/blocks/visual-state.ts'
import { ErrorBoundary } from '../src/client/ErrorBoundary.tsx'
import { renderGenuiFence } from '../src/client/fence-render.tsx'
import { GenuiPanel } from '../src/client/panel.tsx'
import { applyPanelOperation, clearSessionPanel } from '../src/client/panel-store.ts'
import { GenuiToolView } from '../src/client/toolview.tsx'
import { TemplateDrawer } from '../src/client/TemplateDrawer.tsx'
import { setLocale } from '../src/client/i18n/index.ts'
import type { ToolCallBlock } from '@deepseek-ai/dsh-client-ui-chat/client'
import type { ToolCallViewProps } from '@deepseek-ai/dsh-client-ui-tool/client'

afterEach(() => {
  cleanup()
  clearSessionPanel('artifact-ui')
  setLocale('zh')
})

function toolProps(): ToolCallViewProps {
  const block = {
    kind: 'tool-result', seq: 1, time: 0, callId: 'call-artifact', call: { name: 'render_ui', argsRaw: '{}' },
    callTime: 1, content: [], isError: false, meta: { items: [{ type: 'text', content: 'Tool result' }] },
    callView: null, resultView: null, subCalls: [],
  } as unknown as ToolCallBlock
  return { callId: 'call-artifact', toolName: 'render_ui', block, sessionId: 'tool-session', openFile: () => {} } as unknown as ToolCallViewProps
}

describe('artifact export entry points', () => {
  it('shows the export menu only after a fence settles', () => {
    const raw = JSON.stringify({ title: 'Ready', items: [{ type: 'text', content: 'content' }] })
    const streaming = render(renderGenuiFence(raw, 'stream', { sessionId: 's' }) as never)
    expect(screen.queryByRole('button', { name: '导出' })).toBeNull()
    streaming.unmount()
    render(renderGenuiFence(raw, 'settled', { sessionId: 's', source: { id: 'source-1', order: [1, 0, 0] } }) as never)
    expect(screen.getByRole('button', { name: '导出' })).toBeTruthy()
  })

  it('renders the export entry as a borderless icon-only trigger', () => {
    render(<ExportableGenuiBlock spec={{ items: [{ type: 'text', content: 'View' }] }} />)
    const trigger = screen.getByRole('button', { name: '导出' })
    expect(trigger.querySelector('svg')).toBeTruthy()
    expect(trigger.textContent).toBe('')
    expect(trigger.getAttribute('aria-label')).toBe('导出')
    expect(trigger.getAttribute('title')).toBe('导出')
  })

  it('keeps export controls in flow after the content and bounds long messages and menus', () => {
    const { container } = render(<ExportableGenuiBlock spec={{ items: [{ type: 'text', content: 'First line' }] }} />)
    const toolbar = container.querySelector('[data-genui-export]')!
    expect(screen.getByText('First line').compareDocumentPosition(toolbar) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    const css = readFileSync('src/client/artifact/ArtifactExport.module.css', 'utf8')
    expect(css).toMatch(/\.chrome\s*\{[^}]*position:\s*relative/)
    expect(css).toMatch(/\.statusError\s*\{[^}]*overflow-wrap:\s*anywhere/)
    expect(css).toMatch(/\.menu\s*\{[^}]*max-width:\s*min\(100%,/)
  })

  it('shows export for settled tool and panel content', () => {
    const tool = render(<GenuiToolView {...toolProps()} />)
    expect(screen.getByRole('button', { name: '导出' })).toBeTruthy()
    tool.unmount()
    applyPanelOperation('artifact-ui', { sourceId: 'panel', order: [1, -1, 0], mode: 'replace', spec: { items: [{ type: 'text', content: 'Panel' }] } })
    render(<GenuiPanel sessionId="artifact-ui" sendGenuiAction={() => {}} insertTemplate={() => {}} />)
    fireEvent.click(document.querySelector('[data-genui-panel] .panelToggle') ?? document.querySelector('[data-genui-panel] button')!)
    expect(screen.getByRole('button', { name: '导出' })).toBeTruthy()
  })

  it('supports keyboard dismissal, accessible menu roles, English labels, and excludes template previews', () => {
    setLocale('en')
    const view = render(<ExportableGenuiBlock spec={{ items: [{ type: 'text', content: 'View' }] }} />)
    const trigger = screen.getByRole('button', { name: 'Export' })
    expect(trigger.getAttribute('aria-haspopup')).toBe('menu')
    fireEvent.click(trigger)
    expect(screen.getByRole('menuitem', { name: 'HTML' })).toBeTruthy()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('menu')).toBeNull()
    view.unmount()
    setLocale('zh')
    render(<TemplateDrawer tab="templates" onUse={() => {}} />)
    fireEvent.click(screen.getByText('项目仪表盘'))
    expect(document.querySelector('[data-genui-template-preview] [data-genui-export]')).toBeNull()
  })

  it('isolates invalid content and never offers an export of unsupported components', () => {
    render(<ErrorBoundary><ExportableGenuiBlock spec={{ items: [{ type: 'weather', temp: 20 }] } as never} /></ErrorBoundary>)
    expect(screen.getByRole('alert').textContent).toContain('invalid GenUI spec')
    expect(screen.queryByRole('button', { name: '导出' })).toBeNull()
  })

  it('requires fresh keyboard-accessible consent for each visual state download', async () => {
    const blobs: NodeBlob[] = []
    vi.stubGlobal('Blob', NodeBlob)
    vi.stubGlobal('URL', NodeURL)
    const capture = vi.spyOn(NodeURL, 'createObjectURL').mockImplementation(blob => {
      blobs.push(blob)
      return 'blob:test'
    })
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    try {
      const html = '<p>Chart</p>'
      const slot = visualStateSlot('chart', html)
      const state = { visualStates: { [slot]: '{"note":"local","token":"PRIVATE"}' } }
      render(<ExportableGenuiBlock spec={{ items: [{ type: 'visual', id: 'chart', html }] }} initialState={state} />)
      for (const optIn of [false, true, false]) {
        fireEvent.click(screen.getByRole('button', { name: '导出' }))
        const toggle = screen.getByRole('menuitemcheckbox', { name: '附带自定义图表状态' })
        expect(toggle.getAttribute('aria-checked')).toBe('false')
        const htmlItem = screen.getByRole('menuitem', { name: 'HTML' })
        htmlItem.focus()
        fireEvent.keyDown(htmlItem, { key: 'ArrowUp' })
        expect(document.activeElement).toBe(toggle)
        if (optIn) fireEvent.click(toggle)
        fireEvent.click(screen.getByRole('menuitem', { name: 'GenUI JSON' }))
        const text = await blobs.at(-1)!.text()
        expect(text).not.toContain('PRIVATE')
        expect(JSON.parse(text).state?.visualStates).toEqual(optIn ? { [slot]: '{"note":"local"}' } : undefined)
      }
      expect(blobs).toHaveLength(3)
      expect(state.visualStates[slot]).toContain('PRIVATE')
    } finally {
      capture.mockRestore()
      click.mockRestore()
      vi.unstubAllGlobals()
    }
  })

  it('does not render status text after a successful export', async () => {
    const originalURL = globalThis.URL
    const originalBlob = globalThis.Blob
    const cancelDownload = (event: MouseEvent): void => {
      if (event.target instanceof HTMLAnchorElement && event.target.hasAttribute('download')) event.preventDefault()
    }
    globalThis.URL = NodeURL
    globalThis.Blob = NodeBlob
    document.addEventListener('click', cancelDownload, true)
    try {
      render(<ExportableGenuiBlock spec={{ items: [{ type: 'text', content: 'View' }] }} />)
      fireEvent.click(screen.getByRole('button', { name: '导出' }))
      fireEvent.click(screen.getByRole('menuitem', { name: 'GenUI JSON' }))
      await new Promise(resolve => window.setTimeout(resolve, 1))
      expect(screen.queryByText('正在准备下载…')).toBeNull()
      expect(screen.queryByText('已开始下载。')).toBeNull()
      expect(screen.queryByText('导出失败，请重试。')).toBeNull()
    } finally {
      document.removeEventListener('click', cancelDownload, true)
      globalThis.URL = originalURL
      globalThis.Blob = originalBlob
    }
  })

  it('only shows a sharing notice in the menu for an eligible local image', () => {
    render(<ExportableGenuiBlock spec={{ items: [{ type: 'image', src: '/api/file?path=%2Fchart.png' }] }} />)
    expect(screen.queryByText(/分享前/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '导出' }))
    expect(screen.getByText(/分享前/)).toBeTruthy()
    expect(screen.queryByText(/外部媒体/)).toBeNull()
  })

  it('keeps same-origin paths outside the file allowlist external', () => {
    render(<ExportableGenuiBlock spec={{ items: [{ type: 'image', src: '/static/example.png' }] }} />)
    fireEvent.click(screen.getByRole('button', { name: '导出' }))
    expect(screen.queryByText(/分享前/)).toBeNull()
    expect(screen.getByText(/外部媒体/)).toBeTruthy()
  })

  it('lists file-backed visuals eligible for offline embedding', () => {
    render(<ExportableGenuiBlock spec={{ items: [
      { type: 'visual', title: 'Poster', file: 'poster.html' },
      { type: 'visual', html: '<p>Inline stays portable</p>' },
    ] }} />)
    expect(screen.queryByText(/文件型图/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '导出' }))
    expect(screen.getByText(/离线 HTML 将尝试内嵌以下 1 张文件型图（Poster \(poster\.html\)/)).toBeTruthy()
    expect(screen.getByRole('menuitem', { name: 'HTML' })).toBeTruthy()
  })

  it('memoizes portability report across parent rerenders, panel resize, and menu toggles until spec changes', () => {
    const createSpy = vi.spyOn(artifactCreate, 'createGenuiArtifact')
    const portabilitySpy = vi.spyOn(artifactPortability, 'analyzeGenuiPortability')
    try {
      const spec = { items: [{ type: 'text' as const, content: 'Memoized' }] }
      const view = render(<ExportableGenuiBlock spec={spec} />)
      expect(createSpy).toHaveBeenCalledTimes(1)
      expect(portabilitySpy).toHaveBeenCalledTimes(1)

      // Rerender with same spec reference (e.g. parent state update)
      view.rerender(<ExportableGenuiBlock spec={spec} />)
      expect(createSpy).toHaveBeenCalledTimes(1)
      expect(portabilitySpy).toHaveBeenCalledTimes(1)

      // Open and close export menu
      const trigger = screen.getByRole('button', { name: '导出' })
      fireEvent.click(trigger)
      fireEvent.click(trigger)
      expect(createSpy).toHaveBeenCalledTimes(1)
      expect(portabilitySpy).toHaveBeenCalledTimes(1)

      // Spec changes -> recompute once
      const nextSpec = { items: [{ type: 'text' as const, content: 'Updated' }] }
      view.rerender(<ExportableGenuiBlock spec={nextSpec} />)
      expect(createSpy).toHaveBeenCalledTimes(2)
      expect(portabilitySpy).toHaveBeenCalledTimes(2)
      view.unmount()

      // Simulate GenuiPanel pointermove height resize
      createSpy.mockClear()
      portabilitySpy.mockClear()
      applyPanelOperation('artifact-ui-memo', { sourceId: 'panel', order: [1, -1, 0], mode: 'replace', spec })
      render(<GenuiPanel sessionId="artifact-ui-memo" sendGenuiAction={() => {}} insertTemplate={() => {}} />)
      fireEvent.click(document.querySelector('[data-genui-panel] .panelToggle') ?? document.querySelector('[data-genui-panel] button')!)
      expect(createSpy).toHaveBeenCalledTimes(1)
      expect(portabilitySpy).toHaveBeenCalledTimes(1)

      const resizeHandle = screen.getByRole('separator', { name: '调整面板高度' })
      fireEvent.pointerDown(resizeHandle, { clientY: 300, pointerId: 1 })
      for (let step = 1; step <= 10; step++) {
        fireEvent.pointerMove(window, { clientY: 300 + step * 5 })
      }
      fireEvent.pointerUp(window)
      expect(createSpy).toHaveBeenCalledTimes(1)
      expect(portabilitySpy).toHaveBeenCalledTimes(1)
    } finally {
      clearSessionPanel('artifact-ui-memo')
      createSpy.mockRestore()
      portabilitySpy.mockRestore()
    }
  })

  it('keeps role=menu children strictly to menuitems, links notices via aria-describedby, and restores focus on saveAsTool', () => {
    render(<ExportableGenuiBlock spec={{ items: [{ type: 'image', src: '/api/file?path=%2Fchart.png' }] }} />)
    const trigger = screen.getByRole('button', { name: '导出' })
    fireEvent.click(trigger)
    const menu = screen.getByRole('menu')
    const children = Array.from(menu.children)
    expect(children.length).toBeGreaterThan(0)
    expect(children.every(child => child.getAttribute('role') === 'menuitem')).toBe(true)

    const htmlItem = screen.getByRole('menuitem', { name: 'HTML' })
    const describedBy = htmlItem.getAttribute('aria-describedby')
    expect(describedBy).toBeTruthy()
    const notice = document.getElementById(describedBy!)
    expect(notice).not.toBeNull()
    expect(menu.contains(notice)).toBe(false)
    expect(notice?.textContent).toMatch(/分享前/)

    const saveItem = screen.getByRole('menuitem', { name: '收藏为工具' })
    saveItem.focus()
    fireEvent.click(saveItem)
    expect(screen.queryByRole('menu')).toBeNull()
    expect(document.activeElement).toBe(trigger)
  })

  it('restores focus to the panel menu trigger on document-level Escape even when focus is outside menuitem', () => {
    applyPanelOperation('artifact-ui', { sourceId: 'panel', order: [1, -1, 0], mode: 'replace', spec: { items: [{ type: 'text', content: 'Panel' }] } })
    const { container } = render(<GenuiPanel sessionId="artifact-ui" sendGenuiAction={() => {}} insertTemplate={() => {}} />)
    const moreBtn = container.querySelector<HTMLButtonElement>('button[aria-label="更多面板选项"]')!
    fireEvent.click(moreBtn)
    expect(screen.getByRole('menu')).toBeTruthy()
    // Move focus away from menuitems before pressing Escape on document
    document.body.focus()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('menu')).toBeNull()
    expect(document.activeElement).toBe(moreBtn)
  })
})
