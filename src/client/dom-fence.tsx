/**
 * DOM render channel: plugin-owned rendering of DSH conversation fences.
 *
 * Stock DSH renders every fenced code block through the shared CodeBlock
 * surface (stable class `md-code-block`, language label rendered as the
 * banner's childless label div). This channel observes the conversation DOM,
 * finds blocks labelled `dsh-ui` or complete `<dsh-ui>…</dsh-ui>` text spans,
 * parses the raw fence body and mounts the plugin's own React tree next to
 * the hidden host element:
 *
 * Fence discovery is **multi-surface** (issue #6): besides `md-code-block`,
 * the channel also matches the deepsuite-style surfaces some host builds
 * render instead (`.code-block` / `.code-block-small`), and — as the
 * structural backstop — ANY element whose banner labels it `dsh-ui` and
 * which contains a `<pre>` body. The only invariants are the language label
 * (a leaf element with the exact text `dsh-ui`, outside the code body) and
 * the `<pre>`. Desktop 0.11.0 instead emits a plain-text tag span for the
 * same fence; the DOM channel recognizes that exact wrapper in assistant
 * messages:
 *
 * - **Streaming takeover**: the channel takes over a dsh-ui block as soon as
 *   ONE finished component parses (the partial parser), and re-renders the
 *   root as the body grows — the UI assembles top-down while the reply
 *   streams, no settled marker required. A body with no finished component
 *   yet stays a stock code block (partial JSON must never look broken).
 * - **Pre-paint surgery repair**: the host's React re-renders during
 *   streaming can wipe our foreign container or reset the hide. A repair
 *   pass in the MutationObserver microtask re-applies the surgery before
 *   paint (same pattern the annotation plugin proved on this host), and the
 *   1s sweep is the backstop.
 * - **Settled transition**: when `[data-streaming]` leaves the row, the
 *   mount re-renders with the stable source identity — the moment panels
 *   publish and durable state keys in (mirrors inline fence rendering's
 *   settled-source semantics; streaming renders are identity-less).
 * - **Visible failure**: a settled block that stays a code block (malformed
 *   JSON, guard rejection, chart contract) mounts {@link FenceDiagnostic}
 *   above the stock block. Console-only reporting made the defect invisible to
 *   the person who wrote the fence (issue #158); the raw body is preserved.
 * - Stable identity: the owning row's `data-chat-anchor-key` (session-stable,
 *   seq-derived) + the fence's ordinal among settled dsh-ui blocks in that
 *   row. `sourceId = dom:<anchor>:<ordinal>` feeds panel dedup and durable
 *   state.
 * - Actions ride the plugin-owned GenuiActionContext provider: every tree
 *   this channel mounts is wrapped with a handler that relays
 *   `[genui-action]` through the scoped conversation send — no host plumbing.
 * - Removal (branch switch, unload): each mount is unmounted with its root,
 *   and the stock block is restored.
 *
 * Security posture: only code shipped in this
 * plugin's browser bundle mounts React roots, the model can only author
 * fence text, and unrepairable bodies remain visible in their host form.
 */
import { Fragment, isValidElement, type Key, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { ChatNode, ChatSnapshot } from '@deepseek-ai/dsh-client-ui-chat/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { trackSend } from './usage.ts'
import { GenuiActionContext, GenuiDraftContext, type GenuiActionHandler, type GenuiDraftHandler } from './action-context.ts'
import { withFileLinkContext, type FileLinkAvailability, type FileLinkCordisContext } from './file-link-context.tsx'
import { renderSvgFence } from './svg-fence.tsx'
import { inferSkeleton } from './streaming-shape.ts'
import { flushSync } from 'react-dom'
import { GenuiSkeleton } from './blocks/skeleton.tsx'
import { repairFenceJson, trimToBalancedRoot } from '../shared/fence-repair.ts'
import { describeFenceFailure, FenceDiagnostic, renderResolvedFenceNode, type GenuiFenceContext } from './fence-render.tsx'
import { StreamingPartialScanner } from './parse-partial.ts'
import type { FenceResolution } from '../shared/fence-resolve.ts'
import { resolveViewedSessionId } from './session-resolver.ts'
import { validateCanonicalGenuiSpec } from './guard.ts'
import { diagnoseUnknownGenuiFields } from './genui-runtime/diagnostics.ts'
import { normalizeGenuiSpec } from './genui-runtime/normalize.ts'
import { sourceFencesOfAssistant, sourceLanguageAt } from './source-fence.ts'
import { normalizeFenceLanguage } from '../shared/fence-language.ts'
import { prefetchEnginesForRaw } from './asset-prefetch.ts'

/** 优先用宿主代码块内容的语义标记定位包装节点；隐藏语言或改变类名不能阻断
 * 原始消息的围栏识别。类名也用于仍以这些表面呈现的代码块。 */
const CODE_BLOCK_SELECTORS = '.md-code-block, .code-block, .code-block-small'

/** 在同一处收集代码块包装节点，供候选扫描和原始围栏序号共用。 */
export function codeBlockSurfaces(scope: ParentNode): HTMLElement[] {
  const surfaces = new Set(scope.querySelectorAll<HTMLElement>(CODE_BLOCK_SELECTORS))
  for (const content of scope.querySelectorAll<HTMLElement>('[data-code-block-content]')) {
    if (content.parentElement !== null) surfaces.add(content.parentElement)
  }
  return [...surfaces].sort((left, right) => left.compareDocumentPosition(right) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1)
}

/** 返回拥有代码内容语义节点、或已知代码块类名的最近包装节点。 */
function closestCodeBlockSurface(
  element: Element | null,
  owners?: WeakMap<Element, Element | null>,
): Element | null {
  // 缓存仅在同一次同步候选扫描内复用，后续 DOM 更新会创建新的缓存。
  const visited: Element[] = []
  let owner: Element | null = null
  for (let current = element; current !== null; current = current.parentElement) {
    if (owners?.has(current)) {
      owner = owners.get(current) ?? null
      break
    }
    visited.push(current)
    if (current.matches(CODE_BLOCK_SELECTORS)
      || [...current.children].some(child => child.hasAttribute('data-code-block-content'))) {
      owner = current
      break
    }
  }
  for (const current of visited) owners?.set(current, owner)
  return owner
}
/** Marker attribute set on blocks this channel has taken over. */
const PROCESSED = 'data-genui-rendered'
/** The settled marker on AssistantMarkdown (absent = settled). */
const STREAMING = '[data-streaming]'
/** Container class for the plugin-owned root. */
function prefersReducedMotion(): boolean {
return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
}

/** How long the skeleton leaves and the component arrives. Short enough to
 *  read as one motion, long enough to be seen. */
const SWAP_MS = 220

/** Active swap-transition cleanup handles keyed by fence container so a new
 *  streaming chunk or an unmount can immediately release height/overflow locks
 *  and clear the fallback timer without waiting for SWAP_MS to expire. */
const activeSwapCleanups = new WeakMap<HTMLElement, () => void>()

/** Immediately cancel any in-flight skeleton→content transition on `container`,
 *  removing the ghost overlay, clearing inline height/overflow locks, and
 *  cancelling the fallback timer. Safe to call when no transition is active. */
export function cancelSwapTransition(container: HTMLElement): void {
  const cleanup = activeSwapCleanups.get(container)
  if (cleanup !== undefined) cleanup()
}

/**
 * Swap the skeleton for real content as ONE local motion.
 *
 * A document-level View Transition was tried first and was wrong: it snapshots
 * the whole page, so everything around the block (the prose below it, in the
 * reported case) cross-faded too and appeared twice mid-flight. The transition
 * must be contained to the block that changed.
 *
 * So: keep the outgoing skeleton as an absolutely-positioned layer, render the
 * new content underneath it, animate the container's height from the old to the
 * new one, and cross-fade the layers. The reader sees one object resolving, and
 * the layout below slides instead of jumping.
 *
 * The height/overflow lock is interruptible: if a subsequent streaming chunk
 * arrives or the container unmounts within the 220ms window, calling
 * {@link cancelSwapTransition} (or re-entering `swapWithTransition`) immediately
 * cleans up the ghost layer, clears the fallback timer, and releases the lock
 * so newly arriving content is never clipped.
 */
export function swapWithTransition(container: HTMLElement, render: () => void): void {
  cancelSwapTransition(container)
  const outgoing = container.firstElementChild
  if (prefersReducedMotion() || outgoing === null || typeof outgoing.animate !== 'function') {
    render()
    return
  }
  const before = container.getBoundingClientRect().height
  const ghost = outgoing.cloneNode(true) as HTMLElement
  ghost.setAttribute('aria-hidden', 'true')
  ghost.style.position = 'absolute'
  ghost.style.inset = '0 0 auto 0'
  ghost.style.pointerEvents = 'none'
  ghost.style.zIndex = '1'
  container.style.position = 'relative'
  container.append(ghost)

  flushSync(render)

  const after = container.getBoundingClientRect().height
  const incoming = container.firstElementChild as HTMLElement | null
  const easing = 'cubic-bezier(0.22, 0.8, 0.24, 1)'

  if (Number.isFinite(before) && Number.isFinite(after) && Math.abs(after - before) > 1) {
    // The height change is what the layout below notices; animate it explicitly
    // instead of letting it snap a frame after the fade started.
    container.style.height = `${before}px`
    container.style.overflow = 'hidden'
    void container.offsetHeight
    container.style.transition = `height ${SWAP_MS}ms ${easing}`
    container.style.height = `${after}px`
  }

  ghost.animate([{ opacity: 1 }, { opacity: 0 }], { duration: SWAP_MS, easing: 'ease-out', fill: 'forwards' })
  incoming?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: SWAP_MS, easing: 'ease-out', fill: 'both' })

  let finished = false
  let timer: ReturnType<typeof setTimeout> | undefined
  const done = (): void => {
    if (finished) return
    finished = true
    if (timer !== undefined) {
      clearTimeout(timer)
      timer = undefined
    }
    if (activeSwapCleanups.get(container) === done) {
      activeSwapCleanups.delete(container)
    }
    if (typeof ghost.getAnimations === 'function') {
      for (const anim of ghost.getAnimations()) anim.cancel()
    }
    ghost.remove()
    container.style.removeProperty('height')
    container.style.removeProperty('overflow')
    container.style.removeProperty('transition')
    container.style.removeProperty('position')
  }
  activeSwapCleanups.set(container, done)
  if (typeof ghost.animate === 'function') {
    const animations = typeof ghost.getAnimations === 'function' ? ghost.getAnimations() : []
    Promise.all([
      animations.map(a => a.finished).reduce<Promise<unknown>>((all, p) => all.then(() => p), Promise.resolve()),
    ]).then(done).catch(done)
    timer = setTimeout(done, SWAP_MS + 120)
  } else {
    done()
  }
}


const CONTAINER_CLASS = 'genui-dom-fence'
/** Container class for the visible diagnostic of an unrenderable fence. */
const DIAGNOSTIC_CLASS = 'genui-dom-fence-diagnostic'
/** Host containers a takeover never reaches: our own mounted trees. Every
 * discovery path shares these gates, so a changed node cannot enqueue what a
 * full scan rejects. */
const SURFACE_EXCLUDES = `.${CONTAINER_CLASS}, .${DIAGNOSTIC_CLASS}, [data-genui-svg-fence], [data-genui-surface], [data-genui-sidechat-root], [data-genui-native-fence]`
/** Same for tag-text spans: the host renders these rows outside the
 * transcript (reasoning, tool output, sidebars, plugin panels). */
const TAG_TEXT_EXCLUDES = `.${CONTAINER_CLASS}, .${DIAGNOSTIC_CLASS}, [data-genui-surface], [data-genui-sidechat-root], [data-genui-native-fence], [data-chat-group-part="reasoning"], [data-tool], [data-sidebar-chat], [data-sidebar-right-session], [data-sidebar-right-panel], [data-panel-conversation], [data-plugin-panel]`
/**
 * Subtrees whose mutations cannot change a fence.
 *
 * The observer has to watch the whole body (a history load or a session switch
 * replaces the transcript wholesale), but the composer types into a subtree no
 * fence can live in, and this plugin's own containers are React's to mutate.
 * Without this gate every keystroke and every panel interaction ran
 * `repairSurgery` and scheduled a sweep, which on a long transcript is a frame
 * of work per key.
 */
const IGNORED_MUTATION_SCOPE = `${SURFACE_EXCLUDES}, [data-composer-seat], [data-composer-input]`
/** Host attributes used by discovery, language lookup, and mounted-block repair. */
const FENCE_ATTRIBUTES = ['data-streaming', 'class', 'style', 'data-code-block-content', 'data-code-block-banner',
  'data-chat-anchor-key', 'data-chat-flow', 'data-chat-flow-key', 'data-chat-flow-kind', 'data-chat-node-key',
  'data-chat-group-part', 'data-tool', 'data-sidebar-chat', 'data-sidebar-right-session',
  'data-sidebar-right-panel', 'data-panel-conversation', 'data-plugin-panel', 'data-genui-svg-fence', 'data-genui-surface', 'data-genui-native-fence']
/** Retry a temporarily unavailable ChatSnapshot binding without sweeping mounted fences. */
const SOURCE_RETRY_MS = 1000
/** Full mount maintenance is a safety net; DOM and source notifications drive normal work. */
const FULL_MAINTENANCE_MS = 15_000
/** Rotate through host rows to catch eligibility changes the observer cannot see. */
const ROTATION_MS = 5_000
/** Cooperative per-sweep budget (ms) for discovery and takeover. Work yields
 * between targets and candidates, not inside a subtree scan or block render;
 * a once-deferred scan also runs to completion to avoid starvation. This is
 * not a hard frame-time cap. Remaining candidates wait for the next sweep. */
const SWEEP_BUDGET_MS = 8
/** Rows re-checked by {@link rotationSweep} on each five-second pass.
 * The observer sees structure, text, and `data-streaming`, so the backstop
 * only covers changes it cannot see — in slices, rather than scanning every
 * row in the document on each maintenance pass. */
const ROTATION_ROWS = 24
/** Upper bound on nodes awaiting discovery. A larger set means a re-render
 * storm; the rotation pass picks those blocks up on its own schedule. */
const DIRTY_TARGET_LIMIT = 512
/** Contexts a fence can appear in: a code body, a surface class, or a
 * surface's content holder. Prose and layout changes fail this gate. */
const CODE_CONTEXT = `pre, ${CODE_BLOCK_SELECTORS}, [data-code-block-content]`
/** Fence markers checked on nodes added OUTSIDE every observed root (e2e
 * fixtures and other bare projections are prepended to `body`). Only reached
 * after the `dsh` text gate, and never asks the document. */
const OUTSIDE_ROOT_FENCE_HINT = `${CODE_BLOCK_SELECTORS}, [data-code-block-content]`
const NO_FILE_LINK_AVAILABILITY: FileLinkAvailability = {
  subscribe: () => () => {},
  getSnapshot: () => false,
}

/** 原生 fence HOC 槽位激活状态的只读门控接口。 */
export interface DomFenceNativeGate {
  isActive(): boolean
  subscribe(listener: () => void): () => void
}

const NO_NATIVE_GATE: DomFenceNativeGate = {
  isActive: () => false,
  subscribe: () => () => {},
}

/** Max ancestors walked from a `<pre>` to its fence surface root (banner +
 * pre holder). Most hosts put the pre directly under the surface; some wrap
 * it in a content div. */
const SURFACE_HOPS = 4

/** Block-level content that never belongs to a code-block surface: a real
 * fence surface is "banner chrome + ONE code body". An element that also
 * contains paragraphs/lists/headings/tables (or several `<pre>` bodies) is a
 * message-level container, not a fence — taking it over would hide the whole
 * final answer (issue #19's residual variant of the issue #13 class). */
const BLOCK_CONTENT_SELECTOR = 'p, ul, ol, dl, table, h1, h2, h3, h4, h5, h6, blockquote, hr, img, figure'

/** Does this element look like a single code-block surface rather than a
 * message container? The only allowed non-code content is banner chrome. */
function isPlausibleFenceSurface(candidate: Element): boolean {
  const pres = candidate.querySelectorAll('pre')
  if (pres.length > 1) return false
  const pre = pres[0] ?? null
  for (const el of candidate.querySelectorAll(BLOCK_CONTENT_SELECTOR)) {
    if (pre !== null && pre.contains(el)) continue
    return false
  }
  return true
}

/** `renderResolvedFenceNode` returns a bare Fragment for `panel:true` fences
 * (the publisher renders nothing); every inline fence mounts a real tree.
 * The DOM channel uses this to tell an empty container that was WIPED by a
 * host re-render apart from an intentionally empty panel root. */
function isPanelRoot(node: ReactNode): boolean {
  return isValidElement(node) && node.type === Fragment
}

/** Streaming placeholder gate: the body is a GenUI spec still arriving.
 *  Requires the shape of a spec (an object carrying items/type/title/panel) so
 *  a streaming ```json code block never gets a skeleton. */
function looksLikeGenuiInProgress(raw: string): boolean {
  const text = raw.trimStart()
  if (text.length < 8 || !text.startsWith('{')) return false
  return /"(items|type|title|panel)"\s*:/.test(text)
}

/** Stable dedup signature for streaming skeleton metadata so React only
 *  re-renders when shape/title/columns/chartKind/lines/panel actually change. */
function skeletonSignatureOf(meta: ReturnType<typeof inferSkeleton>): string {
  return JSON.stringify([
    meta.shape,
    meta.title ?? null,
    meta.columns ?? null,
    meta.chartKind ?? null,
    meta.lines ?? null,
    meta.panel === true,
  ])
}

/** Skeleton mounted while a fence body is still streaming and no component has
 *  finished yet. It is a REAL mounted tree, so the channel's rule "never hide
 *  the stock block without a mounted replacement" (issue #19) still holds: if
 *  the body never parses, the settle sweep unmounts the skeleton and the raw
 *  code block returns. */
interface Mount {
  root: Root
  container: HTMLElement
  block: HTMLElement
  mountKey: Key
  handler: GenuiActionHandler
  lastRaw: string
  lastSettled: boolean
  language: 'dsh-ui' | 'svg'
  lastNode: ReactNode
  /** True while this mount is the streaming skeleton (no component yet). */
  skeleton: boolean
  /** Metadata signature of the last rendered skeleton for deduping updates. */
  skeletonSignature?: string | undefined
  /** Per-fence incremental partial parser scanner (streaming dsh-ui only). */
  scanner?: StreamingPartialScanner | undefined
  /** Last FenceResolution reference for zero-change render skipping. */
  lastResolution?: FenceResolution | undefined
}

function isTextNode(node: Node): node is Text {
  return node.nodeType === Node.TEXT_NODE
}

/** 读取 DSH Desktop 0.11.0 将 dsh-ui 围栏呈现为纯文本标签时的正文。 */
function tagTextBodyOf(block: Element): string | null {
  if (block.tagName !== 'SPAN' || block.childElementCount !== 0) return null
  const text = block.textContent?.trim() ?? ''
  const opening = '<dsh-ui>'
  const closing = '</dsh-ui>'
  if (!text.startsWith(opening) || !text.endsWith(closing)) return null
  const flowKind = block.closest('[data-chat-flow-kind]')?.getAttribute('data-chat-flow-kind')
  if (flowKind !== undefined && flowKind !== null && flowKind !== 'assistant-step') return null
  return text.slice(opening.length, -closing.length).trim()
}

/** The banner's language label: a leaf element whose text is exactly the
 * lang. CodeBlock renders the label as a childless div; deepsuite-style
 * surfaces use a span; the ONLY structural invariants across hosts are "a
 * leaf element holds exactly the lang text" and "it lives outside the code
 * body" — a fence whose code literally contains the text `dsh-ui` must not
 * self-identify through its body. A container holding SEVERAL code blocks
 * must not self-identify through a nested block's label either (issue #13:
 * the shared markdown root was mistaken for a dsh-ui fence and hid the whole
 * message, losing every other code block). */
function infostringOf(block: Element, cache?: WeakMap<Element, 'dsh-ui' | 'svg' | null>): 'dsh-ui' | 'svg' | null {
  if (cache?.has(block)) return cache.get(block) ?? null
  const pre = block.querySelector('pre')
  for (const el of bannerElements(block, pre)) {
    if (el.childElementCount !== 0) continue
    const lang = normalizeFenceLanguage(el.textContent?.trim() ?? '')
    if (lang !== 'dsh-ui' && lang !== 'svg') continue
    // A leaf label that belongs to a NESTED known code surface is that
    // surface's banner, not `block`'s own banner. Only accept labels whose
    // nearest known surface is `block` itself (or none — unknown surfaces
    // stay supported by the structural backstop).
    const owner = closestCodeBlockSurface(el)
    if (owner !== null && owner !== block) continue
    cache?.set(block, lang)
    return lang
  }
  cache?.set(block, null)
  return null
}

/** Visit banner elements in document order without traversing the code body. */
function* bannerElements(block: Element, pre: Element | null): Generator<Element> {
  const walker = document.createTreeWalker(block, NodeFilter.SHOW_ELEMENT, {
    acceptNode: node => node === pre ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT,
  })
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) yield node as Element
}

/**
 * 已知**真实语言标识符**的闭集：语言 id 有限、由本插件维护，白名单列它是对的。
 * 反例——宿主各语言里通用代码块标题的叫法（`Code` / `代码块` / «Код» / Código /
 * Codice / Kode …）——是**无界集合**，白名单永远列不全：旧实现 `GENERIC_CODE_LABELS`
 * 只列了英/中两种，宿主 locale 为其它语言时本地化标题被当成真语言，围栏永远不被
 * 接管（issue #258）。因此判定反转：标签命中本集合才视为「带语言」，其余（空标签、
 * 本地化通用词）一律视为「无语言」，由 {@link isGenericGenuiFence} 的内容校验把关——
 * 同一份正文的渲染结果不因宿主语言而不同。
 */
const KNOWN_LANGUAGE_LABELS = new Set([
  // 插件自有语言
  'dsh-ui', 'svg',
  // 数据 / 标记 / 纯文本
  'json', 'json5', 'yaml', 'yml', 'toml', 'ini', 'xml', 'html', 'css', 'scss', 'sass', 'less',
  'markdown', 'md', 'text', 'txt', 'plain', 'plaintext', 'log', 'console', 'diff', 'patch',
  // 助手回复里常见的编程语言
  'js', 'jsx', 'javascript', 'ts', 'tsx', 'typescript', 'python', 'py', 'bash', 'sh', 'shell', 'zsh',
  'sql', 'graphql', 'gql', 'rust', 'go', 'golang', 'java', 'kotlin', 'kt', 'swift', 'scala', 'dart',
  'c', 'h', 'cpp', 'c++', 'cxx', 'cs', 'csharp', 'php', 'ruby', 'rb', 'perl', 'lua', 'r', 'matlab',
  'haskell', 'hs', 'elixir', 'ex', 'erlang', 'clojure', 'clj', 'groovy', 'objc', 'objective-c',
  'dockerfile', 'docker', 'makefile', 'make', 'cmake', 'protobuf', 'proto',
])

/**
 * Read a language that the host still exposes in its CodeBlock banner.
 *
 * 先规范化 GenUI 标签，再识别已知语言与明确的 `dsh-ui-*` 变体；空标签与本地化通用词
 * （«Код» / Código / 代码块 …）是宿主的**呈现文案**、不是语义，一律返回 null——
 * 此前它们会被当成真语言，连 ChatSnapshot 来源都被短路（issue #258）。
 */
function domLanguageOf(block: Element): string | null {
  const label = normalizeFenceLanguage(labelTextOf(block))
  // An explicit GenUI-like language that normalization did not accept is not
  // a localized generic banner; never recover it from JSON-shaped content.
  return label.toLowerCase().startsWith('dsh-ui') || KNOWN_LANGUAGE_LABELS.has(label.toLowerCase()) ? label : null
}

/**
 * 解析一条宿主代码块的围栏语言，并吸收标签书写噪音。
 *
 * 宿主把 `dsh-ui` 写进快照时可能带上尾部标点（```dsh-ui> 这类手滑），mdast 会
 * 原样保留在 `lang` 上。四处判定都要走同一个规范化，否则同一条围栏在「发现」
 * 与「接管」两步得到相反结论，表现就是静默停在代码块上。
 *
 * `null`（围栏确实没有语言）与 `undefined`（来源不可用）必须保持区分：接管判定
 * 只在后者才走内容识别兜底。
 *
 * @param block - 宿主代码块元素。
 * @param sourceLanguage - 读取 ChatSnapshot 侧语言的回调（DOM 无语言时使用）。
 * @returns 规范化后的语言、`null` 或 `undefined`。
 */
function resolveFenceLanguage(
  block: Element,
  sourceLanguage: (block: Element) => string | null | undefined,
): string | null | undefined {
  const domLanguage = tagTextBodyOf(block) !== null ? 'dsh-ui' : domLanguageOf(block)
  const language = domLanguage ?? sourceLanguage(block)
  return typeof language === 'string' ? normalizeFenceLanguage(language) : language
}

/** The banner label's raw text (empty while streaming — the host renders the
 * language label only once the reply settles). Returns the first leaf
 * outside the code body (banners always lead with the language), so a
 * span-label host reads identically to the div-label host. */
function labelTextOf(block: Element): string {
  const pre = block.querySelector('pre')
  for (const el of bannerElements(block, pre)) {
    if (el.childElementCount !== 0) continue
    return el.textContent?.trim() ?? ''
  }
  return ''
}

/**
 * 仅在通用 CodeBlock 的内容经过**与带标签路径相同的标点级修复**后仍是合规 GenUI
 * 规范时，恢复丢失的围栏语言。
 *
 * 宿主会隐去它不认识的语言（高亮器不支持 `dsh-ui`），于是同一份围栏在 DOM 里表现为
 * 一个通用标题的普通代码块（标题随宿主 locale 本地化：`Code` / `代码块` / «Код» …）；
 * ChatSnapshot 的语言来源在部分行上不可用
 * 时，内容识别是唯一出路。此前这里要求 `JSON.parse(raw)` 直接通过，导致**正文只差一个
 * 未转义引号（tier-1 能修）的围栏永远不会被接管**——用户看到一个能渲染却始终是代码块的
 * 围栏（真实会话 seq 40530：正文经 tier-1 修 14 处后可渲染，界面却停在代码块）。
 * 结构级修复（tier-2）刻意不参与：内容识别是兜底，不该接管只是"长得像 JSON"的普通代码。

 *
 * @param block - 宿主提供的代码块元素。
 * @param raw - 未修改的围栏正文。
 * @returns 正文能按原有 GenUI 规范直接识别时返回 true。
 */
function isGenericGenuiFence(block: Element, raw: string): boolean {
  const row = block.closest<HTMLElement>(ASSISTANT_FLOW_ROW)
  if (row === null || row.dataset.chatGroupPart === 'reasoning') return false
  // domLanguageOf 已反转（#258）：banner 是已知真实语言 ⇒ 不是通用块；空标签或
  // 本地化通用词 ⇒ null，进入内容校验。这里不再要求标题命中任何白名单。
  if (domLanguageOf(block) !== null || !block.querySelector('[data-code-block-banner]')) return false
  const repaired = repairFenceJson(raw)
  const candidate = repaired === null ? raw : repaired.text
  let value: unknown
  try {
    value = JSON.parse(candidate)
  } catch {
    // 「合法 JSON + 尾部杂字符」（真实样本：模型把工具调用模板泄漏在 JSON 之后，
    // 而且围栏没闭合）同样要能认出来：裁到平衡根值再试一次。只裁剪、不补全结构。
    const trimmed = trimToBalancedRoot(candidate)
    if (trimmed === null) return false
    try {
      value = JSON.parse(trimmed)
    } catch {
      return false
    }
  }
  if (!validateCanonicalGenuiSpec(value).ok || diagnoseUnknownGenuiFields(value).length > 0) return false
  return JSON.stringify(normalizeGenuiSpec(value).value) === JSON.stringify(value)
}

/** 读取宿主代码块或纯文本标签中的围栏正文。 */
function rawOf(block: Element): string {
  const tagTextBody = tagTextBodyOf(block)
  if (tagTextBody !== null) return tagTextBody
  const pre = block.querySelector('pre')
  if (pre === null) return ''
  let text = ''
  for (const node of pre.childNodes) {
    if (isTextNode(node)) text += node.textContent ?? ''
    else text += node.textContent ?? ''
  }
  return text
}

/** Settled gate: no streaming marker on any ancestor. */
function isSettled(block: Element): boolean {
  return block.closest(STREAMING) === null
}

/** Walk up from a `<pre>` to its fence surface root — the ancestor that
 * carries the banner label AND the pre. Returns null when no ancestor within
 * `SURFACE_HOPS` (or the scope boundary) labels itself `dsh-ui`, or when the
 * labeled ancestor is a message-level container rather than a code surface
 * (see {@link isPlausibleFenceSurface}). */
function surfaceOf(pre: HTMLElement, scope: ParentNode = document, labels?: WeakMap<Element, 'dsh-ui' | 'svg' | null>): HTMLElement | null {
  let el: HTMLElement | null = pre.parentElement
  for (let hops = 0; el !== null && el !== scope && hops < SURFACE_HOPS; hops += 1, el = el.parentElement) {
    if (infostringOf(el, labels) === null) continue
    if (!isPlausibleFenceSurface(el)) return null
    return el
  }
  return null
}

/** The labeled-but-implausible ancestor `surfaceOf` just rejected, if any:
 * diagnostics for the issue #19 guard so a skipped fence is never silent. */
function implausibleLabeledAncestorOf(pre: HTMLElement, scope: ParentNode = document, labels?: WeakMap<Element, 'dsh-ui' | 'svg' | null>): HTMLElement | null {
  let el: HTMLElement | null = pre.parentElement
  for (let hops = 0; el !== null && el !== scope && hops < SURFACE_HOPS; hops += 1, el = el.parentElement) {
    if (infostringOf(el, labels) === 'dsh-ui' && !isPlausibleFenceSurface(el)) return el
  }
  return null
}

/** Why a candidate is not a fence. Reported rather than inlined so the full
 * scan keeps its diagnostics and the mutation path reaches the same verdict. */
type SurfaceRejection = 'nested' | 'plugin-owned' | 'implausible' | null

/** The gate every surface candidate passes, whichever path found it. */
function surfaceRejection(candidate: Element, owners?: WeakMap<Element, Element | null>): SurfaceRejection {
  // Modifier classes can sit inside a surface (e.g. a `code-block-small`
  // child of `code-block`): only the outermost matching element is a
  // candidate, so a fence is never double-counted or taken over twice.
  if (closestCodeBlockSurface(candidate.parentElement, owners) !== null) return 'nested'
  if (candidate.closest(SURFACE_EXCLUDES) !== null) return 'plugin-owned'
  // Message-level containers that happen to carry a surface class must not be
  // taken over: hiding them hides the whole answer (issue #19).
  if (!isPlausibleFenceSurface(candidate)) return 'implausible'
  return null
}

/** Same policy for tag-text spans: a complete `<dsh-ui>` label in assistant
 * prose is a fence, and nothing else is. */
function isTakeoverTagText(span: Element, owners?: WeakMap<Element, Element | null>): boolean {
  if (tagTextBodyOf(span) === null) return false
  if (closestCodeBlockSurface(span, owners) !== null) return false
  return span.closest(TAG_TEXT_EXCLUDES) === null
}

/** The outermost surface a node sits in. Mutation-driven discovery has to
 * land on the candidate a full scan would pick, not on a modifier inside it. */
function outermostSurfaceOf(node: Element | null): HTMLElement | null {
  let candidate = closestCodeBlockSurface(node)
  while (candidate !== null) {
    const parent = closestCodeBlockSurface(candidate.parentElement)
    if (parent === null) return candidate as HTMLElement
    candidate = parent
  }
  return null
}

/**
 * Every dsh-ui fence surface or complete tag-text span under `scope`, in DOM order.
 * Known surface classes first (cheap, ordered), then a structural sweep —
 * every `<pre>` whose banner labels it `dsh-ui` — so a host with an
 * unlisted surface shape still renders. The label + `<pre>` gates make the
 * structural pass false-positive-free: a random code surface without the
 * exact `dsh-ui` label is never taken over.
 *
 * With `includeScope` the scope element is a candidate too: a mutation hands
 * over the node that changed, and the fence can be that node (an unknown-class
 * surface appended to a row, a tag-text span in a wrapper that arrived whole).
 */
function findFenceCandidates(scope: ParentNode = document, options: { includeScope?: boolean; skipChatFlowCodeBlocks?: boolean } = {}): HTMLElement[] {
  const self = options.includeScope === true && scope instanceof Element ? scope : null
  const skipChatFlow = options.skipChatFlowCodeBlocks === true
  const surfaceOwners = new WeakMap<Element, Element | null>()
  const labels = new WeakMap<Element, 'dsh-ui' | 'svg' | null>()
  const seen = new Set<HTMLElement>()
  const out: HTMLElement[] = []
  const surfaces = codeBlockSurfaces(scope)
  if (self !== null && (self.matches(CODE_BLOCK_SELECTORS)
    || [...self.children].some(child => child.hasAttribute('data-code-block-content')))) {
    surfaces.unshift(self as HTMLElement)
  }
  for (const el of surfaces) {
    if (seen.has(el)) continue
    if (skipChatFlow && el.closest(CHAT_FLOW_ROOT) !== null) continue
    const rejection = surfaceRejection(el, surfaceOwners)
    if (rejection !== null) {
      if (rejection === 'implausible' && infostringOf(el, labels) === 'dsh-ui') warnImplausibleSurface(el)
      continue
    }
    out.push(el)
    seen.add(el)
  }
  const pres = [...scope.querySelectorAll<HTMLElement>('pre')]
  if (self !== null && self.tagName === 'PRE') pres.unshift(self as HTMLElement)
  // A scan rooted at a changed node has to reach a surface that IS that node,
  // and `surfaceOf` stops at the scope boundary: move the boundary up one hop
  // for this scan only. The three checks below are the shared gate's three
  // verdicts applied to the `<pre>` instead of to the surface it resolves to.
  const surfaceScope: ParentNode = self === null ? scope : self.parentElement ?? self
  for (const pre of pres) {
    // `<pre>` bodies inside a known surface were already handled by the
    // selector pass. Walking up from them again would climb PAST their own
    // (non-dsh-ui or dsh-ui) surface into a shared container — e.g. a
    // markdown root holding both a dsh-ui fence and a python block — and
    // the backstop would mislabel that whole container as a fence, hiding
    // every other code block with it (issue #13).
    if (closestCodeBlockSurface(pre, surfaceOwners) !== null
      || pre.closest(SURFACE_EXCLUDES) !== null
      || (skipChatFlow && pre.closest(CHAT_FLOW_ROOT) !== null)) continue
    const surface = surfaceOf(pre, surfaceScope, labels)
    if (surface === null) {
      // Diagnose the issue #19 guard: a labeled ancestor that is NOT a code
      // surface (prose/multiple code bodies) was skipped on purpose.
      const rejected = implausibleLabeledAncestorOf(pre, surfaceScope, labels)
      if (rejected !== null) warnImplausibleSurface(rejected)
      continue
    }
    if (seen.has(surface) || (skipChatFlow && surface.closest(CHAT_FLOW_ROOT) !== null)) continue
    // Host DOM drift diagnostic: the fence renders (structural backstop),
    // but the surface class is unknown to this build — warn once per
    // renderer install so future drift is never silent again.
    if (!driftWarned) {
      driftWarned = true
      console.warn('[dsh-genui] 围栏表面类名未被已知选择器命中（宿主 DOM 漂移），已按 label+pre 结构识别 dsh-ui 围栏')
    }
    out.push(surface)
    seen.add(surface)
  }
  const spans = [...scope.querySelectorAll<HTMLElement>('span')]
  if (self !== null && self.tagName === 'SPAN') spans.unshift(self as HTMLElement)
  for (const span of spans) {
    // 普通文本不进入祖先和代码块归属查找。
    if (!isTakeoverTagText(span, surfaceOwners)) continue
    out.push(span)
  }
  return out.sort((left, right) => left.compareDocumentPosition(right) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1)
}

/** One-time-per-install drift diagnostic flag (reset per install, so tests
 * and hot re-installs each get a fresh warning budget). */
let driftWarned = false
/** A rejected surface gets one diagnostic; never log its conversation text. */
let plausibilityWarned = new WeakSet<Element>()
function warnImplausibleSurface(surface: Element): void {
  if (plausibilityWarned.has(surface)) return
  plausibilityWarned.add(surface)
  const pres = surface.querySelectorAll('pre')
  const tags = [...surface.querySelectorAll(BLOCK_CONTENT_SELECTOR)]
    .filter(el => !el.closest('pre')).map(el => el.tagName.toLowerCase())
  console.warn(`[dsh-genui] 跳过带 dsh-ui 标签但疑似消息容器的节点：pre=${pres.length}, outside-code=${[...new Set(tags)].join(',') || 'none'}；保留原文，防止隐藏整条消息（issue #19）`)
}

/** Root factory seam (tests / tuning): the DOM channel creates one React root
 * per taken-over fence through this indirection so mount-failure cleanup is
 * reachable in jsdom without mocking the react-dom module. */
let domRootFactory: (container: HTMLElement) => Root = createRoot

/** Override the React root factory (tests / tuning). */
export function setDomRootFactory(factory: (container: HTMLElement) => Root): void {
  domRootFactory = factory
}

/**
 * The owning conversation row (stable per-message identity).
 *
 * The host renders `data-chat-anchor-key` from a React key that is OMITTED
 * when the routed node's key is undefined — observed on Safari (and any
 * fallback render path), where every fence row lacks the attribute while
 * Chrome's identical page has it. Fences must not silently die there, so the
 * lookup walks down a fallback chain and never gives up:
 *
 * 1. `[data-chat-anchor-key]` — the canonical stable row anchor;
 * 2. `[data-chat-flow-key]` / `[data-chat-flow-kind]` — the same row div
 *    rendered by the host (both carry the routing key/kind, and the kind is
 *    a separate value that survives an undefined React key);
 * 3. the code block itself — last resort; identity degrades to
 *    `dom:unknown:<ordinal>` (see `fenceIndexOf`/`contextOf`).
 */
const FLOW_ROW = '[data-chat-flow-key], [data-chat-flow-kind]'
const CHAT_FLOW_ROOT = '[data-chat-flow]'
const ASSISTANT_FLOW_ROW = '[data-chat-flow-kind="assistant-step"]'
function rowOf(block: Element): Element {
  return block.closest('[data-chat-anchor-key]') ?? block.closest(FLOW_ROW) ?? block
}

/** Return outer host Markdown code surfaces in one assistant row's DOM order. */
function hostFenceBlocksOf(row: Element): HTMLElement[] {
  return codeBlockSurfaces(row).filter(candidate => {
    if (closestCodeBlockSurface(candidate.parentElement) !== null) return false
    if (candidate.closest(`.${CONTAINER_CLASS}, .${DIAGNOSTIC_CLASS}, [data-genui], [data-genui-svg-fence], [data-genui-native-fence]`) !== null) return false
    if (candidate.closest('[data-genui-sidechat-root], [data-chat-group-part="reasoning"], [data-tool], [data-sidebar-chat], [data-sidebar-right-session], [data-sidebar-right-panel], [data-panel-conversation], [data-plugin-panel]') !== null) return false
    if (candidate.closest(ASSISTANT_FLOW_ROW) !== row) return false
    return isPlausibleFenceSurface(candidate) && candidate.querySelector('pre') !== null
  })
}

/**
 * Resolve source language for the host code surface at its assistant-row ordinal.
 *
 * @param ctx - active plugin context
 * @param block - host Markdown CodeBlock element
 * @returns source language, null for an unlabelled fence, or undefined when unavailable
 */
export function sourceLanguageOf(ctx: Context, block: Element): string | null | undefined {
  const row = block.closest<HTMLElement>(`${ASSISTANT_FLOW_ROW}[data-chat-node-key]`)
  if (row === null || row.dataset.chatGroupPart === 'reasoning') return undefined
  const nodeKey = row.dataset.chatNodeKey
  const index = hostFenceIndexOf(row, block)
  const sessionId = sessionIdOfForSource(ctx)
  if (!nodeKey || index < 0 || sessionId === undefined) return undefined
  const chat = chatSourceOf(ctx, sessionId)?.getSnapshot()
  return sourceLanguageAt(chat, nodeKey, index)
}

/** Cache each row's Markdown parse for one sweep and retain confirmed opening-line languages per host block. */
function createSourceLanguageResolver(ctx: Context): {
  beginSweep: () => void
  get: (block: Element) => string | null | undefined
  isSessionUnavailable: () => boolean
} {
  const stableLanguages = new WeakMap<Element, { sessionId: SessionId; nodeKey: string; language: string | null }>()
  let sweepLanguages = new Map<Element, string | null | undefined>()
  let parsedNodes = new Map<string, ReturnType<typeof sourceFencesOfAssistant>>()
  let sessionId: SessionId | undefined
  let chat: ChatSnapshot | undefined
  let chatRead = false
  let sessionUnavailable = false

  return {
    beginSweep() {
      sweepLanguages = new Map()
      parsedNodes = new Map()
      sessionId = undefined
      chat = undefined
      chatRead = false
      sessionUnavailable = false
    },
    isSessionUnavailable() {
      return sessionUnavailable
    },
    get(block) {
      if (sweepLanguages.has(block)) return sweepLanguages.get(block)
      const row = block.closest<HTMLElement>(`${ASSISTANT_FLOW_ROW}[data-chat-node-key]`)
      if (row === null || row.dataset.chatGroupPart === 'reasoning') return undefined
      const nodeKey = row.dataset.chatNodeKey
      const sourceSession = sourceSessionOf(ctx)
      if (!sourceSession.available) {
        sessionUnavailable = true
        sweepLanguages.set(block, undefined)
        return undefined
      }
      const activeSessionId = sourceSession.sessionId
      if (!nodeKey || activeSessionId === undefined) return undefined

      const stable = stableLanguages.get(block)
      if (stable?.sessionId === activeSessionId && stable.nodeKey === nodeKey) {
        sweepLanguages.set(block, stable.language)
        return stable.language
      }
      if (!chatRead || sessionId !== activeSessionId) {
        sessionId = activeSessionId
        chat = chatSourceOf(ctx, activeSessionId)?.getSnapshot()
        chatRead = true
      }
      const node = chat?.nodes.get(nodeKey)
      if (node?.kind !== 'assistant-step') return undefined
      const assistantNode = node as ChatNode<'assistant-step'>
      let fences = parsedNodes.get(nodeKey)
      if (fences === undefined) {
        fences = sourceFencesOfAssistant(assistantNode.data.blocks)
        parsedNodes.set(nodeKey, fences)
      }
      const index = hostFenceIndexOf(row, block)
      if (index < 0) return undefined
      const fence = fences[index]
      const language = fence?.lang
      if (fence !== undefined && fence.openingLineComplete) {
        stableLanguages.set(block, { sessionId: activeSessionId, nodeKey, language: fence.lang })
      }
      sweepLanguages.set(block, language)
      return language
    },
  }
}

/**
 * Resolve a host CodeBlock's zero-based ordinal among assistant Markdown surfaces.
 *
 * @param row - owning assistant row
 * @param block - host Markdown CodeBlock element
 * @returns source-order ordinal or -1 when the element is not a host code surface
 */
export function hostFenceIndexOf(row: Element, block: Element): number {
  return hostFenceBlocksOf(row).indexOf(block as HTMLElement)
}

/** Read the viewed session and report when Cordis rejects access to its Context. */
function sourceSessionOf(ctx: Context): { available: true; sessionId: SessionId | undefined } | { available: false } {
  try {
    return {
      available: true,
      sessionId: resolveViewedSessionId(
        ctx.sessions.list.getSnapshot(),
        sessionId => ctx.sessions.retainInfo(sessionId),
      ),
    }
  } catch {
    return { available: false }
  }
}

/** Read the currently viewed session for source Markdown lookup. */
function sessionIdOfForSource(ctx: Context): SessionId | undefined {
  const sourceSession = sourceSessionOf(ctx)
  return sourceSession.available ? sourceSession.sessionId : undefined
}

/** Read uiConversation as an optional service so Cordis does not require a hard inject. */
function uiConversationOf(ctx: Context): Context['uiConversation'] | undefined {
  if (typeof ctx.get !== 'function') return undefined
  return ctx.get('uiConversation', false) as Context['uiConversation'] | undefined
}

/** Read the current ChatSnapshot source without interrupting sweeps during session transitions. */
function chatSourceOf(ctx: Context, sessionId: SessionId): { getSnapshot: () => ChatSnapshot | undefined; subscribe: (listener: () => void) => (() => void) | undefined } | undefined {
  try {
    const source = uiConversationOf(ctx)?.binding(sessionId).target('chat')
    if (source === undefined) return undefined
    return {
      getSnapshot: () => {
        try {
          return source.getSnapshot()
        } catch {
          return undefined
        }
      },
      subscribe: listener => {
        try {
          return source.subscribe(listener)
        } catch {
          return undefined
        }
      },
    }
  } catch {
    return undefined
  }
}

/**
 * Resolve the host's real message `seq` for a chat row from `ChatSnapshot` so
 * the DOM fence channel shares the exact monotonic `SessionSeq` scale as the
 * `render_ui` toolview (`block.seq`).
 */
function resolveChatRowSeq(row: Element, chat: ChatSnapshot | undefined): number | undefined {
  if (chat === undefined || chat.nodes === undefined) return undefined
  const extractSeq = (node: { readonly kind?: string; readonly anchorSeq?: number; readonly data?: unknown } | undefined): number | undefined => {
    if (node === undefined) return undefined
    if (node.kind === 'assistant-step') {
      const finalSeq = (node as ChatNode<'assistant-step'>).data?.finalNode?.seq
      if (typeof finalSeq === 'number' && Number.isSafeInteger(finalSeq)) return finalSeq
    }
    if (typeof node.anchorSeq === 'number' && Number.isSafeInteger(node.anchorSeq)) return node.anchorSeq
    return undefined
  }
  const nodeKey = row.getAttribute('data-chat-node-key')
  if (nodeKey) {
    const seq = extractSeq(chat.nodes.get(nodeKey))
    if (seq !== undefined) return seq
  }
  if (typeof chat.nodes.values === 'function') {
    const anchorKey = row.getAttribute('data-chat-anchor-key') ?? ''
    const turnStep = /assistant-step(\d+):(\d+)$/.exec(anchorKey)
    if (turnStep !== null) {
      const turn = Number(turnStep[1])
      const step = Number(turnStep[2])
      for (const node of chat.nodes.values()) {
        if (node.kind === 'assistant-step') {
          const data = (node as ChatNode<'assistant-step'>).data
          if (data?.turn === turn && data?.step === step) {
            const seq = extractSeq(node)
            if (seq !== undefined) return seq
          }
        }
      }
    }
  }
  return undefined
}

export function hostMessageSeq(ctx: Context, sessionId: SessionId, row: Element): number | undefined {
  return resolveChatRowSeq(row, chatSourceOf(ctx, sessionId)?.getSnapshot())
}

/**
 * Resolve the sortable message sequence for a DOM row.
 *
 * Prefers the host's real `SessionSeq` from `ChatSnapshot` so DOM fences and
 * `render_ui` tool results share one comparable numeric scale. When the host
 * snapshot is unavailable, falls back to the row's document-order index
 * instead of an inflated `turn * 1000 + step` multiplier so the persisted
 * replay barrier can never lock out subsequent `render_ui` updates.
 */
function anchorSeqOf(
  row: Element,
  documentRowIndex: (row: Element) => number,
  chat?: ChatSnapshot,
): { seq: number; degraded: boolean } {
  const chatSeq = resolveChatRowSeq(row, chat)
  if (chatSeq !== undefined) return { seq: chatSeq, degraded: false }
  return { seq: documentRowIndex(row), degraded: true }
}

/**
 * Install the DOM render channel. Returns a disposer that restores every
 * taken-over block and disconnects the observers.
 *
 * @param ctx - the client context (sessions service for the current session).
 * @param sendAction - plugin-owned relay: (sessionId, action, payload) → the
 *   scoped conversation send carrying the `[genui-action]` prompt.
 */
export function installDomFenceRenderer(
  ctx: Context,
  sendAction: (sessionId: SessionId, action: string, payload: Record<string, unknown>) => ReturnType<GenuiActionHandler>,
  fileLinkAvailability: FileLinkAvailability = NO_FILE_LINK_AVAILABILITY,
  nativeGate: DomFenceNativeGate = NO_NATIVE_GATE,
  onDraft?: (sessionId: SessionId, text: string) => boolean,
): () => void {
  if (typeof document === 'undefined') return () => {}
  driftWarned = false
  plausibilityWarned = new WeakSet<Element>()
  const mounts = new Map<HTMLElement, Mount>()
  // Blocks we could not render: the stock code block stays visible AND a
  // visible diagnostic explains why (issue #158). Kept apart from `mounts`
  // because a diagnosed block is never hidden.
  const diagnostics = new Map<HTMLElement, { container: HTMLElement; root: Root; raw: string }>()
  /** Reverse lookup for host surgery: a container wipe must not search every
   * mounted root. Entries are replaced/deleted with their owning root. */
  const containerBlocks = new WeakMap<Node, HTMLElement>()
  /** Existing roots affected by this observer batch. Discovery has its own
   * queue; a text change in one fence must not re-read the whole transcript. */
  const dirtyMounts = new Set<HTMLElement>()
  const dirtyDiagnostics = new Set<HTMLElement>()
  let fullMaintenance = false
  let disposed = false
  let rafId: number | null = null
  let activeChatSession: SessionId | undefined
  let unsubscribeChat: (() => void) | undefined
  let sourceRetryTimer: number | null = null
  const sourceLanguages = createSourceLanguageResolver(ctx)
  // The fallback identity uses document order. Keep topology separate from
  // eligibility: a source update can change a language without adding DOM,
  // and streaming body text must not rediscover every span in the transcript.
  let documentFences: Map<Element, number> | undefined
  let documentOrdinalsDirty = true
  let documentFenceCount = 0
  let documentRows: Map<Element, number> | undefined
  interface RowFenceCacheEntry {
    ordinals: Map<Element, number>
    count: number
    version: number
  }
  let rowFenceCache = new WeakMap<Element, RowFenceCacheEntry>()
  let rowOrdinalsVersion = 0
  let hasRowFenceCache = false
  let nextMountId = 0

  function markOrdinalsDirty(): void {
    documentOrdinalsDirty = true
    rowOrdinalsVersion += 1
  }

  function invalidateDocumentTopology(): void {
    documentFences = undefined
    documentOrdinalsDirty = true
    documentRows = undefined
    if (hasRowFenceCache) {
      rowFenceCache = new WeakMap()
      hasRowFenceCache = false
    }
    rowOrdinalsVersion += 1
  }

  function isCachedFence(element: Element): boolean {
    if (documentFences?.has(element) === true) return true
    if (!hasRowFenceCache) return false
    return rowFenceCache.get(rowOf(element))?.ordinals.has(element) === true
  }

  function rowFenceIndex(row: Element, block: Element): number {
    let entry = rowFenceCache.get(row)
    if (entry === undefined) {
      const isAssistantRow = row.matches(ASSISTANT_FLOW_ROW)
      const ordinals = new Map<Element, number>()
      for (const candidate of findFenceCandidates(row)) {
        if (isAssistantRow) {
          if (candidate.closest(ASSISTANT_FLOW_ROW) !== row) continue
          if (candidate.closest('[data-chat-group-part="reasoning"]') !== null) continue
        }
        ordinals.set(candidate, 0)
      }
      entry = { ordinals, count: 0, version: -1 }
      rowFenceCache.set(row, entry)
      hasRowFenceCache = true
    }
    if (entry.version !== rowOrdinalsVersion) {
      let count = 0
      for (const candidate of entry.ordinals.keys()) {
        const language = resolveFenceLanguage(candidate, sourceLanguages.get)
        const eligible = language === 'dsh-ui'
          || (language === undefined && isSettled(candidate) && isGenericGenuiFence(candidate, rawOf(candidate)))
        entry.ordinals.set(candidate, eligible ? ++count : 0)
      }
      entry.count = count
      entry.version = rowOrdinalsVersion
    }
    return entry.ordinals.get(block) || entry.count + 1
  }

  function isNativeCoveredCodeBlock(block: Element): boolean {
    return nativeGate.isActive() && tagTextBodyOf(block) === null && block.closest(CHAT_FLOW_ROOT) !== null
  }

  function discoverFenceCandidates(scope: ParentNode = document, options: { includeScope?: boolean } = {}): HTMLElement[] {
    return findFenceCandidates(scope, { ...options, skipChatFlowCodeBlocks: nativeGate.isActive() })
  }

  function documentFenceIndex(block: Element): number {
    documentFences ??= new Map(discoverFenceCandidates().map(candidate => [candidate, 0]))
    if (documentOrdinalsDirty) {
      documentFenceCount = 0
      for (const candidate of documentFences.keys()) {
        const language = resolveFenceLanguage(candidate, sourceLanguages.get)
        const eligible = language === 'dsh-ui'
          || (language === undefined && isSettled(candidate) && isGenericGenuiFence(candidate, rawOf(candidate)))
        documentFences.set(candidate, eligible ? ++documentFenceCount : 0)
      }
      documentOrdinalsDirty = false
    }
    return documentFences.get(block) || documentFenceCount + 1
  }

  function documentRowIndex(row: Element): number {
    documentRows ??= new Map(Array.from(document.querySelectorAll(`[data-chat-anchor-key], ${FLOW_ROW}`),
      (element, index) => [element, index]))
    return documentRows.get(row) ?? 0
  }

  /** Only host topology or eligibility changes invalidate fallback order.
   * Plugin commits, syntax-highlighting spans and ordinary reader-word spans
   * do not add host fences/rows. Unknown-class surfaces remain covered by pre. */
  function invalidateDocumentMutation(record: MutationRecord): void {
    if (documentFences === undefined && documentRows === undefined && !hasRowFenceCache) return
    const element = record.target instanceof Element ? record.target : record.target.parentElement
    if (element === null) return
    if (record.type === 'attributes') {
      if (record.attributeName === 'data-streaming') markOrdinalsDirty()
      else if (record.attributeName !== 'class' || isCachedFence(element)
        || element.matches(CODE_BLOCK_SELECTORS)
        || (element.closest('pre') === null && element.querySelector('pre') !== null)) {
        invalidateDocumentTopology()
      }
      return
    }
    if (record.type === 'childList') {
      const topology = `${CODE_BLOCK_SELECTORS}, [data-code-block-content], pre, [data-chat-anchor-key], ${FLOW_ROW}`
      const targetRowOrdinals = hasRowFenceCache ? rowFenceCache.get(rowOf(element))?.ordinals : undefined
      const isKnownRemovedOrAdded = (candidate: Element): boolean =>
        documentFences?.has(candidate) === true || targetRowOrdinals?.has(candidate) === true
      for (const node of [...record.addedNodes, ...record.removedNodes]) {
        if (!(node instanceof Element)) continue
        // Removed nodes may already live under an excluded ancestor by the
        // time this batch runs. Their old membership still invalidates order.
        if (isKnownRemovedOrAdded(node) || [...node.querySelectorAll('pre, span')].some(child => {
          for (let current: Element | null = child; current !== null && current !== node; current = current.parentElement) {
            if (isKnownRemovedOrAdded(current)) return true
          }
          return false
        })) {
          invalidateDocumentTopology()
          return
        }
        if (node.closest(IGNORED_MUTATION_SCOPE) !== null) continue
        if (node.matches(topology) || node.querySelector(topology) !== null
          || isTakeoverTagText(node) || [...node.querySelectorAll('span')].some(span => isTakeoverTagText(span))
          || (node.closest('pre') === null && (normalizeFenceLanguage(node.textContent?.trim() ?? '') === 'dsh-ui'
            || (node.childElementCount > 0 && infostringOf(node) === 'dsh-ui')))) {
          invalidateDocumentTopology()
          return
        }
      }
    }
    const pre = element.closest<HTMLElement>('pre')
    if (pre !== null) {
      const block = outermostSurfaceOf(pre) ?? surfaceOf(pre)
      // Only the generic-language fallback derives eligibility from body text.
      if (block !== null && resolveFenceLanguage(block, sourceLanguages.get) === undefined) markOrdinalsDirty()
      return
    }
    if (element.tagName === 'SPAN') {
      const known = isCachedFence(element)
      const eligible = isTakeoverTagText(element)
      if (known !== eligible) invalidateDocumentTopology()
      if (known || eligible) return
    }
    // An unknown-class surface was absent from the old candidate list until
    // its leaf banner changed to dsh-ui. Cached ancestry alone cannot see it.
    if (element.childElementCount === 0 && normalizeFenceLanguage(element.textContent?.trim() ?? '') === 'dsh-ui') {
      invalidateDocumentTopology()
      return
    }
    // A banner edit or a changed surface shape can change language/discovery.
    for (let current: Element | null = element; current !== null; current = current.parentElement) {
      if (isCachedFence(current)) {
        invalidateDocumentTopology()
        return
      }
    }
  }
  /** Nodes changed since the last sweep, awaiting discovery; the value says
   * whether the whole new subtree has to be scanned (structure or attribute
   * change) or only the code context around the node (text change). Discovery
   * waits for the sweep: inside the mutation microtask a session switch would
   * scan a whole transcript before the next paint. */
  const dirtyTargets = new Map<Node, boolean>()
  /** Discovered fence candidates awaiting takeover, oldest discovery first. */
  const pendingCandidates = new Set<HTMLElement>()
  /** Queue dedupe. Dropped again when a block is evaluated, so a later change
   * to a block that stayed a code block re-queues it. */
  const queuedCandidates = new WeakSet<Element>()
  /** Blocks the DOM alone cannot name: their language may still come from the
   * session source (a restored transcript rendered before its rows arrive in
   * the ChatSnapshot, a history page whose nodes are not loaded yet). Kept so a
   * source change re-checks them. */
  const awaitingSource = new Set<HTMLElement>()
  /** Set by the ChatSnapshot subscription; consumed by the next sweep. */
  let sourceChanged = false
  /** Targets whose subtree scan the budget deferred once. They scan on the
   * next sweep regardless, so a page that stays slow cannot starve discovery. */
  const deferredScans = new WeakSet<Node>()
  /** Rows already consumed from the transcript tail by the rotation pass. */
  let rotationNext = 0

  /** Apply plugin contexts to every actual GenUI root render. */
  function wrapFenceNode(node: ReactNode, context: GenuiFenceContext, handler: GenuiActionHandler, streaming: boolean): ReactNode {
    const draftHandler: GenuiDraftHandler | undefined = onDraft !== undefined && context.sessionId !== undefined
      ? text => onDraft(context.sessionId as SessionId, text)
      : undefined
    const inner = draftHandler !== undefined
      ? <GenuiDraftContext.Provider value={draftHandler}>{node}</GenuiDraftContext.Provider>
      : node
    const actionTree = <GenuiActionContext.Provider value={handler}>{inner}</GenuiActionContext.Provider>
    return withFileLinkContext(
      ctx as unknown as FileLinkCordisContext,
      fileLinkAvailability,
      context.sessionId,
      streaming,
      actionTree,
    )
  }

  const sessionIdOf = (): SessionId | undefined => sessionIdOfForSource(ctx)
  let lastAvailableSessionId = sessionIdOf()

  /** Retry a missing ChatSnapshot binding only while that session still needs one. */
  function scheduleSourceRetry(): void {
    if (disposed || document.hidden || typeof ctx.get !== 'function'
      || unsubscribeChat !== undefined || sourceRetryTimer !== null) return
    if (activeChatSession === undefined && lastAvailableSessionId === undefined) return
    sourceRetryTimer = window.setTimeout(() => {
      sourceRetryTimer = null
      if (disposed || document.hidden || unsubscribeChat !== undefined) return
      const sessionId = activeChatSession ?? lastAvailableSessionId
      if (sessionId === undefined) return
      syncChatSubscription(sessionId)
      if (unsubscribeChat !== undefined) schedule()
      else scheduleSourceRetry()
    }, SOURCE_RETRY_MS)
  }

  /** Keep a mounted fence's React identity stable while Cordis temporarily denies session access. */
  function sessionIdForRender(preserveWhenUnavailable: boolean): SessionId | undefined {
    const sourceSession = sourceSessionOf(ctx)
    if (!sourceSession.available) return preserveWhenUnavailable ? lastAvailableSessionId : undefined
    lastAvailableSessionId = sourceSession.sessionId
    return sourceSession.sessionId
  }

  /** Retry ChatSnapshot subscription while the active session binding is unavailable. */
  function syncChatSubscription(sessionId: SessionId | undefined): void {
    if (sessionId !== activeChatSession) {
      unsubscribeChat?.()
      unsubscribeChat = undefined
      if (sourceRetryTimer !== null) {
        window.clearTimeout(sourceRetryTimer)
        sourceRetryTimer = null
      }
      activeChatSession = sessionId
      fullMaintenance = true
      invalidateDocumentTopology()
    }
    if (sessionId !== undefined && unsubscribeChat === undefined) {
      const unsubscribe = chatSourceOf(ctx, sessionId)?.subscribe(() => {
        // The source is a discovery trigger of its own: the transcript can be
        // on screen before its rows exist in the snapshot, and only the source
        // can name an unlabelled surface dsh-ui.
        sourceChanged = true
        markOrdinalsDirty()
        schedule()
      })
      if (unsubscribe !== undefined) {
        unsubscribeChat = unsubscribe
        sourceChanged = true
        markOrdinalsDirty()
        if (sourceRetryTimer !== null) {
          window.clearTimeout(sourceRetryTimer)
          sourceRetryTimer = null
        }
      } else {
        scheduleSourceRetry()
      }
    }
  }

  /** Render context for a block: session always; the stable source identity
   * only once settled — streaming renders are identity-less (no panel
   * publish, no durable state), matching inline fence behavior. */
  const streamedBlocks = new WeakSet<Element>()
  function contextOf(
    row: Element,
    block: Element,
    settled: boolean,
    preserveSessionIdentity = false,
    mountKey?: Key,
  ): { key: Key; context: GenuiFenceContext } {
    if (settled && row.getAttribute('data-chat-anchor-key') === null) {
      // Safari / fallback render path: the host omitted the row anchor (the
      // attribute is a React key that React drops when undefined). Fences
      // still render with the degraded `dom:unknown:N` identity — warn once
      // per block so the degraded path is visible in the console.
      warnOnce(block, 'no [data-chat-anchor-key] ancestor for a dsh-ui fence (host render path without row anchor — e.g. Safari); using fallback identity dom:unknown:N')
    }
    const fenceIndex = row.getAttribute('data-chat-anchor-key') === null
      ? documentFenceIndex(block)
      : rowFenceIndex(row, block)
    const anchorKey = row.getAttribute('data-chat-anchor-key') ?? 'unknown'
    const key = `dom:${anchorKey}:${fenceIndex}` as Key
    const sessionId = sessionIdForRender(preserveSessionIdentity)
    if (!settled) streamedBlocks.add(block)
    let source: GenuiFenceContext['source']
    if (settled) {
      const chat = sessionId === undefined ? undefined : chatSourceOf(ctx, sessionId)?.getSnapshot()
      const resolved = anchorSeqOf(row, documentRowIndex, chat)
      if (resolved.degraded && sessionId !== undefined && uiConversationOf(ctx) !== undefined && row.getAttribute('data-chat-anchor-key') !== null) {
        warnOnce(block, 'ChatSnapshot unavailable for dsh-ui row seq; falling back to document row index order')
      }
      source = { id: key as string, order: [resolved.seq, 0, fenceIndex] as const }
    }
    const context: GenuiFenceContext = {
      ...(streamedBlocks.has(block) ? { streamed: true } : {}),
      ...(sessionId === undefined ? {} : { sessionId }),
      ...(mountKey === undefined ? {} : { mountKey }),
      ...(source === undefined ? {} : { source }),
    }
    return { key, context }
  }

  function unmountBlock(block: HTMLElement): void {
    const mount = mounts.get(block)
    if (mount === undefined) return
    cancelSwapTransition(mount.container)
    mount.scanner = undefined
    mount.lastResolution = undefined
    mounts.delete(block)
    dirtyMounts.delete(block)
    containerBlocks.delete(mount.container)
    mount.root.unmount()
    mount.container.remove()
    block.style.display = ''
    block.removeAttribute(PROCESSED)
    clearDiagnostic(block)
  }

  /** Drop the diagnostic mounted for one block (renderable again, or gone). */
  function clearDiagnostic(block: HTMLElement): void {
    const diagnostic = diagnostics.get(block)
    if (diagnostic === undefined) return
    diagnostics.delete(block)
    dirtyDiagnostics.delete(block)
    containerBlocks.delete(diagnostic.container)
    try {
      diagnostic.root.unmount()
    } catch {
      // The host's re-render already invalidated the tree; removing the
      // container below is the recovery.
    }
    diagnostic.container.remove()
  }

  /**
   * Mount (or refresh) the visible diagnostic that explains why a settled
   * dsh-ui fence stays a code block. Idempotent per block: the 1s sweep and
   * every mutation pass re-enter here, and the strip must neither duplicate
   * nor vanish when the host re-renders its message (issues #158/#172).
   *
   * This only ever creates/updates the strip and re-attaches it; it never
   * re-renders on an empty container, because React commits asynchronously —
   * a synchronous "it looks wiped" rebuild inside the mutation callback would
   * re-trigger the observer forever (the sweep owns that recovery).
   */
  function renderDiagnostic(block: HTMLElement, raw: string): void {
    // Nothing to report (renderable, empty, or still streaming): never leave
    // an empty strip behind, and drop one that is no longer true.
    if (describeFenceFailure(raw, { settled: true }) === null) {
      clearDiagnostic(block)
      return
    }
    const existing = diagnostics.get(block)
    if (existing !== undefined) {
      // A host re-render can detach our container without removing the block:
      // re-attach before paint; a changed body rebuilds the strip.
      if (existing.container.parentElement !== block.parentElement || existing.container.nextElementSibling !== block) {
        block.before(existing.container)
      }
      if (existing.raw === raw) return
      clearDiagnostic(block)
    }
    const container = document.createElement('div')
    container.className = DIAGNOSTIC_CLASS
    block.before(container)
    let root: Root
    try {
      root = domRootFactory(container)
      root.render(<FenceDiagnostic raw={raw} settled />)
    } catch (error) {
      container.remove()
      warnOnce(block, `failed to mount the dsh-ui diagnostic (${error instanceof Error ? error.message : String(error)}); keeping the stock code block visible`)
      return
    }
    diagnostics.set(block, { container, root, raw })
    containerBlocks.set(container, block)
    observeExternalFence(block, container)
  }

  /**
   * Sweep-only recovery for a diagnostic whose DOM the host threw away
   * without removing the block (a re-render can empty our container). Runs on
   * the rAF-scheduled sweep, never inside the mutation callback, so a commit
   * that lands a frame later cannot re-trigger it in a loop.
   */
  function rebuildWipedDiagnostic(block: HTMLElement, raw: string): void {
    const existing = diagnostics.get(block)
    if (existing === undefined || existing.container.childElementCount > 0) return
    clearDiagnostic(block)
    renderDiagnostic(block, raw)
  }

  /** One-time-per-block diagnostics: silent returns must be diagnosable
   * (the 1s sweep would otherwise spam the console every pass). */
  const warned = new WeakSet<Element>()
  function warnOnce(block: Element, message: string): void {
    if (warned.has(block)) return
    warned.add(block)
    console.warn(`[dsh-genui] ${message}`)
  }

  /**
   * 通过当前宿主会话发送 DOM 通道 action。
   *
   * @param block - 触发 action 的围栏元素
   * @param action - 组件声明的 action 名称
   * @param payload - 组件产生的交互数据
   */
  function sendActionForBlock(block: Element, action: string, payload: Record<string, unknown>): ReturnType<GenuiActionHandler> {
    const sessionId = sessionIdOf()
    if (sessionId === undefined) {
      warnOnce(block, `cannot resolve the viewed session; action "${action}" was not sent`)
      return trackSend('inline', undefined, payload.type === 'submit')
    }
    return sendAction(sessionId, action, payload)
  }

  function renderBlock(block: HTMLElement): void {
    if (block.hasAttribute(PROCESSED)) return
    if (isNativeCoveredCodeBlock(block)) return
    const row = rowOf(block)
    const settled = isSettled(block)
    const language = resolveFenceLanguage(block, candidate => sourceLanguages.get(candidate))
    const raw = rawOf(block)
    // DSH 可能在最终 DOM 隐去不支持高亮的语言；公开 ChatSnapshot 的原始 Markdown 是 language 来源。
    // 内容识别只在 source 暂不可用且 assistant 已结束时兜底，不覆盖已确认的 language 或无 language fence。
    const genericGenui = language === undefined && settled && isGenericGenuiFence(block, raw)
    if (language !== 'dsh-ui' && language !== 'svg' && !genericGenui) return
    if (!settled && language !== 'dsh-ui') return
    if (raw.trim() === '') {
      if (settled) warnOnce(block, `settled ${language ?? 'dsh-ui'} fence has an empty body; keeping the code block`)
      return
    }
    const mountKey = `mount:${++nextMountId}` as Key
    const { key, context } = contextOf(row, block, settled, false, mountKey)
    const acceptedLanguage = language === 'svg' ? 'svg' : 'dsh-ui'
    if (acceptedLanguage === 'dsh-ui') prefetchEnginesForRaw(raw)
    const scanner = acceptedLanguage === 'dsh-ui' && !settled ? new StreamingPartialScanner() : undefined
    const renderContext: GenuiFenceContext = scanner === undefined ? context : { ...context, scanner }
    const node: ReactNode | null = acceptedLanguage === 'svg'
      ? renderSvgFence(raw, key)
      : renderResolvedFenceNode(raw, key, renderContext)
    const resolution = scanner?.cachedResolution as FenceResolution | undefined
    // Null = no finished component yet (streaming half) or unrepairable: the
    // stock code block stays visible. A settled unrepairable body also gets a
    // VISIBLE diagnostic — console-only reporting left the defect invisible
    // to the author (issues #158/#172).
    let payload = node
    let skeletonSignature: string | undefined
    if (payload === null) {
      if (settled || !looksLikeGenuiInProgress(raw)) {
        if (settled) {
          renderDiagnostic(block, raw)
          warnOnce(block, 'settled dsh-ui fence body does not parse; keeping the code block')
        }
        return
      }
      // Reserve no inline space for a pending panel. The host code must
      // still be hidden before the panel's first full item is parsed.
      const next = inferSkeleton(raw)
      skeletonSignature = skeletonSignatureOf(next)
      payload = next.panel ? <Fragment key={key} /> : <GenuiSkeleton {...next} />
    }
    clearDiagnostic(block)
    // Mount FIRST, hide AFTER (issue #19): the stock block is only ever
    // hidden once a successfully mounted replacement stands next to it. A
    // mount failure leaves the original code block untouched — the final
    // answer can never be blanked by a half-completed takeover.
    const container = document.createElement('div')
    container.className = CONTAINER_CLASS
    block.after(container)
    let root: Root
    try {
      root = domRootFactory(container)
    } catch (error) {
      container.remove()
      warnOnce(block, `failed to create a React root for a dsh-ui fence (${error instanceof Error ? error.message : String(error)}); keeping the stock code block visible`)
      return
    }
    const handler: GenuiActionHandler = (action, payload) => sendActionForBlock(block, action, payload)
    try {
      root.render(wrapFenceNode(payload, context, handler, !settled))
    } catch (error) {
      try {
        root.unmount()
      } catch {
        // Best-effort cleanup; removing the container below restores the DOM.
      }
      container.remove()
      warnOnce(block, `failed to mount a dsh-ui fence (${error instanceof Error ? error.message : String(error)}); keeping the stock code block visible`)
      return
    }
    block.style.display = 'none'
    block.setAttribute(PROCESSED, '')
    mounts.set(block, {
      root,
      container,
      block,
      mountKey,
      handler,
      lastRaw: raw,
      lastSettled: settled,
      language: acceptedLanguage,
      lastNode: payload,
      skeleton: node === null,
      ...(skeletonSignature === undefined ? {} : { skeletonSignature }),
      ...(scanner === undefined ? {} : { scanner }),
      ...(resolution === undefined ? {} : { lastResolution: resolution }),
    })
    containerBlocks.set(container, block)
    observeExternalFence(block, container)
  }

  /** Queue a block for takeover. A block already taken over is skipped here:
   * its mounted replacement is maintained by the sweep's mount pass, not by a
   * second takeover. */
  function enqueueCandidate(block: Element | null | undefined): void {
    if (block === null || block === undefined) return
    if (block.hasAttribute(PROCESSED) || queuedCandidates.has(block)) return
    queuedCandidates.add(block)
    pendingCandidates.add(block as HTMLElement)
  }

  /**
   * Turn one changed node into fence candidates, scoped to the change: the
   * surface the node belongs to (a streaming body grows in place), the
   * tag-text span DSH Desktop presents a fence body as, and — for structural
   * changes — the new subtree itself. A streamed token of ordinary prose costs
   * one native `closest()` call; nothing walks the transcript.
   *
   *
   * Every candidate leaves through the gates a full scan applies: a mutation
   * must not reach a block the scan refuses (a message container with prose
   * next to the fence, a reasoning or tool row, plugin-owned DOM).
   *
   * @param target - the changed node (text, element, or added subtree root).
   * @param structural - true when the change can add a whole new subtree
   *     (childList, `data-streaming`), false for text-node growth.
   * @param deadline - sweep deadline in `performance.now()` terms; the
   *     subtree scan is deferred (the target stays dirty) once it has passed.
   */
  function enqueueMutationTarget(target: Node, structural: boolean, deadline: number): void {
    const element = target instanceof Element ? target : target.parentElement
    if (element === null) return
    // Plugin-owned DOM (our containers and diagnostics) holds no host fence.
    if (element.closest(SURFACE_EXCLUDES) !== null) return
    if (element.tagName === 'SPAN' && isTakeoverTagText(element)) enqueueCandidate(element)
    // A mid-body text update: the outermost surface the node sits in — the
    // same candidate the scan would pick — plus the structural backstop for
    // hosts whose surface class this build does not know.
    if (!nativeGate.isActive() || element.closest(CHAT_FLOW_ROOT) === null) {
      const context = element.closest(CODE_CONTEXT)
      if (context !== null) {
        const surface = outermostSurfaceOf(context)
        if (surface !== null && surfaceRejection(surface) === null) enqueueCandidate(surface)
        const pre = element.closest<HTMLElement>('pre')
        if (pre !== null) {
          const labeled = surfaceOf(pre)
          if (labeled !== null && surfaceRejection(labeled) === null) enqueueCandidate(labeled)
        }
      }
    }
    if (!structural) return
    // A changed node can carry a fence the node itself is not inside yet: a row
    // or a wrapper that arrived whole. `includeScope` makes the scan cover the
    // node and its descendants, so no shape depends on the rotation pass.
    if (performance.now() >= deadline) {
      // Budget spent: scanning waits for the next sweep instead of running
      // unbounded inside this one, and the target stays dirty.
      deferredScans.add(target)
      dirtyTargets.set(target, structural)
      return
    }
    const candidates = discoverFenceCandidates(element, { includeScope: true })
    // Newest first: a transcript-sized target (session switch, history load)
    // queues the whole conversation at once, and the tail in view has to be
    // mounted before the scrollback.
    for (let index = candidates.length - 1; index >= 0; index -= 1) enqueueCandidate(candidates[index])
  }

  /** Discovery for the nodes the observer collected, inside the sweep budget. */
  function resolveDirtyTargets(deadline: number): void {
    for (const [target, structural] of dirtyTargets) {
      if (performance.now() >= deadline) return
      dirtyTargets.delete(target)
      // A removed subtree holds nothing left to take over.
      if (!target.isConnected) continue
      // A target the budget deferred once scans now whatever the clock says:
      // deferral bounds one sweep, it never starves the queue.
      const force = deferredScans.delete(target)
      enqueueMutationTarget(target, structural, force ? Number.POSITIVE_INFINITY : deadline)
    }
  }

  /** Take queued candidates over, inside the sweep budget; the rest stays
   * queued for the next sweep. */
  function drainCandidates(deadline: number): void {
    for (const block of pendingCandidates) {
      if (performance.now() >= deadline) return
      pendingCandidates.delete(block)
      // "Queued" only holds until a block has been evaluated: a block that
      // stays a stock code block has to be re-discovered by the next change
      // to it (a streaming body growing a token at a time).
      queuedCandidates.delete(block)
      if (!block.isConnected) continue
      // Discovery is not a lease: source retries and frame yields let the
      // host move a candidate or turn its surface into a message container.
      // Reapply the same local gates immediately before first takeover. The
      // mounted-block maintenance path is unchanged, including streaming.
      const eligible = tagTextBodyOf(block) !== null
        ? isTakeoverTagText(block)
        : surfaceRejection(block) === null
      if (!eligible) {
        awaitingSource.delete(block)
        continue
      }
      renderBlock(block)
      noteSourceDecision(block)
    }
  }

  /** Remember (or forget) a candidate the DOM cannot name: the session source
   * may still call it dsh-ui once its snapshot resolves. */
  function noteSourceDecision(block: HTMLElement): void {
    if (block.hasAttribute(PROCESSED)
        || tagTextBodyOf(block) !== null
        || domLanguageOf(block) !== null
        || sourceLanguages.get(block) !== undefined) {
      awaitingSource.delete(block)
      return
    }
    if (awaitingSource.size >= DIRTY_TARGET_LIMIT) return
    awaitingSource.add(block)
  }

  /** Re-check the blocks that were waiting on source data. */
  function requeueAwaitingSource(): void {
    for (const block of Array.from(awaitingSource)) {
      awaitingSource.delete(block)
      if (!block.isConnected || block.hasAttribute(PROCESSED)) continue
      enqueueCandidate(block)
    }
  }

  /** Discovery or takeover left work behind: keep the frame loop going so a
   * restored transcript drains over the next frames instead of waiting for the
   * slow tick. */
  function keepDraining(): void {
    if (pendingCandidates.size > 0 || dirtyTargets.size > 0) schedule()
  }

  /** Record a changed node. Cheap by design: the discovery that turns it into
   * candidates belongs to the sweep, not to the mutation microtask. */
  function markDirty(node: Node, structural: boolean): void {
    if (disposed) return
    const element = node instanceof Element ? node : node.parentElement
    if (element === null) return
    if (element.closest(IGNORED_MUTATION_SCOPE) !== null) return
    const known = dirtyTargets.get(node)
    if (known === undefined) {
      if (dirtyTargets.size >= DIRTY_TARGET_LIMIT) return
      dirtyTargets.set(node, structural)
      return
    }
    // A node that changed structurally after a text-only change needs the
    // subtree pass as well.
    if (structural && !known) dirtyTargets.set(node, true)
  }

  /**
   * Belt-and-braces pass for what the observer cannot see: it watches
   * structure, text, and `data-streaming`, so a host that re-classes an
   * existing block into a code surface fires nothing at all. Rows are
   * re-checked in slices on the five-second rotation interval, so the
   * transcript is covered over a rotation instead of by one full-document
   * scan per maintenance pass. A host without rows (a bare span in a
   * projection) stays covered by the mutation path and full maintenance.
   */
  function rotationSweep(deadline: number): void {
    const rows = document.querySelectorAll<HTMLElement>(FLOW_ROW)
    const total = rows.length
    if (total === 0) return
    const step = Math.min(ROTATION_ROWS, total)
    let visited = 0
    for (let offset = 0; offset < step; offset += 1) {
      // This pass is belt-and-braces work: it yields the frame like every
      // other discovery pass, and the rest of the slice waits for the next
      // rotation tick.
      if (performance.now() >= deadline) break
      // Walk backwards from the transcript tail: the newest row is the one in
      // view while a fence is being written.
      const row = rows[total - 1 - ((rotationNext + offset) % total)]
      if (row === undefined) continue
      for (const candidate of discoverFenceCandidates(row)) enqueueCandidate(candidate)
      visited = offset + 1
    }
    rotationNext = (rotationNext + visited) % total
  }

  /** Mark the existing root owning a changed node, without scanning unrelated
   * blocks. Walking parents also covers unknown-class and tag-text surfaces. */
  function markOwnedAncestors(node: Node | null): void {
    for (let current = node; current !== null; current = current.parentNode) {
      const block = containerBlocks.get(current) ?? current
      if (!(block instanceof HTMLElement)) continue
      if (mounts.has(block)) dirtyMounts.add(block)
      if (diagnostics.has(block)) dirtyDiagnostics.add(block)
    }
  }

  /** Structural changes can remove/move a whole row. Query only that changed
   * subtree, including detached nodes; text updates never take this path. */
  function markOwnedSubtree(node: Node): void {
    markOwnedAncestors(node)
    if (!(node instanceof Element)) return
    // Plugin-owned children cannot contain host fences. The container itself
    // was already resolved above, including a detached/emptied container.
    if (containerBlocks.has(node) || node.closest(IGNORED_MUTATION_SCOPE) !== null) return
    for (const element of node.querySelectorAll(`[${PROCESSED}], .${CONTAINER_CLASS}, .${DIAGNOSTIC_CLASS}`)) {
      markOwnedAncestors(element)
    }
  }

  /** Pre-paint repair: the host's React re-renders during streaming can wipe
   * our foreign container or reset the hide. Re-apply the surgery in the
   * observer microtask (before paint) so raw JSON never flashes between
   * chunks; the rAF sweep re-renders React state at its own pace. */
  function repairSurgery(mountBlocks: Iterable<HTMLElement>, diagnosticBlocks: Iterable<HTMLElement>): void {
    // Diagnostics are plugin-owned DOM too: a host re-render that detaches or
    // empties their container must be repaired before paint.
    for (const block of diagnosticBlocks) {
      const diagnostic = diagnostics.get(block)
      if (diagnostic === undefined) continue
      if (!block.isConnected) {
        clearDiagnostic(block)
        continue
      }
      // This strip has already been validated. Reattachment needs no parse
      // and no React render inside the observer microtask.
      if (diagnostic.container.parentElement !== block.parentElement
          || diagnostic.container.nextElementSibling !== block) block.before(diagnostic.container)
      observeExternalFence(block, diagnostic.container)
    }
    for (const block of mountBlocks) {
      const mount = mounts.get(block)
      if (mount === undefined) continue
      // The host replaced the row: the stock block is gone but our foreign
      // container may still be attached. Drop the mount NOW (removes the
      // orphan container) instead of waiting for the sweep — the new block
      // will be taken over by the sweep's discovery pass.
      if (!block.isConnected) {
        unmountBlock(block)
        continue
      }
      // Re-attach the container BEFORE re-hiding (issue #19: never hide the
      // original while no mounted replacement stands next to it).
      if (mount.container.parentElement !== block.parentElement
          || mount.container.previousElementSibling !== block) {
        block.after(mount.container)
      }
      if (!mount.container.isConnected) {
        // Insertion failed (pathological host re-parent): surrender the
        // takeover and keep the raw stock block visible rather than leaving
        // it hidden with no replacement.
        block.style.display = ''
        block.removeAttribute(PROCESSED)
        mounts.delete(block)
        dirtyMounts.delete(block)
        containerBlocks.delete(mount.container)
        try {
          mount.root.unmount()
        } catch {
          // Best-effort; the detached container gets removed below.
        }
        mount.container.remove()
        warnOnce(block, 'dsh-ui replacement container could not be re-attached after a host re-render; restoring the stock code block')
        continue
      }
      if (block.style.display !== 'none') block.style.display = 'none'
      if (!block.hasAttribute(PROCESSED)) block.setAttribute(PROCESSED, '')
      observeExternalFence(block, mount.container)
    }
  }

  /** Sweep: drop dead mounts, re-render changed bodies (streaming growth and
   * the streaming→settled transition), repair surgery, re-check what the
   * session source may have unlocked, then take over the dsh-ui blocks
   * discovery queued — settled or still streaming. */
  function sweep(full = false): void {
    if (disposed) return
    if (full) invalidateDocumentTopology()
    sourceLanguages.beginSweep()
    const sourceSession = sourceSessionOf(ctx)
    const sessionId = sourceSession.available ? sourceSession.sessionId : undefined
    if (sourceSession.available) lastAvailableSessionId = sourceSession.sessionId
    syncChatSubscription(sessionId)
    // Source/session notifications are global invalidations, unlike DOM
    // updates. The 15-second full maintenance timer remains the safety net.
    const all = full || fullMaintenance || sourceChanged
    fullMaintenance = false
    const mountBlocks = Array.from(all ? mounts.keys() : dirtyMounts)
    const diagnosticBlocks = Array.from(all ? diagnostics.keys() : dirtyDiagnostics)
    dirtyMounts.clear()
    dirtyDiagnostics.clear()
    for (const block of mountBlocks) {
      const mount = mounts.get(block)
      if (mount === undefined) continue
      if (!block.isConnected) {
        unmountBlock(block)
        continue
      }
      const raw = rawOf(block)
      const settled = isSettled(block)
      const domLanguage = tagTextBodyOf(block) !== null ? 'dsh-ui' : domLanguageOf(block)
      // 宿主把围栏标签写成 `dsh-ui>` 这类带尾部标点的形态时，严格相等会让这条围栏
      // 永远停在代码块上（真实会话：一条消息内 182 处）。快照侧已在解析时规范化，
      // 这里再兜一层，覆盖 DOM 语言与历史缓存值两条路径。
      const language = resolveFenceLanguage(block, () => sourceLanguages.get(block))
      const sourceUnavailable = domLanguage === null
        && (!sourceSession.available || sourceLanguages.isSessionUnavailable())
      const validGenui = language === 'dsh-ui'
        || (language === undefined && settled && isGenericGenuiFence(block, raw))
      if (mount.language === 'svg' && language !== 'svg') {
        unmountBlock(block)
        continue
      }
      if (mount.language === 'dsh-ui' && !validGenui && !sourceUnavailable) {
        unmountBlock(block)
        continue
      }
      // A host re-render can also wipe the CONTENT of our container while
      // leaving the node in place. An inline mount whose container came back
      // empty (and was not empty by design — panel roots are) must be
      // re-rendered, otherwise the block stays hidden behind an empty box.
      const contentWiped = !isPanelRoot(mount.lastNode) && mount.container.childElementCount === 0
      if (mount.lastRaw !== raw || mount.lastSettled !== settled || contentWiped) {
        if (mount.language === 'dsh-ui') prefetchEnginesForRaw(raw)
        const anchor = rowOf(block)
        const { key, context } = contextOf(anchor, block, settled, true, mount.mountKey)
        if (mount.language === 'dsh-ui' && !settled && mount.scanner === undefined) {
          mount.scanner = new StreamingPartialScanner()
        }
        const activeScanner = mount.language === 'dsh-ui' && !settled ? mount.scanner : undefined
        const renderContext: GenuiFenceContext = activeScanner === undefined ? context : { ...context, scanner: activeScanner }
        const node = mount.language === 'svg'
          ? renderSvgFence(raw, key)
          : renderResolvedFenceNode(raw, key, renderContext)
        const resolution = activeScanner?.cachedResolution as FenceResolution | undefined
        if (node === null) {
          if (!settled) {
            if (mount.skeleton) {
              // Still streaming in skeleton phase: refresh skeleton metadata
              // when title/columns/chartKind/lines arrive (deduped by signature),
              // or drop the skeleton to an empty panel root if `panel: true`
              // appears mid-stream.
              const next = inferSkeleton(raw)
              if (next.panel === true) {
                cancelSwapTransition(mount.container)
                const emptyPanel = <Fragment key={key} />
                mount.root.render(emptyPanel)
                mount.lastNode = emptyPanel
                mount.skeleton = false
                mount.skeletonSignature = undefined
                mount.lastRaw = raw
                mount.lastSettled = settled
                mount.lastResolution = resolution
                continue
              }
              if (next.shape !== 'generic') {
                const sig = skeletonSignatureOf(next)
                if (sig !== mount.skeletonSignature) {
                  const nextSkeleton = <GenuiSkeleton {...next} />
                  mount.root.render(wrapFenceNode(nextSkeleton, context, mount.handler, true))
                  mount.lastNode = nextSkeleton
                  mount.skeletonSignature = sig
                }
              }
              mount.lastRaw = raw
              mount.lastSettled = settled
              mount.lastResolution = resolution
              continue
            }
            if (!mount.lastSettled) {
              // Still streaming and already rendered a valid component in this
              // streaming session: retain the previous valid frame (and user
              // interaction state) across transient unparseable chunks instead
              // of unmounting. (A settled→streaming slot reuse falls through so
              // the new streaming fence can mount its own skeleton.)
              mount.lastRaw = raw
              mount.lastSettled = settled
              continue
            }
          }
          // Settled (or reused slot switching from settled to streaming) and unparseable:
          // restore the raw code block (next sweep can mount a fresh skeleton if streaming).
          unmountBlock(block)
          continue
        }
        // Zero-change fast path: cached FenceResolution reference, settled
        // state, and DOM integrity are unchanged — skip redundant React render.
        if (
          !mount.skeleton
          && !contentWiped
          && mount.lastSettled === settled
          && resolution !== undefined
          && resolution === mount.lastResolution
        ) {
          mount.lastRaw = raw
          continue
        }
        if (contentWiped) {
          cancelSwapTransition(mount.container)
          // The old root's fiber bookkeeping points at children the host
          // already removed — re-rendering it can throw removeChild errors
          // on missing nodes. Rebuild the mount in place: fresh container +
          // fresh root, block re-hidden only after the replacement exists.
          try {
            mount.root.unmount()
          } catch {
            // The host's wipe already invalidated the tree; the fresh root
            // below is the recovery, not the old one.
          }
          const fresh = document.createElement('div')
          fresh.className = CONTAINER_CLASS
          containerBlocks.delete(mount.container)
          mount.container.remove()
          block.after(fresh)
          try {
            const freshRoot = domRootFactory(fresh)
            freshRoot.render(wrapFenceNode(node, context, mount.handler, !settled))
            mount.root = freshRoot
            mount.container = fresh
            containerBlocks.set(fresh, block)
          } catch (error) {
            // Never leave the stock block hidden behind a broken root:
            // restore the raw code block and drop the mount (issue #19).
            fresh.remove()
            block.style.display = ''
            block.removeAttribute(PROCESSED)
            mounts.delete(block)
            warnOnce(block, `failed to rebuild a wiped dsh-ui mount (${error instanceof Error ? error.message : String(error)}); restoring the stock code block`)
            continue
          }
        } else {
          try {
            const render = (): void => { mount.root.render(wrapFenceNode(node, context, mount.handler, !settled)) }
            // The skeleton leaving is the moment the reader notices: cross-fade
            // it into the component instead of cutting. Subsequent streaming
            // updates interrupt any active transition immediately so new items
            // are never clipped by the 220ms height lock.
            if (mount.skeleton && !isPanelRoot(node)) swapWithTransition(mount.container, render)
            else {
              cancelSwapTransition(mount.container)
              render()
            }
          } catch (error) {
            // Never leave the stock block hidden behind a broken root: restore
            // the raw code block and drop the mount (issue #19).
            unmountBlock(block)
            warnOnce(block, `failed to re-render a dsh-ui fence (${error instanceof Error ? error.message : String(error)}); restoring the stock code block`)
            continue
          }
        }
        mount.lastRaw = raw
        mount.lastSettled = settled
        mount.lastNode = node
        mount.skeleton = false
        mount.skeletonSignature = undefined
        mount.lastResolution = resolution
        if (settled) mount.scanner = undefined
      }
    }
    repairSurgery(mountBlocks, diagnosticBlocks)
    // Diagnostics for blocks that are gone or were taken over must go with
    // them; one whose DOM the host wiped is rebuilt here (sweep cadence, never
    // inside the mutation callback).
    for (const block of diagnosticBlocks) {
      const diagnostic = diagnostics.get(block)
      if (diagnostic === undefined) continue
      if (!block.isConnected || block.hasAttribute(PROCESSED)) {
        clearDiagnostic(block)
        continue
      }
      // Same re-verification the takeover path does: a settled block whose
      // label is no longer dsh-ui is somebody else's fence, so our explanation
      // would be about the wrong block.
      if (isSettled(block)) {
        const language = resolveFenceLanguage(block, candidate => sourceLanguages.get(candidate))
        if (language !== 'dsh-ui' && !(language === undefined && isGenericGenuiFence(block, rawOf(block)))) {
          clearDiagnostic(block)
          continue
        }
      }
      rebuildWipedDiagnostic(block, diagnostic.raw)
    }
    // Discovery and takeover share one budget: an unbounded pass here is what
    // made a long session stall (every sweep re-read the whole transcript).
    if (sourceChanged) {
      sourceChanged = false
      requeueAwaitingSource()
    }
    const deadline = performance.now() + SWEEP_BUDGET_MS
    resolveDirtyTargets(deadline)
    drainCandidates(deadline)
    keepDraining()
  }

  const schedule = (): void => {
    if (disposed || document.hidden || rafId !== null) return
    rafId = requestAnimationFrame(() => {
      rafId = null
      if (disposed || document.hidden) return
      sweep()
    })
  }

  const unsubscribeNativeGate = nativeGate.subscribe(() => {
    if (disposed) return
    invalidateDocumentTopology()
    if (nativeGate.isActive()) {
      for (const block of Array.from(mounts.keys())) {
        if (isNativeCoveredCodeBlock(block)) unmountBlock(block)
      }
      for (const block of Array.from(diagnostics.keys())) {
        if (isNativeCoveredCodeBlock(block)) clearDiagnostic(block)
      }
      for (const block of Array.from(pendingCandidates)) {
        if (isNativeCoveredCodeBlock(block)) {
          pendingCandidates.delete(block)
          queuedCandidates.delete(block)
        }
      }
      for (const block of Array.from(awaitingSource)) {
        if (isNativeCoveredCodeBlock(block)) awaitingSource.delete(block)
      }
      return
    }
    const candidates = discoverFenceCandidates()
    for (let index = candidates.length - 1; index >= 0; index -= 1) enqueueCandidate(candidates[index])
    sweep(true)
  })

  const unsubscribeSessions = typeof ctx.sessions.list.subscribe === 'function'
    ? ctx.sessions.list.subscribe(() => {
      refreshObserverRoots()
      fullMaintenance = true
      schedule()
    })
    : undefined

  let observedRoots: ParentNode[] = []
  const externalRoots = new Set<Element>()

  function handleMutations(records: MutationRecord[]): void {
    if (disposed || records.length === 0) return
    const documentFallback = observedRoots.length === 1 && observedRoots[0] === document
    let observerRootsMayHaveChanged = false
    // A container the host emptied is repair work wherever it sits, and the
    // removal is the only record that carries it: mark those first.
    let relevant = false
    // Restore detached roots before paint, retaining input and pending actions.
    // The latest removal owns the current tree if several commits were batched.
    for (const record of [...records].reverse()) {
      if (record.removedNodes.length === 0 || record.target.childNodes.length > 0) continue
      const target = record.target
      const owner = containerBlocks.get(target)
      const mount = owner === undefined ? undefined : mounts.get(owner)
      if (mount !== undefined && mount.container === target) {
        dirtyMounts.add(mount.block)
        relevant = true
        if (!mount.block.isConnected || isPanelRoot(mount.lastNode)) continue
        mount.container.append(...record.removedNodes)
        continue
      }
      // The same surgery for a visible diagnostic the host emptied: re-append
      // its own nodes instead of leaving the author without an explanation.
      const diagnostic = owner === undefined ? undefined : diagnostics.get(owner)
      if (diagnostic !== undefined && diagnostic.container === target) {
        dirtyDiagnostics.add(owner!)
        relevant = true
        diagnostic.container.append(...record.removedNodes)
      }
    }
    // Filter each record, not just the batch: a simultaneous composer or
    // plugin commit must not turn an unrelated subtree into maintenance work.
    for (const record of records) {
      const element = record.target instanceof Element ? record.target : record.target.parentElement

      if (record.type === 'attributes'
        && ((documentFallback && record.attributeName === 'data-chat-flow')
          || (!documentFallback
            && observedRoots.includes(record.target as ParentNode)
            && (record.attributeName === 'data-chat-flow' || record.attributeName === 'data-chat-flow-kind')))) {
        observerRootsMayHaveChanged = true
      }
      // Without the document root, a transcript branch that appears outside
      // every observed root is invisible to this observer — that is how a
      // node prepended to `body` (or moved out of the transcript) silently
      // never got a fence taken over. An added/removed transcript root or a
      // standalone assistant row inside an observed root rebinds the
      // observer to it; anything landing outside the roots entirely never
      // produces a record here and is covered by the body-level discovery
      // observer instead.
      if (!documentFallback && record.type === 'childList') {
        for (const node of [...record.addedNodes, ...record.removedNodes]) {
          if (!(node instanceof Element)) continue
          if (node.matches(`${CHAT_FLOW_ROOT}, ${ASSISTANT_FLOW_ROW}`)
            || node.querySelector(`${CHAT_FLOW_ROOT}, ${ASSISTANT_FLOW_ROW}`) !== null) {
            observerRootsMayHaveChanged = true
            break
          }
        }
      }
      if (documentFallback && record.type === 'childList') {
        for (const node of [...record.addedNodes, ...record.removedNodes]) {
          if (!(node instanceof Element)) continue
          if (node.matches(CHAT_FLOW_ROOT)
            || (node.childElementCount > 0 && node.querySelector(CHAT_FLOW_ROOT) !== null)) {
            observerRootsMayHaveChanged = true
            break
          }
        }
      }

      // A host can reset the inline hide on an already-mounted code block.
      // Observe only the style attribute in transcript roots and repair only
      // mounted blocks; unrelated layout styles never schedule fence work.
      if (record.type === 'attributes' && record.attributeName === 'style') {
        const block = record.target instanceof HTMLElement ? record.target : null
        if (block !== null && mounts.has(block) && block.isConnected && block.style.display !== 'none') {
          dirtyMounts.add(block)
          relevant = true
        }
        continue
      }

      // Membership-changing host attributes matter even after they put the
      // target in an excluded subtree. Ignore our own React class commits.
      if (record.type === 'attributes' && record.attributeName !== 'class') invalidateDocumentMutation(record)
      if (element !== null && element.closest(IGNORED_MUTATION_SCOPE) !== null) continue
      relevant = true
      if (record.type !== 'attributes' || record.attributeName === 'class') invalidateDocumentMutation(record)
      markOwnedAncestors(record.target)
      if (record.type === 'characterData') {
        markDirty(record.target, false)
        continue
      }
      if (record.type === 'childList') {
        // The target matters even when no nodes were added (an emptied body
        // or removed banner). Skip layout-only targets: our own root writes
        // must not spend discovery budget ahead of pending takeovers.
        // Neighbors catch insertion between block/root.
        if (element !== null && (element.tagName === 'SPAN' || element.closest(CODE_CONTEXT) !== null)) {
          markDirty(record.target, false)
        }
        markOwnedAncestors(record.previousSibling)
        markOwnedAncestors(record.nextSibling)
        for (const node of record.removedNodes) markOwnedSubtree(node)
        for (const node of record.addedNodes) {
          markOwnedSubtree(node)
          markDirty(node, true)
        }
        continue
      }
      // Host metadata applies to all mounted descendants of its row/surface.
      markOwnedSubtree(record.target)
      markDirty(record.target, true)
    }
    if (relevant) {
      // Pre-paint surgery stays synchronous, but only for affected roots.
      // Keep their dirty flags for the subsequent React maintenance sweep.
      repairSurgery(Array.from(dirtyMounts), Array.from(dirtyDiagnostics))
      schedule()
    }
    if (observerRootsMayHaveChanged) refreshObserverRoots()
  }

  const observerOptions: MutationObserverInit = {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: FENCE_ATTRIBUTES,
    // React streams tokens as text-node updates: without characterData the
    // observer would only fire on structural changes and miss body growth.
    characterData: true,
  }
  const observer = new MutationObserver(handleMutations)

  /** Observe outer transcript roots and standalone assistant rows (for side chats). */
  function findObserverRoots(): ParentNode[] {
    const candidates = Array.from(document.querySelectorAll<HTMLElement>(`${CHAT_FLOW_ROOT}, ${ASSISTANT_FLOW_ROW}`))
    const flowRoots = candidates.filter(candidate => {
      if (!candidate.matches(CHAT_FLOW_ROOT) || candidate.closest(IGNORED_MUTATION_SCOPE) !== null) return false
      for (let parent = candidate.parentElement; parent !== null; parent = parent.parentElement) {
        if (parent.matches(CHAT_FLOW_ROOT)) return false
      }
      return true
    })
    // Preserve bare projections and older hosts that do not expose a transcript root.
    if (flowRoots.length === 0) return [document]

    const roots: ParentNode[] = [...flowRoots]
    for (const candidate of candidates) {
      if (!candidate.matches(ASSISTANT_FLOW_ROW)) continue
      if (candidate.closest(CHAT_FLOW_ROOT) !== null) continue
      if (candidate.closest(IGNORED_MUTATION_SCOPE) !== null) continue
      if (candidate.parentElement?.closest(ASSISTANT_FLOW_ROW)) continue
      roots.push(candidate)
    }
    for (const root of externalRoots) {
      if (!root.isConnected) externalRoots.delete(root)
      else if (!roots.some(existing => existing instanceof Element && existing.contains(root))) roots.push(root)
    }
    return roots
  }

  /** Keep discovered projections live without observing unrelated body subtrees. */
  function observeExternalScope(scope: Element): void {
    if (observedRoots.some(root => root === document || (root instanceof Element && root.contains(scope)))) return
    externalRoots.add(scope)
    observedRoots.push(scope)
    observer.observe(scope, observerOptions)
    observeStreamingAncestors(scope)
  }

  /** Completion can live above the narrow content root; watch only its marker. */
  function observeStreamingAncestors(scope: ParentNode): void {
    if (!(scope instanceof Element)) return
    for (let parent = scope.parentElement; parent !== null; parent = parent.parentElement) {
      if (!observedRoots.includes(parent)) {
        observer.observe(parent, { attributes: true, attributeFilter: ['data-streaming'] })
      }
    }
  }

  function observeExternalFence(block: HTMLElement, container: HTMLElement): void {
    if (observedRoots.some(root => root === document
      || (root instanceof Element && !externalRoots.has(root) && root.contains(block)))) return
    observeStreamingAncestors(block)
    const parent = block.parentElement
    if (parent !== null && parent !== document.body
      && !observedRoots.some(root => root instanceof Element && parent.contains(root))) {
      observeExternalScope(parent)
    } else {
      // Direct body children have no narrow common parent. Watch the source
      // and its replacement separately, including container-wipe recovery.
      observeExternalScope(block)
      observeExternalScope(container)
    }
  }

  function sameObserverRoots(left: readonly ParentNode[], right: readonly ParentNode[]): boolean {
    return left.length === right.length && left.every(root => right.includes(root))
  }

  /** A subtree added outside every observed root that can hold a fence.
   * Surface markers and the `<pre>` of the structural backstop are free; the
   * promise is only that the caller already gated on `dsh` label text, so the
   * label/tag-text checks below cost nothing on ordinary page chrome. */
  function looksLikeBareFence(node: Element): boolean {
    if (node.matches(OUTSIDE_ROOT_FENCE_HINT) || node.querySelector(OUTSIDE_ROOT_FENCE_HINT) !== null) return true
    if (node.querySelector('pre') !== null) return true
    if (node.tagName === 'SPAN' && isTakeoverTagText(node)) return true
    if (node.querySelector('span') === null) return false
    return [...node.querySelectorAll('span')].some(span => isTakeoverTagText(span))
  }

  /** An element carrying text a fence label or body could sit in. Layout and
   * container churn outside the transcript skips the subtree scan above. */
  function containsFenceText(node: Element): boolean {
    return /dsh/iu.test(node.textContent ?? '')
  }

  /** Body-level discovery for fences that land OUTSIDE every observed root.
   *
   * A MutationObserver only reports mutations inside the nodes it observes,
   * so while the transcript roots are bound a fixture prepended straight to
   * `body` produces no record at all (not even a body record) — the e2e smoke
   * fences stayed stock code blocks until the 15s failure. This second
   * observer is bound to the body's direct-child list only (never `subtree`),
   * with no attributes and no text: transcript renders, streaming, and
   * composer input cost it nothing. A direct child of the body that is not
   * (and does not wrap) an observed transcript root is exactly the outside
   * case; an accepted projection receives its own persistent local observer
   * and enters the normal discovery queue. Only direct children are inspected, so a
   * deep page commit is still not re-read. */
  function handleOutsideMutations(records: MutationRecord[]): void {
    if (disposed) return
    let found = false
    for (const record of records) {
      if (record.type !== 'childList') continue
      // A known projection can move with its wrapper. Its own subtree stays
      // unchanged, so the body removal is the notification to bind new ancestors.
      for (const node of record.removedNodes) {
        if (!(node instanceof Element)
          || ![...externalRoots].some(root => node.contains(root))) continue
        markOwnedSubtree(node)
        found = true
      }
      for (const node of record.addedNodes) {
        if (!(node instanceof Element)) continue
        if (observedRoots.some(root => root === node || (root instanceof Element && node.contains(root)))) continue
        if (containsFenceText(node) && looksLikeBareFence(node)) {
          if (node.closest(IGNORED_MUTATION_SCOPE) !== null) continue
          observeExternalScope(node)
          markDirty(node, true)
          found = true
        }
      }
    }
    if (found) {
      repairSurgery(Array.from(dirtyMounts), Array.from(dirtyDiagnostics))
      schedule()
    }
  }
  const outsideObserver = new MutationObserver(handleOutsideMutations)
  const outsideObserverOptions: MutationObserverInit = { childList: true }

  /** Lightweight event-driven root lifecycle observer replacing 200ms polling.
   * Watches only `document.body` (when not in documentFallback mode) for root
   * additions/removals and `data-chat-flow`/`data-chat-flow-kind` attribute
   * changes; skips characterData and mutations already inside observed roots. */
  const ROOT_SELECTOR = `${CHAT_FLOW_ROOT}, ${ASSISTANT_FLOW_ROW}`
  function isInsideObservedRoot(node: Node): boolean {
    return observedRoots.some(root => root instanceof Element && root.contains(node))
  }
  function handleRootMutations(records: MutationRecord[]): void {
    if (disposed || document.hidden || records.length === 0) return
    let needsRebind = false
    for (const record of records) {
      if (record.type === 'attributes') {
        const target = record.target instanceof Element ? record.target : null
        if (target !== null
          && target.closest(IGNORED_MUTATION_SCOPE) === null
          && !observedRoots.some(root => root instanceof Element && root !== target && root.contains(target))) {
          needsRebind = true
          break
        }
        continue
      }
      if (record.type !== 'childList') continue
      const target = record.target instanceof Element ? record.target : record.target.parentElement
      if (target !== null && (target.closest(IGNORED_MUTATION_SCOPE) !== null || isInsideObservedRoot(target))) continue
      for (const node of record.removedNodes) {
        if (!(node instanceof Element)) continue
        if (observedRoots.some(root => root === node || (root instanceof Element && node.contains(root)))) {
          needsRebind = true
          break
        }
      }
      if (needsRebind) break
      for (const node of record.addedNodes) {
        if (!(node instanceof Element)) continue
        if (node.closest(IGNORED_MUTATION_SCOPE) !== null) continue
        if (node.matches(ROOT_SELECTOR) || (node.childElementCount > 0 && node.querySelector(ROOT_SELECTOR) !== null)) {
          needsRebind = true
          break
        }
      }
      if (needsRebind) break
    }
    if (needsRebind) refreshObserverRoots()
  }
  const rootObserver = new MutationObserver(handleRootMutations)
  const rootObserverOptions: MutationObserverInit = {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['data-chat-flow', 'data-chat-flow-kind'],
  }

  /** Bind root lifecycle observer to body only while non-document roots are observed. */
  function refreshRootObserver(): void {
    rootObserver.takeRecords()
    rootObserver.disconnect()
    if (observedRoots.length === 1 && observedRoots[0] === document) return
    if (document.body !== null) rootObserver.observe(document.body, rootObserverOptions)
  }

  /** Bind outside-root discovery to the body while transcript roots are observed. */
  function refreshOutsideObserver(): void {
    const pending = outsideObserver.takeRecords()
    if (pending.length > 0) handleOutsideMutations(pending)
    outsideObserver.disconnect()
    if (observedRoots.length === 1 && observedRoots[0] === document) return
    if (document.body !== null) outsideObserver.observe(document.body, outsideObserverOptions)
  }

  /** Rebind only when the host adds, removes, or replaces an observed root. */
  function refreshObserverRoots(scanAdded = true): void {
    if (disposed) return
    const nextRoots = findObserverRoots()
    if (sameObserverRoots(observedRoots, nextRoots)) return

    // Do not discard host changes queued on the old roots while rebinding.
    const pending = observer.takeRecords()
    if (pending.length > 0) handleMutations(pending)

    const previousRoots = observedRoots
    const previousSet = new Set(previousRoots)
    const nextSet = new Set(nextRoots)
    const addedRoots = nextRoots.filter(root => !previousSet.has(root))
    const removedRoots = previousRoots.filter(root => !nextSet.has(root))

    observer.disconnect()
    observedRoots = nextRoots
    for (const root of observedRoots) {
      observer.observe(root, observerOptions)
      observeStreamingAncestors(root)
    }
    refreshOutsideObserver()
    refreshRootObserver()

    if (removedRoots.length > 0) {
      // A removed root may contain mounted blocks that must be restored.
      fullMaintenance = true
      invalidateDocumentTopology()
    } else if (addedRoots.length > 0) {
      invalidateDocumentTopology()
    }

    if (scanAdded) {
      for (const root of addedRoots) {
        const candidates = discoverFenceCandidates(root, { includeScope: root instanceof Element })
        for (let index = candidates.length - 1; index >= 0; index -= 1) {
          enqueueCandidate(candidates[index])
        }
      }
    }
    if (scanAdded && (addedRoots.length > 0 || removedRoots.length > 0)) schedule()
  }

  // Bind the initial roots before the initial full discovery pass.
  refreshObserverRoots(false)
  const maintenanceInterval = window.setInterval(() => {
    if (document.hidden) return
    refreshObserverRoots()
    sweep(true)
  }, FULL_MAINTENANCE_MS)
  const rotationInterval = window.setInterval(() => {
    if (document.hidden) return
    rotationSweep(performance.now() + SWEEP_BUDGET_MS)
    keepDraining()
  }, ROTATION_MS)
  const onVisibilityChange = (): void => {
    if (document.hidden) return
    const pending = observer.takeRecords()
    if (pending.length > 0) handleMutations(pending)
    rootObserver.takeRecords()
    refreshObserverRoots()
    fullMaintenance = true
    invalidateDocumentTopology()
    schedule()
    if (unsubscribeChat === undefined) scheduleSourceRetry()
  }
  document.addEventListener('visibilitychange', onVisibilityChange)

  // Initial scan: the transcript is already on screen and no mutation will
  // fire for it. Newest first, so what is in view mounts within the first
  // frames while the scrollback drains from the queue. It is one synchronous
  // pass by design — the budget below bounds discovery, not a single subtree
  // query, and a session switch must not leave raw spec on screen.
  syncChatSubscription(sessionIdOf())
  const initial = discoverFenceCandidates()
  documentFences = new Map(initial.map(candidate => [candidate, 0]))
  for (let index = initial.length - 1; index >= 0; index -= 1) enqueueCandidate(initial[index])
  sweep()

  return () => {
    disposed = true
    unsubscribeNativeGate()
    observer.disconnect()
    outsideObserver.disconnect()
    rootObserver.takeRecords()
    rootObserver.disconnect()
    externalRoots.clear()
    document.removeEventListener('visibilitychange', onVisibilityChange)
    if (sourceRetryTimer !== null) window.clearTimeout(sourceRetryTimer)
    window.clearInterval(maintenanceInterval)
    window.clearInterval(rotationInterval)
    unsubscribeSessions?.()
    unsubscribeChat?.()
    unsubscribeChat = undefined
    if (rafId !== null) {
      cancelAnimationFrame(rafId)
      rafId = null
    }
    dirtyTargets.clear()
    dirtyMounts.clear()
    dirtyDiagnostics.clear()
    pendingCandidates.clear()
    awaitingSource.clear()
    invalidateDocumentTopology()
    for (const block of Array.from(mounts.keys())) unmountBlock(block)
    for (const block of Array.from(diagnostics.keys())) clearDiagnostic(block)
  }
}
