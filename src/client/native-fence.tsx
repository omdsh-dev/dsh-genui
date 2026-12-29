/**
 * DSH 0.3.0+ 原生 Markdown Fence HOC 槽位渲染管线（`conversation.chat.markdown.fence`）。
 *
 * 在支持 `conversation.chat.markdown.fence`（`kind: 'hoc'`、`scope: 'session'`）的宿主中，
 * 通过能力探测注册 `dsh-ui` 与 `svg` 两个 HOC 层，在同一 React 树内原生覆盖主对话与官方 Sidechat：
 * - 直接获得所属会话的 `sessionId`、原生 `streaming` 布尔信号与宿主默认 `children`（`FenceCodeBlock`）；
 * - 复用 `fence-render.tsx` 中的 `renderResolvedFenceNode` 与 `FenceDiagnostic`；
 * - 根节点统一标注 `data-genui-native-fence=""`，配合协调门控避免与 `dom-fence.tsx` 双渲染；
 * - 所有 0.3.0 槽位类型均在本地结构化声明，不引入对 `@deepseek-ai/dsh-client-ui-chat@0.3.0` 的硬依赖。
 */
import { useEffect, useId, useMemo, useLayoutEffect, useRef, useState, type ComponentType, type Key, type ReactNode } from 'react'
import type { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { CodeBlock } from '@deepseek-ai/dsh-client-ui-primitives'
import { inferSkeleton } from './streaming-shape.ts'
import { GenuiSkeleton } from './blocks/skeleton.tsx'
import { StreamingPartialScanner } from './parse-partial.ts'
import { hostMessageSeq } from './dom-fence.tsx'
import { GenuiActionContext, GenuiDraftContext, type GenuiDraftHandler, type GenuiActionHandler } from './action-context.ts'
import { detectPrefetchEnginesFromRaw, prefetchGenuiAsset, type PrefetchableEngine } from './asset-prefetch.ts'
import { SvgNode } from './blocks/svg.tsx'
import { FenceDiagnostic, renderResolvedFence, type GenuiFenceContext, type GenuiFenceSource } from './fence-render.tsx'
import { withFileLinkContext, type FileLinkAvailability, type FileLinkCordisContext } from './file-link-context.tsx'
import { useT } from './i18n/index.ts'
import { fingerprint } from './interaction-store.ts'
import { codeBlockLabels } from './primitive-labels.ts'
import css from './GenuiBlock.module.css'

/** 原生 HOC 围栏输出根节点的排除标记属性。 */
export const NATIVE_FENCE_ATTR = 'data-genui-native-fence'
/** 原生 HOC 围栏语言标记属性，用于行内同语言序号计算。 */
const NATIVE_LANG_ATTR = 'data-genui-native-lang'
/** 宿主原生 Markdown 围栏 HOC 槽位名（DSH 0.3.0+）。 */
export const NATIVE_FENCE_SLOT = 'conversation.chat.markdown.fence'
/** 与 `src/client/index.tsx` 保持一致的首次围栏挂载事件名。 */
const FENCE_MOUNTED_EVENT = 'genui:fence-mounted'

/** DSH 0.3.0+ `MarkdownDelegateFenceInfo` 的本地结构对齐接口。 */
export interface MarkdownDelegateFenceInfo {
  readonly lang: string
  readonly code: string
  readonly streaming: boolean
  readonly meta?: string
}

/** 槽位 `inject(sessionId)` 注入给原生 HOC 围栏组件的会话能力。 */
export interface NativeFenceInjected {
  readonly sessionId: SessionId
  readonly isSidechat: boolean
  readonly sendGenuiAction: GenuiActionHandler
  readonly onDraft?: GenuiDraftHandler
  readonly messageSeq?: (row: Element) => number | undefined
  readonly fileLinkContext: {
    readonly ctx: FileLinkCordisContext
    readonly availability: FileLinkAvailability
  }
}

/** 原生 `dsh-ui` / `svg` HOC 围栏组件收到的完整 Props。 */
export type NativeFenceProps = MarkdownDelegateFenceInfo & NativeFenceInjected & {
  readonly children?: ReactNode
}

/** 原生围栏通道与 `dom-fence.tsx` 之间的协同门控。 */
export interface NativeFenceGate {
  isActive(): boolean
  subscribe(listener: () => void): () => void
  setActive(next: boolean): void
}

/** 创建一个轻量的原生围栏激活状态门控。 */
export function createNativeFenceGate(initial = false): NativeFenceGate {
  let active = initial
  const listeners = new Set<() => void>()
  return {
    isActive: () => active,
    subscribe(listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    setActive(next) {
      if (active === next) return
      active = next
      for (const listener of listeners) listener()
    },
  }
}

/** 仅描述本模块用到的动态槽位注册面，兼容 DSH 0.2.x 与 0.3.0+ 类型。 */
interface DynamicFenceSlotRegistry {
  inject(key: string, callback: () => (() => void) | Iterable<() => void>): () => void
  register(
    options: {
      name: string
      key: string
      id: string
      inject?: (sessionId: SessionId) => NativeFenceInjected
    },
    component: ComponentType<NativeFenceProps>,
  ): () => void
}

interface ResolvedNativeIdentity {
  readonly key: string
  readonly source: GenuiFenceSource
  readonly domSidechat: boolean
}

/** 根据 DOM 宿主消息行与行内序号派生稳定身份；缺失锚点时回退内容稳定哈希。 */
function resolveNativeIdentity(root: HTMLElement, messageSeq: NativeFenceInjected['messageSeq']): ResolvedNativeIdentity {
  const domSidechat = root.closest('[data-sidechat], [data-sidebar-chat]') !== null
  const anchorRow = root.closest('[data-chat-anchor-key]')
  const anchorKey = anchorRow?.getAttribute('data-chat-anchor-key') ?? null
  const selector = `[${NATIVE_FENCE_ATTR}][${NATIVE_LANG_ATTR}="dsh-ui"]`

  if (anchorRow !== null && anchorKey !== null && anchorKey !== '') {
    const siblings = Array.from(anchorRow.querySelectorAll<HTMLElement>(selector))
    const index = siblings.indexOf(root)
    const ordinal = index >= 0 ? index + 1 : 1
    const id = `native:${anchorKey}:${ordinal}`
    return {
      key: id,
      source: { id, order: [messageSeq?.(anchorRow) ?? Array.from(root.ownerDocument.querySelectorAll('[data-chat-anchor-key]')).indexOf(anchorRow), 0, ordinal] as const },
      domSidechat,
    }
  }

  const scope: ParentNode = root.closest('[data-chat-flow-key], [data-chat-flow-kind]') ?? root.ownerDocument ?? document
  const siblings = Array.from(scope.querySelectorAll<HTMLElement>(selector))
  const index = siblings.indexOf(root)
  const ordinal = index >= 0 ? index + 1 : 1
  const id = `native:slot:${ordinal}`
  return {
    key: id,
    source: { id, order: [0, 0, ordinal] as const },
    domSidechat,
  }
}

const nativeScopeListeners = new WeakMap<ParentNode, Set<() => void>>()

function nativeScopeOf(root: HTMLElement): ParentNode {
  return root.closest('[data-chat-anchor-key]')
    ?? root.closest('[data-chat-flow-key], [data-chat-flow-kind]')
    ?? root.ownerDocument
    ?? document
}

function notifyNativeScope(scope: ParentNode, exclude?: () => void): void {
  const listeners = nativeScopeListeners.get(scope)
  if (listeners === undefined) return
  for (const listener of listeners) {
    if (listener !== exclude) listener()
  }
}

function sameIdentity(left: ResolvedNativeIdentity | null, right: ResolvedNativeIdentity): boolean {
  return left !== null
    && left.key === right.key
    && left.domSidechat === right.domSidechat
    && left.source.order[0] === right.source.order[0]
    && left.source.order[1] === right.source.order[1]
    && left.source.order[2] === right.source.order[2]
}

/**
 * 原生 `dsh-ui` HOC 围栏组件：
 * - 流式阶段支持部分解析渲染；未产出可用组件时显示占位内容；
 * - 稳定态派生基于 `[data-chat-anchor-key]` + 行内序号（缺失时回退稳定哈希）的 `sourceId`；
 * - 官方 Sidechat 内遇到 `panel:true` 时保留 `children`，不向主会话面板静默发布；
 * - 稳定态无法解析时在 `children` 上方渲染 `FenceDiagnostic`。
 */
export function NativeGenuiFence({
  code,
  streaming,
  children,
  sessionId,
  isSidechat,
  sendGenuiAction,
  onDraft,
  messageSeq,
  fileLinkContext,
}: NativeFenceProps) {
  const rootRef = useRef<HTMLDivElement | null>(null)
  const mountKey = useId()
  const scanner = useMemo(() => new StreamingPartialScanner(), [sessionId])
  const lastFrame = useRef<{ sessionId: SessionId; node: ReactNode } | null>(null)
  const streamedRef = useRef(streaming)
  if (streaming) streamedRef.current = true
  const mountedDispatchedRef = useRef(false)
  const messageSeqRef = useRef(messageSeq)
  messageSeqRef.current = messageSeq
  const scopeRef = useRef<ParentNode | null>(null)
  const [identity, setIdentity] = useState<ResolvedNativeIdentity | null>(null)

  const refreshIdentityRef = useRef<() => void>(() => {})
  refreshIdentityRef.current = () => {
    const root = rootRef.current
    if (root === null) return
    const next = resolveNativeIdentity(root, messageSeqRef.current)
    setIdentity(prev => (sameIdentity(prev, next) ? prev : next))
  }
  const scopeListenerRef = useRef<() => void>(() => {
    refreshIdentityRef.current()
  })

  useLayoutEffect(() => {
    const root = rootRef.current
    if (root === null) return
    const nextScope = nativeScopeOf(root)
    if (scopeRef.current !== nextScope) {
      const prevScope = scopeRef.current
      if (prevScope !== null) {
        const prevSet = nativeScopeListeners.get(prevScope)
        prevSet?.delete(scopeListenerRef.current)
        notifyNativeScope(prevScope, scopeListenerRef.current)
      }
      let nextSet = nativeScopeListeners.get(nextScope)
      if (nextSet === undefined) {
        nextSet = new Set()
        nativeScopeListeners.set(nextScope, nextSet)
      }
      nextSet.add(scopeListenerRef.current)
      scopeRef.current = nextScope
      notifyNativeScope(nextScope, scopeListenerRef.current)
    }
    refreshIdentityRef.current()
  }, [sessionId, streaming])

  useLayoutEffect(() => () => {
    const scope = scopeRef.current
    if (scope === null) return
    scopeRef.current = null
    const listeners = nativeScopeListeners.get(scope)
    listeners?.delete(scopeListenerRef.current)
    notifyNativeScope(scope)
  }, [])

  const effectiveSidechat = isSidechat || identity?.domSidechat === true
  const trimmed = code.trim()
  const settledReady = !streaming && identity !== null
  const fenceKey: Key = identity?.key ?? 'native:streaming'

  const prefetchedRef = useRef<{ sessionId: SessionId; engines: Set<PrefetchableEngine> }>({
    sessionId,
    engines: new Set(),
  })
  useEffect(() => {
    if (prefetchedRef.current.sessionId !== sessionId) {
      prefetchedRef.current = { sessionId, engines: new Set() }
    }
    if (trimmed === '' || prefetchedRef.current.engines.size >= 2) return
    for (const engine of detectPrefetchEnginesFromRaw(code)) {
      if (prefetchedRef.current.engines.has(engine)) continue
      prefetchedRef.current.engines.add(engine)
      prefetchGenuiAsset(engine)
    }
  }, [code, sessionId, trimmed])

  // Compute the durable fallback directly from the settled text. A temporary
  // streaming hash would upgrade to two different keys and reset the form.
  const source = !settledReady ? undefined : identity.key.startsWith('native:slot:')
    ? { ...identity.source, id: `native:hash:${fingerprint(code)}:${identity.source.order[2]}` }
    : identity.source
  const context: GenuiFenceContext = {
    mountKey,
    ...(streamedRef.current ? { streamed: true } : {}),
    sessionId,
    ...(source ? { source } : {}),
  }

  let rendered: ReactNode | null = null
  let skipPanelInSidechat = false

  if (trimmed !== '' && (streaming || settledReady)) {
    const frame = renderResolvedFence(code, fenceKey, context, streaming ? scanner : undefined)
    skipPanelInSidechat = effectiveSidechat && frame.resolution.spec?.panel === true
    if (!skipPanelInSidechat) rendered = frame.node
  }
  useLayoutEffect(() => {
    if (!streaming || skipPanelInSidechat) lastFrame.current = null
    else if (rendered !== null) lastFrame.current = { sessionId, node: rendered }
  }, [rendered, sessionId, streaming, skipPanelInSidechat])
  // A partial token can briefly invalidate the JSON mid-stream.
  const content = rendered ?? (streaming && lastFrame.current?.sessionId === sessionId ? lastFrame.current.node : null)

  useEffect(() => {
    if (rendered !== null && !mountedDispatchedRef.current && typeof document !== 'undefined') {
      mountedDispatchedRef.current = true
      document.dispatchEvent(new Event(FENCE_MOUNTED_EVENT))
    }
  }, [rendered])

  if (!streaming && (trimmed === '' || skipPanelInSidechat)) {
    return (
      <div ref={rootRef} data-genui-native-fence="" data-genui-native-lang="dsh-ui">
        {children}
      </div>
    )
  }

  if (content !== null && !skipPanelInSidechat) {
    const actionTree = (
      <GenuiActionContext.Provider value={sendGenuiAction}>
        <GenuiDraftContext.Provider value={onDraft}>{content}</GenuiDraftContext.Provider>
      </GenuiActionContext.Provider>
    )
    const wrapped = withFileLinkContext(
      fileLinkContext.ctx,
      fileLinkContext.availability,
      sessionId,
      streaming,
      actionTree,
    )
    return (
      <div ref={rootRef} data-genui-native-fence="" data-genui-native-lang="dsh-ui">
        {wrapped}
      </div>
    )
  }

  if (streaming || !settledReady) {
    const skeleton = inferSkeleton(code)
    return (
      <div ref={rootRef} data-genui-native-fence="" data-genui-native-lang="dsh-ui">
        {!skeleton.panel && <GenuiSkeleton {...skeleton} />}
      </div>
    )
  }

  return (
    <div ref={rootRef} data-genui-native-fence="" data-genui-native-lang="dsh-ui">
      <FenceDiagnostic raw={code} settled />
      {children}
    </div>
  )
}

/**
 * 原生 `svg` HOC 围栏组件：
 * 直接消费原生 `streaming` 布尔信号与 `children`，无需 MutationObserver 轮询祖先 `[data-streaming]`。
 */
export function NativeSvgFence({ code, streaming, children }: NativeFenceProps) {
  const t = useT()
  const [showSource, setShowSource] = useState(false)

  if (streaming) {
    return (
      <div data-genui-native-fence="" data-genui-native-lang="svg" data-genui-svg-fence="">
        {children}
      </div>
    )
  }

  return (
    <div
      data-genui-native-fence=""
      data-genui-native-lang="svg"
      data-genui-svg-fence=""
      className={`${css.block} ${css.tabs}`}
    >
      <div role="group" aria-label={t('block.svgLabel')} className={css.tabBar}>
        <button
          type="button"
          className={`${css.tab} ${!showSource ? css.tabActive : ''}`}
          aria-pressed={!showSource}
          onClick={() => { setShowSource(false) }}
        >
          {t('block.svgPreview')}
        </button>
        <button
          type="button"
          className={`${css.tab} ${showSource ? css.tabActive : ''}`}
          aria-pressed={showSource}
          onClick={() => { setShowSource(true) }}
        >
          {t('block.svgSource')}
        </button>
      </div>
      {showSource
        ? (children ?? <CodeBlock {...codeBlockLabels()} code={code} lang="svg" />)
        : <SvgNode node={{ type: 'svg', code }} />}
    </div>
  )
}

/** 判断指定会话是否为 DSH 0.3.0+ 官方 Sidechat 子会话（`origin === 'side'`）。 */
export function isSidechatSession(ctx: Context, sessionId: SessionId): boolean {
  try {
    const snapshot = ctx.sessions.list.getSnapshot() as {
      byId?: Record<string, { origin?: string } | undefined>
    } | undefined
    return snapshot?.byId?.[sessionId]?.origin === 'side'
  } catch {
    return false
  }
}

/**
 * 通过 `ctx.slots.inject('conversation.chat.markdown.fence', ...)` 探测并注册原生围栏 HOC 层。
 * - 在 DSH 0.3.0+ 宿主声明该槽位时，注册 `dsh-ui` 与 `svg` HOC 层并激活 `gate`；
 * - 在 DSH 0.2.x 宿主未声明该槽位时，静默等待且不抛错，`gate` 保持关闭，由 `dom-fence.tsx` 降级接管。
 */
export function installNativeFenceSlot(
  ctx: Context,
  sendAction: (sessionId: SessionId, action: string, payload: Record<string, unknown>, surface: 'inline' | 'sidechat') => ReturnType<GenuiActionHandler>,
  fileLinkAvailability: FileLinkAvailability,
  gate: NativeFenceGate,
  onDraft?: (sessionId: SessionId, text: string) => boolean,
): () => void {
  const slots = ctx.slots as unknown as Partial<DynamicFenceSlotRegistry> | undefined
  if (typeof slots?.inject !== 'function' || typeof slots?.register !== 'function') {
    return () => {}
  }

  const injectForSession = (sessionId: SessionId): NativeFenceInjected => {
    const sidechat = isSidechatSession(ctx, sessionId)
    return {
      sessionId,
      isSidechat: sidechat,
      messageSeq: row => hostMessageSeq(ctx, sessionId, row),
      ...(onDraft ? { onDraft: (text: string) => onDraft(sessionId, text) } : {}),
      sendGenuiAction: (action, payload) => {
        const currentSidechat = sidechat || isSidechatSession(ctx, sessionId)
        return sendAction(sessionId, action, payload, currentSidechat ? 'sidechat' : 'inline')
      },
      fileLinkContext: {
        ctx: ctx as unknown as FileLinkCordisContext,
        availability: fileLinkAvailability,
      },
    }
  }

  const stopInject = slots.inject(NATIVE_FENCE_SLOT, () => {
    gate.setActive(true)
    console.info(`[genui] native fence slot active: ${NATIVE_FENCE_SLOT} (dsh-ui, svg)`)
    const disposeDshUi = slots.register!({
      name: NATIVE_FENCE_SLOT,
      key: 'dsh-ui',
      id: '@changfenhuang/dsh-genui/fence/dsh-ui',
      inject: injectForSession,
    }, NativeGenuiFence)
    const disposeSvg = slots.register!({
      name: NATIVE_FENCE_SLOT,
      key: 'svg',
      id: '@changfenhuang/dsh-genui/fence/svg',
      inject: injectForSession,
    }, NativeSvgFence)
    return () => {
      disposeSvg()
      disposeDshUi()
      gate.setActive(false)
    }
  })

  return () => {
    stopInject()
    gate.setActive(false)
  }
}
