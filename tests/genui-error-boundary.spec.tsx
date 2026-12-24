// @vitest-environment jsdom
// Rendering error boundary:
// 1) Basic isolation + compact node-level fallback + manual retry + i18n (zh/en)
// 2) resetKey auto-recovery without remounting healthy trees
// 3) GenuiBlock top-level node isolation: crashing node degrades in place while
//    healthy siblings and their form state survive, and stale values from the
//    crashed node are excluded from submit
// 4) Inline fence streaming->settled recovery via resetKey
// 5) Session panel recovery on subsequent replace/append via resetKey
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ErrorBoundary } from '../src/client/ErrorBoundary.tsx'
import { GenuiBlock } from '../src/client/GenuiBlock.tsx'
import { GenuiActionContext } from '../src/client/action-context.ts'
import { renderGenuiFence } from '../src/client/fence-render.tsx'
import { setLocale } from '../src/client/i18n/index.ts'
import { GenuiPanel } from '../src/client/panel.tsx'
import { applyPanelOperation, clearSessionPanel, requestPanelExpand } from '../src/client/panel-store.ts'
import * as renderNodeModule from '../src/client/blocks/render-node.tsx'

beforeEach(() => {
  localStorage.clear()
  setLocale('zh')
})

afterEach(() => {
  cleanup()
  localStorage.clear()
  setLocale('zh')
  vi.restoreAllMocks()
})

function Boom({ message = 'boom: component exploded' }: { message?: string }): never {
  throw new Error(message)
}

function Flaky({ shouldThrow, text }: { shouldThrow: boolean; text: string }) {
  if (shouldThrow) throw new Error('transient crash')
  return <div>{text}</div>
}

describe('ErrorBoundary', () => {
  it('renders healthy children unchanged', () => {
    render(
      <ErrorBoundary label="该界面">
        <div>健康内容</div>
      </ErrorBoundary>,
    )
    expect(screen.getByText('健康内容')).not.toBeNull()
    expect(document.querySelector('[data-genui-error]')).toBeNull()
  })

  it('degrades a crashing subtree to an inline alert with the error message', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    render(
      <ErrorBoundary label="该界面">
        <Boom />
      </ErrorBoundary>,
    )
    const alert = document.querySelector('[data-genui-error]')
    expect(alert).not.toBeNull()
    expect(alert?.textContent).toContain('该界面渲染失败')
    expect(alert?.textContent).toContain('boom: component exploded')
    expect(spy).toHaveBeenCalled()
    expect(alert?.getAttribute('role')).toBe('alert')
    expect(alert?.querySelector('[data-genui-error-retry]')?.textContent).toBe('重试')
  })

  it('does not break when the label is omitted', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    render(
      <ErrorBoundary>
        <Boom />
      </ErrorBoundary>,
    )
    expect(document.querySelector('[data-genui-error]')?.textContent).toContain('渲染失败')
  })

  it('siblings outside the boundary still render after a crash inside it', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    render(
      <div>
        <ErrorBoundary label="坏块">
          <Boom />
        </ErrorBoundary>
        <div>聊天界面其余内容</div>
      </div>,
    )
    expect(screen.getByText('聊天界面其余内容')).not.toBeNull()
    expect(screen.getByText(/坏块渲染失败/)).not.toBeNull()
  })

  it('automatically resets error state when resetKey changes without remounting healthy trees', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const view = render(
      <ErrorBoundary label="该界面" resetKey="frame-1">
        <Flaky shouldThrow={true} text="已恢复内容" />
      </ErrorBoundary>,
    )
    expect(document.querySelector('[data-genui-error]')).not.toBeNull()

    view.rerender(
      <ErrorBoundary label="该界面" resetKey="frame-2">
        <Flaky shouldThrow={false} text="已恢复内容" />
      </ErrorBoundary>,
    )
    expect(document.querySelector('[data-genui-error]')).toBeNull()
    expect(screen.getByText('已恢复内容')).not.toBeNull()

    // Changing resetKey while healthy must not remount the child subtree.
    const mounts = vi.fn()
    function TrackMount({ value }: { value: string }) {
      mounts()
      return <input aria-label="healthy" defaultValue={value} />
    }
    const healthyView = render(
      <ErrorBoundary label="该界面" resetKey="v1">
        <TrackMount value="init" />
      </ErrorBoundary>,
    )
    const inputEl = screen.getByRole('textbox', { name: 'healthy' }) as HTMLInputElement
    fireEvent.change(inputEl, { target: { value: 'typed' } })
    healthyView.rerender(
      <ErrorBoundary label="该界面" resetKey="v2">
        <TrackMount value="init" />
      </ErrorBoundary>,
    )
    expect(screen.getByRole('textbox', { name: 'healthy' })).toBe(inputEl)
    expect(inputEl.value).toBe('typed')
  })

  it('recovers when clicking the manual retry button', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    let fail = true
    function Recoverable() {
      if (fail) throw new Error('temporary failure')
      return <div>重试成功</div>
    }
    render(
      <ErrorBoundary label="组件（chart）" compact>
        <Recoverable />
      </ErrorBoundary>,
    )
    const alert = document.querySelector('[data-genui-error="node"]')
    expect(alert).not.toBeNull()
    expect(alert?.textContent).toContain('组件（chart）渲染失败')

    fail = false
    fireEvent.click(alert!.querySelector('[data-genui-error-retry]')!)
    expect(document.querySelector('[data-genui-error]')).toBeNull()
    expect(screen.getByText('重试成功')).not.toBeNull()
  })

  it('renders localized English fallback and retry button when locale is en', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    setLocale('en')
    render(
      <ErrorBoundary compact>
        <Boom message="bad datum" />
      </ErrorBoundary>,
    )
    const alert = document.querySelector('[data-genui-error="node"]')
    expect(alert?.textContent).toContain('This component failed to render')
    expect(alert?.textContent).toContain('bad datum')
    expect(alert?.querySelector('[data-genui-error-retry]')?.textContent).toBe('Retry')
  })
})

describe('GenuiBlock top-level node isolation', () => {
  it('isolates a single crashing top-level node while keeping healthy siblings and form state intact', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const realRenderNode = renderNodeModule.renderNode
    let crashBad = false
    vi.spyOn(renderNodeModule, 'renderNode').mockImplementation((node, key, onAction, depth, answers, path) => {
      if (crashBad && node.type === 'text' && node.content.startsWith('BAD_NODE')) {
        throw new Error('node render exploded')
      }
      return realRenderNode(node, key, onAction, depth, answers, path)
    })

    const spec = {
      title: '混合卡片',
      items: [
        { type: 'input', id: 'author', label: '作者' },
        { type: 'text', content: 'BAD_NODE' },
        { type: 'text', content: '健康尾部内容' },
      ],
    }

    const view = render(<GenuiBlock spec={spec as never} />)
    const input = screen.getByRole('textbox', { name: '作者' }) as HTMLInputElement
    fireEvent.change(input, { target: { value: '林徽因' } })
    expect(input.value).toBe('林徽因')

    // Trigger a render crash in item[1] only (with a spec update so memo re-renders).
    crashBad = true
    view.rerender(<GenuiBlock spec={{
      ...spec,
      items: [
        spec.items[0],
        { type: 'text', content: 'BAD_NODE_UPDATED' },
        spec.items[2],
      ],
    } as never} />)

    // Root container and healthy siblings remain mounted with form state intact.
    expect(document.querySelector('[data-genui]')).not.toBeNull()
    expect(screen.getByRole('textbox', { name: '作者' })).toBe(input)
    expect(input.value).toBe('林徽因')
    expect(screen.getByText('健康尾部内容')).not.toBeNull()
    const nodeAlert = document.querySelector('[data-genui-error="node"]')
    expect(nodeAlert).not.toBeNull()
    expect(nodeAlert?.textContent).toContain('组件（text）渲染失败')
    expect(nodeAlert?.textContent).toContain('node render exploded')

    // Manual retry recovers only the isolated slot.
    crashBad = false
    fireEvent.click(nodeAlert!.querySelector('[data-genui-error-retry]')!)
    expect(document.querySelector('[data-genui-error]')).toBeNull()
    expect(screen.getByText('BAD_NODE_UPDATED')).not.toBeNull()
    expect(input.value).toBe('林徽因')
  })

  it('excludes stale values from a crashed top-level input node when submitting', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const realRenderNode = renderNodeModule.renderNode
    let crashNode = true
    vi.spyOn(renderNodeModule, 'renderNode').mockImplementation((node, key, onAction, depth, answers, path) => {
      if (crashNode && node.type === 'input' && node.id === 'brokenField') {
        throw new Error('broken input render')
      }
      return realRenderNode(node, key, onAction, depth, answers, path)
    })

    const onAction = vi.fn()
    const spec = {
      items: [
        { type: 'input', id: 'goodField', label: '正常字段' },
        { type: 'input', id: 'brokenField', label: '异常字段' },
        { type: 'submit', label: '提交', action: 'send' },
      ],
    }

    render(
      <GenuiActionContext.Provider value={onAction}>
        <GenuiBlock
          spec={spec as never}
          initialState={{ fields: { goodField: '有效值', brokenField: '残留旧值' } }}
        />
      </GenuiActionContext.Provider>,
    )

    // The broken input degraded to a compact node alert; goodField is still visible.
    expect(document.querySelector('[data-genui-error="node"]')).not.toBeNull()
    expect((screen.getByRole('textbox', { name: '正常字段' }) as HTMLInputElement).value).toBe('有效值')

    // Submitting must NOT include brokenField's stale invisible value, and must not
    // count brokenField in total/answered.
    fireEvent.click(screen.getByRole('button', { name: '提交' }))
    expect(onAction).toHaveBeenCalledTimes(1)
    expect(onAction).toHaveBeenCalledWith('send', {
      type: 'submit',
      answers: {},
      fields: { goodField: '有效值' },
      total: 1,
      answered: 1,
    })

    // Once the crashed node recovers via Retry, its value becomes visible and submittable again.
    crashNode = false
    fireEvent.click(document.querySelector('[data-genui-error-retry]')!)
    expect(document.querySelector('[data-genui-error]')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '提交' }))
    expect(onAction).toHaveBeenLastCalledWith('send', {
      type: 'submit',
      answers: {},
      fields: { goodField: '有效值', brokenField: '残留旧值' },
      total: 2,
      answered: 2,
    })
  })
})

describe('Outer ErrorBoundary auto-reset in fence and panel', () => {
  it('recovers an inline fence after a streaming frame crashes when the settled frame arrives', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const realRenderNode = renderNodeModule.renderNode
    // Simulate a whole-block crash (above node boundaries) on frame 1 by throwing
    // inside renderNode for a specific marker, or verify outer boundary recovery
    // when GenuiBlock itself throws. Here we simulate outer ErrorBoundary catching
    // a frame-1 crash and resetting on frame-2 with the same ErrorBoundary key.
    let failFrame1 = true
    vi.spyOn(renderNodeModule, 'renderNode').mockImplementation((node, key, onAction, depth, answers, path) => {
      if (failFrame1 && node.type === 'text' && node.content === 'STREAM_BAD') {
        throw new Error('streaming frame exploded')
      }
      return realRenderNode(node, key, onAction, depth, answers, path)
    })

    const frame1 = JSON.stringify({ items: [{ type: 'text', content: 'STREAM_BAD' }] })
    const frame2 = JSON.stringify({ items: [{ type: 'text', content: 'SETTLED_OK' }] })
    const source = { id: 'assistant:1:fence:0', order: [1, 0, 0] as const }

    const view = render(
      <>{renderGenuiFence(frame1, 0, { sessionId: 'sess-stream', streamed: true })}</>,
    )
    expect(document.querySelector('[data-genui-error]')).not.toBeNull()

    failFrame1 = false
    view.rerender(
      <>{renderGenuiFence(frame2, 0, { sessionId: 'sess-stream', source })}</>,
    )
    expect(document.querySelector('[data-genui-error]')).toBeNull()
    expect(screen.getByText('SETTLED_OK')).not.toBeNull()
  })

  it('recovers the session panel when a new replace or append spec arrives after a crash', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const sessionId = 'panel-recovery-session'
    clearSessionPanel(sessionId)

    const realRenderNode = renderNodeModule.renderNode
    let crashFirst = true
    vi.spyOn(renderNodeModule, 'renderNode').mockImplementation((node, key, onAction, depth, answers, path) => {
      if (crashFirst && node.type === 'text' && node.content === 'PANEL_BAD') {
        throw new Error('panel render failed')
      }
      return realRenderNode(node, key, onAction, depth, answers, path)
    })

    applyPanelOperation(sessionId, {
      sourceId: 'panel:1',
      order: [1, 0, 0],
      mode: 'replace',
      spec: { title: '面板', items: [{ type: 'text', content: 'PANEL_BAD' }] },
    })
    requestPanelExpand(sessionId)

    render(
      <GenuiPanel
        sessionId={sessionId}
        sendGenuiAction={() => {}}
        insertTemplate={() => {}}
      />,
    )
    expect(document.querySelector('[data-genui-error]')).not.toBeNull()

    // Receive a valid replace update -> panel recovers automatically.
    crashFirst = false
    act(() => {
      applyPanelOperation(sessionId, {
        sourceId: 'panel:2',
        order: [2, 0, 0],
        mode: 'replace',
        spec: { title: '面板已恢复', items: [{ type: 'text', content: 'PANEL_RECOVERED' }] },
      })
    })
    expect(document.querySelector('[data-genui-error]')).toBeNull()
    expect(screen.getByText('PANEL_RECOVERED')).not.toBeNull()

    // Subsequent append also renders cleanly.
    act(() => {
      applyPanelOperation(sessionId, {
        sourceId: 'panel:3',
        order: [3, 0, 0],
        mode: 'append',
        spec: { items: [{ type: 'text', content: 'PANEL_APPENDED' }] },
      })
    })
    expect(screen.getByText('PANEL_APPENDED')).not.toBeNull()

    clearSessionPanel(sessionId)
  })
})
