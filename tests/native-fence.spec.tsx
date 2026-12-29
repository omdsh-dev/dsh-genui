// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ComponentType, ReactNode } from 'react'
import type { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { apply } from '../src/client/index.tsx'
import { hostFenceIndexOf, installDomFenceRenderer } from '../src/client/dom-fence.tsx'
import {
  createNativeFenceGate,
  NATIVE_FENCE_SLOT,
  NativeGenuiFence,
  NativeSvgFence,
  type NativeFenceInjected,
  type NativeFenceProps,
} from '../src/client/native-fence.tsx'
import { clearSessionPanel, getPanelSpec } from '../src/client/panel-store.ts'

const FORM_SPEC = JSON.stringify({
  title: '表单',
  items: [
    { type: 'input', id: 'answer', label: '答案' },
    { type: 'submit', label: '提交', action: 'reply' },
  ],
})
const TEXT_SPEC = JSON.stringify({ title: '概览', items: [{ type: 'text', content: '原生槽位渲染成功' }] })
const PANEL_SPEC = JSON.stringify({ panel: true, title: '主面板', items: [{ type: 'text', content: '面板内容' }] })
const SVG_RAW = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 50"><text x="2" y="20">架构图</text></svg>'

interface RegisteredHocEntry {
  readonly key: string
  readonly id: string
  readonly inject?: (sessionId: SessionId) => NativeFenceInjected
  readonly Component: ComponentType<NativeFenceProps>
}

interface MockHost {
  ctx: Context
  sends: Map<string, ReturnType<typeof vi.fn>>
  entries: Map<string, RegisteredHocEntry>
  declareNativeFenceSlot: () => () => void
}

function createMockHost(options: {
  declareNativeSlot?: boolean
  sessions?: Record<string, { origin?: string; mainView?: boolean }>
} = {}): MockHost {
  const sessions = options.sessions ?? {
    'main-1': { mainView: true },
    'side-a': { origin: 'side' },
    'side-b': { origin: 'side' },
  }
  const sends = new Map<string, ReturnType<typeof vi.fn>>()
  for (const id of Object.keys(sessions)) {
    sends.set(id, vi.fn(async () => {}))
  }

  let declared = options.declareNativeSlot === true
  const waiters = new Set<() => (() => void) | Iterable<() => void>>()
  const activeDisposers = new Map<() => (() => void) | Iterable<() => void>, () => void>()
  const entries = new Map<string, RegisteredHocEntry>()

  const runWaiter = (cb: () => (() => void) | Iterable<() => void>) => {
    const res = cb()
    if (typeof res === 'function') {
      activeDisposers.set(cb, res)
    } else {
      const fns = Array.from(res)
      activeDisposers.set(cb, () => {
        for (let i = fns.length - 1; i >= 0; i -= 1) fns[i]!()
      })
    }
  }

  const declareNativeFenceSlot = () => {
    if (!declared) {
      declared = true
      for (const cb of waiters) runWaiter(cb)
    }
    return () => {
      if (!declared) return
      declared = false
      for (const [cb, dispose] of activeDisposers) {
        activeDisposers.delete(cb)
        dispose()
      }
    }
  }

  const ctx = {
    get: () => undefined,
    inject: () => {},
    slots: {
      inject: (key: string, cb: () => (() => void) | Iterable<() => void>) => {
        if (key !== NATIVE_FENCE_SLOT) return () => {}
        waiters.add(cb)
        if (declared) runWaiter(cb)
        return () => {
          waiters.delete(cb)
          const dispose = activeDisposers.get(cb)
          if (dispose !== undefined) {
            activeDisposers.delete(cb)
            dispose()
          }
        }
      },
      register: (
        opts: { name: string; key?: string; id?: string; inject?: (sessionId: SessionId) => NativeFenceInjected },
        Component: ComponentType<NativeFenceProps>,
      ) => {
        if (opts.name === NATIVE_FENCE_SLOT) {
          if (opts.id === undefined) {
            throw new Error(`hoc slot "${opts.name}" requires options.id`)
          }
          if (opts.key !== undefined) {
            const entry: RegisteredHocEntry = { key: opts.key, id: opts.id, inject: opts.inject, Component }
            entries.set(opts.key, entry)
            return () => {
              if (entries.get(opts.key!) === entry) entries.delete(opts.key!)
            }
          }
        }
        return () => {}
      },
    },
    sessions: {
      list: {
        getSnapshot: () => ({
          ids: Object.keys(sessions),
          byId: Object.fromEntries(Object.entries(sessions).map(([id, meta]) => [id, { id, ...meta }])),
          phase: 'ready',
          projectionsBySession: {},
        }),
        subscribe: () => () => {},
      },
      retainInfo: (id: string) => ({
        getSnapshot: () => ({ retainedBy: sessions[id]?.mainView ? { mainView: 1 } : {} }),
      }),
      scope: (id: string) => ({
        get: (name: string) => (name === 'conversation' ? { send: sends.get(id) } : undefined),
      }),
    },
  } as unknown as Context

  return { ctx, sends, entries, declareNativeFenceSlot }
}

function stockCodeBlock(raw: string, lang: string): HTMLElement {
  const block = document.createElement('div')
  block.className = 'md-code-block'
  const banner = document.createElement('div')
  const label = document.createElement('div')
  label.textContent = lang
  banner.appendChild(label)
  const pre = document.createElement('pre')
  const code = document.createElement('code')
  code.textContent = raw
  pre.appendChild(code)
  block.append(banner, pre)
  return block
}

function DefaultFenceCodeBlock({ code, lang }: { code: string; lang: string }): ReactNode {
  return (
    <div className="md-code-block" data-testid={`host-code-${lang}`}>
      <div><div>{lang}</div></div>
      <pre><code>{code}</code></pre>
    </div>
  )
}

const disposers: Array<() => void> = []

beforeEach(() => {
  localStorage.clear()
  clearSessionPanel('main-1')
  clearSessionPanel('side-a')
  clearSessionPanel('side-b')
})

afterEach(async () => {
  await act(async () => {
    for (const dispose of disposers.splice(0)) dispose()
  })
  cleanup()
  document.body.replaceChildren()
  vi.restoreAllMocks()
})

describe('DSH 0.3.0+ 原生 fence HOC 槽位双轨演进与官方 Sidechat', () => {
  it('在 0.3.0+ 宿主探测并注册 dsh-ui 与 svg HOC 层，并输出激活日志', async () => {
    const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => {})
    const host = createMockHost({ declareNativeSlot: true })
    await act(async () => {
      disposers.push(apply(host.ctx))
    })

    expect(host.entries.has('dsh-ui')).toBe(true)
    expect(host.entries.has('svg')).toBe(true)
    expect(infoSpy).toHaveBeenCalledWith(expect.stringContaining(`native fence slot active: ${NATIVE_FENCE_SLOT}`))
    expect(infoSpy).toHaveBeenCalledWith('[genui] client active; fence-channel=native')
  })

  it('在 0.2.x 宿主未声明槽位时静默等待不抛错，并回退 dom-fence.tsx 渲染', async () => {
    const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => {})
    const host = createMockHost({ declareNativeSlot: false })

    const row = document.createElement('div')
    row.setAttribute('data-chat-anchor-key', '14:assistant-step1:0')
    row.setAttribute('data-chat-flow-kind', 'assistant-step')
    row.appendChild(stockCodeBlock(TEXT_SPEC, 'dsh-ui'))
    document.body.appendChild(row)

    await act(async () => {
      disposers.push(apply(host.ctx))
      await new Promise(resolve => setTimeout(resolve, 40))
    })

    expect(host.entries.size).toBe(0)
    expect(infoSpy).toHaveBeenCalledWith('[genui] client active; fence-channel=dom')
    expect(row.querySelector('.genui-dom-fence')).not.toBeNull()
    expect(row.textContent).toContain('原生槽位渲染成功')
  })

  it('支持流式部分解析、首个节点完成前展示占位、以及流式结束后绑定稳定状态键', () => {
    const host = createMockHost({ declareNativeSlot: true })
    disposers.push(apply(host.ctx))
    const entry = host.entries.get('dsh-ui')!
    const injected = entry.inject!('main-1' as SessionId)

    // 1. 流式时不闪现原始 JSON
    const partialIncomplete = '{"title":"流式卡片","items":[{"type":"text","content":'
    const { container, rerender, queryByTestId, queryByRole } = render(
      <div data-chat-anchor-key="14:assistant-step2:0" data-chat-flow-kind="assistant-step">
        <entry.Component lang="dsh-ui" code={partialIncomplete} streaming={true} {...injected}>
          <DefaultFenceCodeBlock lang="dsh-ui" code={partialIncomplete} />
        </entry.Component>
      </div>,
    )
    expect(queryByTestId('host-code-dsh-ui')).toBeNull()
    expect(container.querySelector('[class*="skeleton"]')).not.toBeNull()
    expect(queryByRole('alert')).toBeNull()
    expect(container.querySelector('[data-genui-native-fence]')).not.toBeNull()

    // 2. 流式阶段已有闭合组件时增量渲染
    const partialCompleteItem = '{"title":"流式卡片","items":[{"type":"text","content":"第一段"},{"type":"text","content":'
    rerender(
      <div data-chat-anchor-key="14:assistant-step2:0" data-chat-flow-kind="assistant-step">
        <entry.Component lang="dsh-ui" code={partialCompleteItem} streaming={true} {...injected}>
          <DefaultFenceCodeBlock lang="dsh-ui" code={partialCompleteItem} />
        </entry.Component>
      </div>,
    )
    expect(container.textContent).toContain('第一段')
    expect(container.querySelector('[data-testid="host-code-dsh-ui"]')).toBeNull()

    // 3. 稳定态绑定稳定 sourceId，持久化表单状态
    rerender(
      <div data-chat-anchor-key="14:assistant-step2:0" data-chat-flow-kind="assistant-step">
        <entry.Component lang="dsh-ui" code={FORM_SPEC} streaming={false} {...injected}>
          <DefaultFenceCodeBlock lang="dsh-ui" code={FORM_SPEC} />
        </entry.Component>
      </div>,
    )
    const input = within(container).getByRole('textbox') as HTMLInputElement
    fireEvent.change(input, { target: { value: '已保存的值' } })
    expect(input.value).toBe('已保存的值')
  })

  it('稳定态损坏 JSON 保留宿主 children 并在上方展示 FenceDiagnostic，且无 .genui-dom-fence 重复容器', async () => {
    const host = createMockHost({ declareNativeSlot: true })
    await act(async () => {
      disposers.push(apply(host.ctx))
    })
    const entry = host.entries.get('dsh-ui')!
    const injected = entry.inject!('main-1' as SessionId)
    const broken = '{"items":[{"type":"text","content":'

    const { container, getByRole, getByTestId } = render(
      <div data-chat-anchor-key="14:assistant-step3:0" data-chat-flow-kind="assistant-step">
        <entry.Component lang="dsh-ui" code={broken} streaming={false} {...injected}>
          <DefaultFenceCodeBlock lang="dsh-ui" code={broken} />
        </entry.Component>
      </div>,
    )

    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 40))
    })

    const alert = getByRole('alert')
    const codeBlock = getByTestId('host-code-dsh-ui')
    expect(alert.compareDocumentPosition(codeBlock) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(container.querySelector('.genui-dom-fence')).toBeNull()
    expect(container.querySelector('.genui-dom-fence-diagnostic')).toBeNull()
  })

  it('原生 svg HOC 直接消费 streaming 信号并提供预览/源码切换', () => {
    const host = createMockHost({ declareNativeSlot: true })
    disposers.push(apply(host.ctx))
    const entry = host.entries.get('svg')!
    const injected = entry.inject!('main-1' as SessionId)

    const { rerender, getByTestId, queryByRole, getByRole, container } = render(
      <entry.Component lang="svg" code="<svg" streaming={true} {...injected}>
        <DefaultFenceCodeBlock lang="svg" code="<svg" />
      </entry.Component>,
    )
    expect(getByTestId('host-code-svg')).not.toBeNull()
    expect(queryByRole('img')).toBeNull()

    rerender(
      <entry.Component lang="svg" code={SVG_RAW} streaming={false} {...injected}>
        <DefaultFenceCodeBlock lang="svg" code={SVG_RAW} />
      </entry.Component>,
    )
    expect(getByRole('img')).not.toBeNull()
    expect(container.querySelector('[data-genui-native-fence]')).not.toBeNull()

    fireEvent.click(getByRole('button', { name: '源码', exact: true }))
    expect(getByTestId('host-code-svg')).not.toBeNull()

    fireEvent.click(getByRole('button', { name: '预览', exact: true }))
    expect(getByRole('img')).not.toBeNull()
  })

  it('官方 Sidechat 动作准确路由到对应子会话、隔离表单状态，并跳过 panel:true 发布', () => {
    const host = createMockHost({ declareNativeSlot: true })
    disposers.push(apply(host.ctx))
    const entry = host.entries.get('dsh-ui')!
    const mainInjected = entry.inject!('main-1' as SessionId)
    const sideAInjected = entry.inject!('side-a' as SessionId)
    const sideBInjected = entry.inject!('side-b' as SessionId)

    expect(mainInjected.isSidechat).toBe(false)
    expect(sideAInjected.isSidechat).toBe(true)
    expect(sideBInjected.isSidechat).toBe(true)

    const { getByTestId } = render(
      <div>
        <div data-testid="main-view" data-chat-anchor-key="14:assistant-step1:0">
          <entry.Component lang="dsh-ui" code={FORM_SPEC} streaming={false} {...mainInjected}>
            <DefaultFenceCodeBlock lang="dsh-ui" code={FORM_SPEC} />
          </entry.Component>
        </div>
        <div data-testid="side-a-view" data-sidechat="" data-sidebar-chat="" data-chat-anchor-key="14:assistant-step1:0">
          <entry.Component lang="dsh-ui" code={FORM_SPEC} streaming={false} {...sideAInjected}>
            <DefaultFenceCodeBlock lang="dsh-ui" code={FORM_SPEC} />
          </entry.Component>
          <entry.Component lang="dsh-ui" code={PANEL_SPEC} streaming={false} {...sideAInjected}>
            <DefaultFenceCodeBlock lang="dsh-ui" code={PANEL_SPEC} />
          </entry.Component>
        </div>
        <div data-testid="side-b-view" data-sidechat="" data-sidebar-chat="" data-chat-anchor-key="14:assistant-step1:0">
          <entry.Component lang="dsh-ui" code={FORM_SPEC} streaming={false} {...sideBInjected}>
            <DefaultFenceCodeBlock lang="dsh-ui" code={FORM_SPEC} />
          </entry.Component>
        </div>
      </div>,
    )

    // 三个会话使用相同的 anchorKey 与表单 spec，输入状态互不串扰
    const mainInput = within(getByTestId('main-view')).getByRole('textbox') as HTMLInputElement
    const sideAInput = within(getByTestId('side-a-view')).getByRole('textbox') as HTMLInputElement
    const sideBInput = within(getByTestId('side-b-view')).getByRole('textbox') as HTMLInputElement

    fireEvent.change(mainInput, { target: { value: 'main-val' } })
    fireEvent.change(sideAInput, { target: { value: 'side-a-val' } })
    fireEvent.change(sideBInput, { target: { value: 'side-b-val' } })

    expect(mainInput.value).toBe('main-val')
    expect(sideAInput.value).toBe('side-a-val')
    expect(sideBInput.value).toBe('side-b-val')

    // 在 Sidechat A 提交仅写入 side-a 的 conversation.send，不污染主会话或 side-b
    fireEvent.click(within(getByTestId('side-a-view')).getByRole('button', { name: '提交' }))
    expect(host.sends.get('side-a')).toHaveBeenCalledTimes(1)
    expect(host.sends.get('side-a')!.mock.calls[0]![0]).toContain('side-a-val')
    expect(host.sends.get('main-1')).not.toHaveBeenCalled()
    expect(host.sends.get('side-b')).not.toHaveBeenCalled()

    // Sidechat 内的 panel:true 围栏保留原始代码块，不向任何会话面板静默发布
    expect(within(getByTestId('side-a-view')).getByTestId('host-code-dsh-ui')).not.toBeNull()
    expect(getPanelSpec('main-1')).toBeNull()
    expect(getPanelSpec('side-a')).toBeNull()
  })

  it('主会话中的 panel:true 围栏在原生 HOC 稳定态正常发布到 panel-store', () => {
    const host = createMockHost({ declareNativeSlot: true })
    disposers.push(apply(host.ctx))
    const entry = host.entries.get('dsh-ui')!
    const mainInjected = entry.inject!('main-1' as SessionId)

    render(
      <div data-chat-anchor-key="14:assistant-step4:0" data-chat-flow-kind="assistant-step">
        <entry.Component lang="dsh-ui" code={PANEL_SPEC} streaming={false} {...mainInjected}>
          <DefaultFenceCodeBlock lang="dsh-ui" code={PANEL_SPEC} />
        </entry.Component>
      </div>,
    )

    expect(getPanelSpec('main-1')?.title).toBe('主面板')
  })

  it('双层防重渲染：原生槽位激活时 dom-fence 暂停 [data-chat-flow] 内普通代码块扫描但保留遗留标签与外部投影；且 [data-genui-native-fence] 永远被排除', async () => {
    const host = createMockHost({ declareNativeSlot: false })
    const gate = createNativeFenceGate(true)

    const chatFlow = document.createElement('div')
    chatFlow.setAttribute('data-chat-flow', '')
    const row = document.createElement('div')
    row.setAttribute('data-chat-anchor-key', '14:assistant-step5:0')
    row.setAttribute('data-chat-flow-kind', 'assistant-step')
    const ordinaryBlock = stockCodeBlock(TEXT_SPEC, 'dsh-ui')
    const legacyTag = document.createElement('span')
    legacyTag.textContent = `<dsh-ui>${TEXT_SPEC}</dsh-ui>`
    const nativeWrapper = document.createElement('div')
    nativeWrapper.setAttribute('data-genui-native-fence', '')
    const nativeInnerBlock = stockCodeBlock(TEXT_SPEC, 'dsh-ui')
    nativeWrapper.appendChild(nativeInnerBlock)
    row.append(ordinaryBlock, legacyTag, nativeWrapper)
    chatFlow.appendChild(row)

    const externalHost = document.createElement('section')
    const externalBlock = stockCodeBlock(TEXT_SPEC, 'dsh-ui')
    externalHost.appendChild(externalBlock)
    document.body.append(chatFlow, externalHost)

    // hostFenceIndexOf 排除 [data-genui-native-fence] 内的代码块
    expect(hostFenceIndexOf(row, ordinaryBlock)).toBe(0)
    expect(hostFenceIndexOf(row, nativeInnerBlock)).toBe(-1)

    await act(async () => {
      disposers.push(installDomFenceRenderer(host.ctx, vi.fn(), undefined, gate))
      await new Promise(resolve => setTimeout(resolve, 40))
    })

    // 激活态下：[data-chat-flow] 内普通代码块不被 dom-fence 接管；遗留 <dsh-ui> 标签文本与外部投影仍正常接管
    expect(ordinaryBlock.hasAttribute('data-genui-rendered')).toBe(false)
    expect(legacyTag.hasAttribute('data-genui-rendered')).toBe(true)
    expect(externalBlock.hasAttribute('data-genui-rendered')).toBe(true)
    expect(nativeInnerBlock.hasAttribute('data-genui-rendered')).toBe(false)

    // 模拟槽位折叠（gate 切回 false）：dom-fence 恢复接管 [data-chat-flow] 普通代码块，但仍绝不接管 [data-genui-native-fence] 内部块
    await act(async () => {
      gate.setActive(false)
      await new Promise(resolve => setTimeout(resolve, 40))
    })
    expect(ordinaryBlock.hasAttribute('data-genui-rendered')).toBe(true)
    expect(nativeInnerBlock.hasAttribute('data-genui-rendered')).toBe(false)

    // 模拟槽位延迟声明/重新激活（gate 切回 true）：卸载 [data-chat-flow] 普通代码块 DOM mount，保留遗留标签与外部投影 mount
    await act(async () => {
      gate.setActive(true)
      await new Promise(resolve => setTimeout(resolve, 40))
    })
    expect(ordinaryBlock.hasAttribute('data-genui-rendered')).toBe(false)
    expect(legacyTag.hasAttribute('data-genui-rendered')).toBe(true)
    expect(externalBlock.hasAttribute('data-genui-rendered')).toBe(true)
  })

  it('缺失 [data-chat-anchor-key] 时稳定态回退内容哈希 sourceId，并支持 NativeGenuiFence / NativeSvgFence 独立渲染', () => {
    const send = vi.fn()
    const injected: NativeFenceInjected = {
      sessionId: 'main-1' as SessionId,
      isSidechat: false,
      sendGenuiAction: send,
      fileLinkContext: {
        ctx: createMockHost().ctx as unknown as NativeFenceInjected['fileLinkContext']['ctx'],
        availability: { subscribe: () => () => {}, getSnapshot: () => false },
      },
    }

    const { container, getByRole } = render(
      <div>
        <NativeGenuiFence lang="dsh-ui" code={FORM_SPEC} streaming={false} {...injected}>
          <DefaultFenceCodeBlock lang="dsh-ui" code={FORM_SPEC} />
        </NativeGenuiFence>
        <NativeSvgFence lang="svg" code={SVG_RAW} streaming={false} {...injected}>
          <DefaultFenceCodeBlock lang="svg" code={SVG_RAW} />
        </NativeSvgFence>
      </div>,
    )

    expect(container.querySelectorAll('[data-genui-native-fence]')).toHaveLength(2)
    fireEvent.change(getByRole('textbox'), { target: { value: 'fallback-hash' } })
    fireEvent.click(getByRole('button', { name: '提交' }))
    expect(send).toHaveBeenCalledTimes(1)
    expect(getByRole('img')).not.toBeNull()
  })
})

it('keeps an unanchored native draft while more tokens arrive and when the reply settles', () => {
  const host = createMockHost({ declareNativeSlot: true })
  disposers.push(apply(host.ctx))
  const injected = host.entries.get('dsh-ui')!.inject!('main-1' as SessionId)
  const prefix = '{"items":[{"type":"input","id":"city","label":"城市"},'
  const node = (raw: string, streaming: boolean) => (
    <NativeGenuiFence lang="dsh-ui" code={raw} streaming={streaming} {...injected}>
      <pre data-testid="source">{raw}</pre>
    </NativeGenuiFence>
  )
  const view = render(node(prefix, true))
  const original = view.getByRole('textbox') as HTMLInputElement
  fireEvent.change(original, { target: { value: '上海' } })
  view.rerender(node(prefix + '{"type":"text","content":', true))
  expect(view.getByRole('textbox')).toBe(original)
  view.rerender(node(prefix + '{"type":"text","content":"已生成"}]}', false))
  expect(view.getByRole('textbox')).toBe(original)
  expect(original.value).toBe('上海')
  expect(view.queryByTestId('source')).toBeNull()
})

describe('NativeGenuiFence 流式身份解耦与重型引擎预拉取', () => {
  function makeInjected(overrides: Partial<NativeFenceInjected> = {}): NativeFenceInjected {
    return {
      sessionId: 'main-1' as SessionId,
      isSidechat: false,
      sendGenuiAction: vi.fn(),
      fileLinkContext: {
        ctx: createMockHost().ctx as unknown as NativeFenceInjected['fileLinkContext']['ctx'],
        availability: { subscribe: () => () => {}, getSnapshot: () => false },
      },
      ...overrides,
    }
  }

  it('流式多块更新期间不重复触发 anchorRow 与整页 querySelectorAll，且在稳定态或前置围栏增删时刷新序号', () => {
    const anchorRow = document.createElement('div')
    anchorRow.setAttribute('data-chat-anchor-key', '14:assistant-step9:0')
    anchorRow.setAttribute('data-chat-flow-kind', 'assistant-step')
    document.body.appendChild(anchorRow)

    const injected = makeInjected()
    const { rerender, getByRole } = render(
      <NativeGenuiFence
        lang="dsh-ui"
        code={'{"items":[{"type":"input","id":"note","label":"备注"},'}
        streaming={true}
        {...injected}
        messageSeq={() => 1}
      />,
      { container: anchorRow },
    )

    const input = getByRole('textbox') as HTMLInputElement
    fireEvent.change(input, { target: { value: 'stream-keep' } })

    const rowQuerySpy = vi.spyOn(anchorRow, 'querySelectorAll')
    const docQuerySpy = vi.spyOn(document, 'querySelectorAll')

    // 连续 30 帧流式分片增长（且每次传入新 messageSeq 函数引用），不应触发同步 DOM 扫描
    let body = '{"items":[{"type":"input","id":"note","label":"备注"},{"type":"text","content":"'
    for (let i = 0; i < 30; i += 1) {
      body += `片${i}`
      rerender(
        <NativeGenuiFence
          lang="dsh-ui"
          code={body}
          streaming={true}
          {...injected}
          messageSeq={() => 1}
        />,
      )
    }

    expect(rowQuerySpy.mock.calls.filter(([sel]) => String(sel).includes('data-genui-native-fence'))).toHaveLength(0)
    expect(docQuerySpy.mock.calls.filter(([sel]) => String(sel).includes('data-chat-anchor-key'))).toHaveLength(0)
    expect(getByRole('textbox')).toBe(input)
    expect(input.value).toBe('stream-keep')

    // 前置动态插入新围栏时，后续围栏通过同作用域通知自动刷新序号
    rerender(
      <>
        <NativeGenuiFence key="first" lang="dsh-ui" code={TEXT_SPEC} streaming={false} {...injected} messageSeq={() => 1} />
        <NativeGenuiFence key="second" lang="dsh-ui" code={`${body}"}]}`} streaming={false} {...injected} messageSeq={() => 1} />
      </>,
    )
    expect(rowQuerySpy.mock.calls.filter(([sel]) => String(sel).includes('data-genui-native-fence')).length).toBeGreaterThan(0)
    expect(anchorRow.querySelectorAll('[data-genui-native-fence]')).toHaveLength(2)
  })

  it('在流式未闭合阶段为 mermaid 与 scene3d 注入预拉取链接，普通卡片为 0 条，并保持幂等与 saveData 跳过', () => {
    const injected = makeInjected()
    const prefetchLinks = () => Array.from(document.head.querySelectorAll<HTMLLinkElement>('link[rel="prefetch"]'))

    // 1. 普通卡片不注入预拉取链接
    const { rerender, unmount } = render(
      <NativeGenuiFence lang="dsh-ui" code={'{"items":[{"type":"text","content":"普通文本'} streaming={true} {...injected} />,
    )
    expect(prefetchLinks()).toHaveLength(0)

    // 2. 未闭合流式 mermaid 立即注入 1 条 mermaid.js 预拉取链接
    rerender(
      <NativeGenuiFence lang="dsh-ui" code={'{"items":[{"type":"mermaid","code":"graph TD; A-->'} streaming={true} {...injected} />,
    )
    expect(prefetchLinks()).toHaveLength(1)
    expect(prefetchLinks()[0]!.as).toBe('script')
    expect(prefetchLinks()[0]!.href).toContain('mermaid.js')

    // 3. 同一围栏继续流式增量更新保持幂等不重复注入
    rerender(
      <NativeGenuiFence lang="dsh-ui" code={'{"items":[{"type":"mermaid","code":"graph TD; A-->B; B-->C'} streaming={true} {...injected} />,
    )
    expect(prefetchLinks()).toHaveLength(1)

    // 4. 同一围栏后续出现 scene3d 时补发 three.js 预拉取链接
    rerender(
      <NativeGenuiFence
        lang="dsh-ui"
        code={'{"items":[{"type":"mermaid","code":"graph TD; A-->B"},{"type":"scene3d","objects":[{"kind":"box"'}
        streaming={true}
        {...injected}
      />,
    )
    expect(prefetchLinks()).toHaveLength(2)
    expect(prefetchLinks().map(l => l.href).some(h => h.includes('three.js'))).toBe(true)
    unmount()

    // 5. 开启 navigator.connection.saveData === true 时跳过注入
    for (const link of prefetchLinks()) link.remove()
    const originalConnection = Object.getOwnPropertyDescriptor(navigator, 'connection')
    Object.defineProperty(navigator, 'connection', {
      configurable: true,
      value: { saveData: true },
    })
    try {
      render(
        <NativeGenuiFence lang="dsh-ui" code={'{"items":[{"type":"scene3d","objects":['} streaming={true} {...injected} />,
      )
      expect(prefetchLinks()).toHaveLength(0)
    } finally {
      if (originalConnection) Object.defineProperty(navigator, 'connection', originalConnection)
      else delete (navigator as Navigator & { connection?: unknown }).connection
      for (const link of prefetchLinks()) link.remove()
    }
  })
})
