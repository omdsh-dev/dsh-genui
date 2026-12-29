/**
 * Interaction-state store: durable per-block GenUI interaction state
 * (radio answers, checkbox groups, submit lock, input/textarea values) in
 * localStorage.
 *
 * LOCAL-FIRST persistence: a ```dsh-ui block's interactive state survives
 * page refresh and session reopen because it is keyed by
 * `session + block slot + content fingerprint` — replaying the same message
 * (same content) restores the exact state, while NEW content (换题, edited
 * spec) gets a fresh key and thus a clean slate. Different messages never
 * share state because their content fingerprints differ.
 *
 * Bounded: at most MAX_BLOCKS entries, LRU-evicted on write; each block's
 * payload is small (answer maps + a few field values).
 * @module @changfenhuang/dsh-genui/client/interaction-store
 */

/** Bounded, non-form focus context silently recorded when clicking a chart/table/diagram item. */
export interface ViewFocusContext {
  nodeId?: string
  nodeType: 'chart' | 'echart' | 'table' | 'diagram'
  label: string
  value?: string
}

/** Durable state of one UI block. */
export interface BlockInteractionState {
  /** group → chosen option label (radio aggregation answers). */
  answers?: Record<string, string>
  /** group → 已选的来源文案模板（复选框稳定身份）。空数组表示用户已清空选项，刷新后不恢复默认勾选。 */
  multiAnswers?: Record<string, string[]>
  /** True after a local grading: the paper stays graded across refresh. */
  locked?: boolean
  /** field id → current value (input/textarea with an `id`). */
  fields?: Record<string, string>
  /** visual id@fingerprint or id@stable → serialized bounded JSON state (≤ 16 KiB). */
  visualStates?: Record<string, string>
  /** quiz key → chosen option index. */
  quizAnswers?: Record<string, number>
  /** Identity of each answered question, including the order of its choices. */
  quizVersions?: Record<string, string>
  /** Latest sanitized data-point or table-row selection for refine / continue drafts (never part of form submit). */
  viewFocus?: ViewFocusContext
}

const STORE_KEY = 'dsh.genui.interaction'
/** Max tracked blocks; LRU eviction keeps the store bounded. */
const MAX_BLOCKS = 200

interface StoreShape {
  /** Block keys in most-recently-written order (index 0 = newest). */
  order: string[]
  blocks: Record<string, BlockInteractionState>
}

let persistWarned = false
let cachedRaw: string | null | undefined = undefined
let cachedStore: StoreShape | null = null
const clearEpochs = new Map<string, number>()

function invalidateStoreCache(): void {
  cachedRaw = undefined
  cachedStore = null
}

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('storage', (event: StorageEvent) => {
    if (event.key === STORE_KEY || event.key === null) invalidateStoreCache()
  })
}

/** Return the monotonic clear epoch for a state key (0 if never cleared). */
export function getBlockClearEpoch(stateKey: string): number {
  return clearEpochs.get(stateKey) ?? 0
}

function warnPersistFailure(reason: string): void {
  if (persistWarned) return
  persistWarned = true
  console.warn(`[dsh-genui] ${reason}`)
}

/**
 * Determine whether a block interaction state has no meaningful user changes.
 * Explicit clears (`fields: { id: '' }` or `multiAnswers: { g: [] }`) are
 * intentionally treated as non-empty so defaults do not resurrect on reload.
 */
export function isEmptyBlockState(state: BlockInteractionState | null | undefined): boolean {
  if (state === null || state === undefined) return true
  if (state.locked === true) return false
  if (state.answers !== undefined && Object.keys(state.answers).length > 0) return false
  if (state.multiAnswers !== undefined && Object.keys(state.multiAnswers).length > 0) return false
  if (state.fields !== undefined && Object.keys(state.fields).length > 0) return false
  if (state.visualStates !== undefined && Object.keys(state.visualStates).length > 0) return false
  if (state.quizAnswers !== undefined && Object.keys(state.quizAnswers).length > 0) return false
  if (state.viewFocus !== undefined && state.viewFocus.label.trim() !== '') return false
  return true
}

/** Detect browser storage quota errors across Chromium, Firefox, Safari, and jsdom. */
export function isQuotaExceededError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false
  const candidate = error as { name?: unknown; code?: unknown }
  if (candidate.name === 'QuotaExceededError' || candidate.name === 'NS_ERROR_DOM_QUOTA_REACHED') return true
  if (candidate.code === 22 || candidate.code === 1014) return true
  return false
}

function emptyStore(): StoreShape {
  return { order: [], blocks: {} }
}

function readStore(): StoreShape {
  try {
    const raw = localStorage.getItem(STORE_KEY)
    if (cachedStore !== null && raw === cachedRaw) return cachedStore
    if (raw === null) {
      const empty = emptyStore()
      cachedRaw = null
      cachedStore = empty
      return empty
    }
    const parsed = JSON.parse(raw) as Partial<StoreShape>
    if (!Array.isArray(parsed.order) || typeof parsed.blocks !== 'object' || parsed.blocks === null) {
      const empty = emptyStore()
      cachedRaw = raw
      cachedStore = empty
      return empty
    }
    const store: StoreShape = {
      order: parsed.order.filter(k => typeof k === 'string'),
      blocks: parsed.blocks as Record<string, BlockInteractionState>,
    }
    cachedRaw = raw
    cachedStore = store
    return store
  } catch {
    invalidateStoreCache()
    return emptyStore()
  }
}

function writeStore(store: StoreShape, protectedKey?: string): void {
  const { order, blocks } = store
  let batchSize = 1
  while (true) {
    try {
      const serialized = JSON.stringify({ order, blocks })
      localStorage.setItem(STORE_KEY, serialized)
      cachedRaw = serialized
      cachedStore = { order, blocks }
      return
    } catch (error) {
      if (!isQuotaExceededError(error)) {
        // Privacy-mode or disabled storage failures are non-fatal: interaction
        // stays live in memory, only persistence is skipped.
        warnPersistFailure('interaction state persistence unavailable; keeping state in memory.')
        return
      }
      let evictableCount = 0
      for (let i = 0; i < order.length; i++) {
        if (order[i] !== protectedKey) evictableCount += 1
      }
      if (evictableCount === 0) {
        warnPersistFailure('localStorage quota exceeded; unable to persist interaction state.')
        return
      }
      let toEvict = Math.max(1, Math.min(batchSize, Math.floor(evictableCount / 2)))
      for (let i = order.length - 1; i >= 0 && toEvict > 0; i--) {
        const candidate = order[i]!
        if (candidate !== protectedKey) {
          order.splice(i, 1)
          delete blocks[candidate]
          toEvict -= 1
        }
      }
      batchSize *= 2
    }
  }
}

/** Load a block's durable state, or null when absent/corrupt. */
export function loadBlockState(stateKey: string): BlockInteractionState | null {
  if (stateKey === '') return null
  const store = readStore()
  return store.blocks[stateKey] ?? null
}

/** Save a block's durable state (LRU: touched keys move to the front). */
export function saveBlockState(stateKey: string, state: BlockInteractionState): void {
  if (stateKey === '') return
  if (isEmptyBlockState(state)) {
    clearBlockState(stateKey)
    return
  }
  const store = readStore()
  const order = store.order.filter(k => k !== stateKey)
  order.unshift(stateKey)
  const blocks = { ...store.blocks, [stateKey]: state }
  while (order.length > MAX_BLOCKS) {
    const evicted = order.pop()
    if (evicted !== undefined) delete blocks[evicted]
  }
  writeStore({ order, blocks }, stateKey)
}

/** Forget a block's durable state (e.g. after a reset-to-empty). */
export function clearBlockState(stateKey: string): void {
  if (stateKey === '') return
  clearEpochs.set(stateKey, (clearEpochs.get(stateKey) ?? 0) + 1)
  const store = readStore()
  if (!(stateKey in store.blocks)) return
  const blocks = { ...store.blocks }
  delete blocks[stateKey]
  writeStore({ order: store.order.filter(k => k !== stateKey), blocks })
}

/**
 * Deterministic content fingerprint (djb2) for a block's raw fence body.
 * Two render passes of the SAME content share a fingerprint (state restores);
 * edited content gets a new one (fresh state). Not a security hash — the
 * store only uses it for equality/identity.
 */
export function fingerprint(raw: string): string {
  let h = 5381
  for (let i = 0; i < raw.length; i++) {
    h = ((h << 5) + h + raw.charCodeAt(i)) >>> 0
  }
  return h.toString(36)
}

function normalizeStateId(stateId?: string): string | undefined {
  if (typeof stateId !== 'string') return undefined
  const trimmed = stateId.trim()
  return trimmed === '' ? undefined : trimmed
}

/** Build a session-scoped durable state key for a card declaring an explicit `stateId`. */
export function sessionStateKey(sessionId: string, stateId: string): string {
  return `s:${encodeURIComponent(sessionId)}:${encodeURIComponent(stateId)}`
}

/** Build the durable state key for a fence block: prefers `sessionId + stateId`
 *  when `stateId` is declared, otherwise falls back to session + fence slot + content fingerprint. */
export function fenceStateKey(sessionId: string, fenceKey: number | string, raw: string, stateId?: string): string {
  const stableId = normalizeStateId(stateId)
  if (stableId !== undefined) return sessionStateKey(sessionId, stableId)
  return `f:${sessionId}:${String(fenceKey)}:${fingerprint(raw)}`
}

/** Build the durable state key for a panel publish (prefers `sessionId + stateId`, else content-keyed). */
export function panelStateKey(sessionId: string, raw: string, stateId?: string): string {
  const stableId = normalizeStateId(stateId)
  if (stableId !== undefined) return sessionStateKey(sessionId, stableId)
  return `p:${sessionId}:${fingerprint(raw)}`
}

/** Build the durable state key for a render_ui tool card (call-keyed). */
export function toolStateKey(sessionId: string, callId: string): string {
  return `t:${sessionId}:${callId}`
}

/** Build the cross-session durable state key for a saved personal tool. */
export function savedToolStateKey(toolId: string): string {
  return `tool:${toolId}`
}
