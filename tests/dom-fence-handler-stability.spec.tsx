// @vitest-environment jsdom
// dom-fence Mount handler stability: equivalent streaming chunks must keep the
// same GenuiActionContext handler reference so GenuiBlock's React.memo barrier
// is not bypassed, and action dispatch must remain functional across streaming
// updates and container rebuilds.
import { fireEvent, waitFor } from '@testing-library/react'
import { createRoot } from 'react-dom/client'
import { isValidElement, type ReactElement, type ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import { GenuiActionContext, type GenuiActionHandler } from '../src/client/action-context.ts'
import { installDomFenceRenderer, setDomRootFactory } from '../src/client/dom-fence.tsx'

afterEach(() => {
  setDomRootFactory(createRoot)
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

function makeCtx(sessionId: string): Context {
  return {
    sessions: {
      list: { getSnapshot: () => ({ ids: [sessionId] }) },
      retainInfo: (id: string) => ({ getSnapshot: () => ({ retainedBy: id === sessionId ? { mainView: 1 } : {} }) }),
    },
  } as unknown as Context
}

function makeStreamingFence(raw: string): { row: HTMLDivElement; code: HTMLElement; block: HTMLDivElement } {
  const row = document.createElement('div')
  row.setAttribute('data-chat-anchor-key', 'turn-1')
  row.setAttribute('data-chat-flow-kind', 'assistant-step')
  row.setAttribute('data-streaming', 'true')
  const block = document.createElement('div')
  block.className = 'md-code-block'
  const banner = document.createElement('div')
  const label = document.createElement('div')
  label.textContent = 'dsh-ui'
  banner.appendChild(label)
  const pre = document.createElement('pre')
  const code = document.createElement('code')
  code.textContent = raw
  pre.appendChild(code)
  block.appendChild(banner)
  block.appendChild(pre)
  row.appendChild(block)
  document.body.appendChild(row)
  return { row, code, block }
}

function findActionHandler(node: ReactNode): GenuiActionHandler | undefined {
  if (!isValidElement(node)) return undefined
  const el = node as ReactElement<{ value?: unknown; children?: ReactNode }>
  if (el.type === GenuiActionContext.Provider && typeof el.props.value === 'function') {
    return el.props.value as GenuiActionHandler
  }
  return findActionHandler(el.props.children)
}

describe('dom-fence stable action handler reference', () => {
  it('reuses the exact same handler reference across streaming updates and container rebuilds', async () => {
    const capturedHandlers: GenuiActionHandler[] = []
    const sendAction = vi.fn()

    setDomRootFactory((container) => {
      const real = createRoot(container)
      return {
        render(children: ReactNode) {
          const h = findActionHandler(children)
          if (h !== undefined) capturedHandlers.push(h)
          real.render(children)
        },
        unmount() { real.unmount() },
      }
    })

    const specA = '{"items":[{"type":"button","label":"刷新","action":"refresh"}]}'
    const { code, block } = makeStreamingFence(specA)
    const dispose = installDomFenceRenderer(makeCtx('sess-1'), sendAction)

    try {
      await waitFor(() => expect(capturedHandlers.length).toBeGreaterThanOrEqual(1))
      await waitFor(() => expect(block.nextElementSibling?.querySelector('button')).not.toBeNull())
      const firstHandler = capturedHandlers[0]!

      // Whitespace can skip React entirely. Change the label to exercise actual updates.
      code.textContent = specA.replace('刷新', '更新')
      await waitFor(() => expect(capturedHandlers.length).toBeGreaterThanOrEqual(2))
      code.textContent = specA
      await waitFor(() => expect(capturedHandlers.length).toBeGreaterThanOrEqual(3))

      for (const h of capturedHandlers) {
        expect(h).toBe(firstHandler)
      }

      // Simulate host wiping container contents -> rebuild must still reuse the same handler
      const container = block.nextElementSibling as HTMLElement
      container.innerHTML = ''
      code.textContent = `${specA}   `
      await waitFor(() => expect(block.nextElementSibling?.querySelector('button')).not.toBeNull())

      for (const h of capturedHandlers) {
        expect(h).toBe(firstHandler)
      }

      // Clicking the button after streaming + rebuild still dispatches correctly
      const btn = block.nextElementSibling!.querySelector('button') as HTMLButtonElement
      fireEvent.click(btn)
      expect(sendAction).toHaveBeenCalledWith('sess-1', 'refresh', expect.anything())
    } finally {
      dispose()
    }
  })
})
