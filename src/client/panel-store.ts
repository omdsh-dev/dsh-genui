/**
 * Session GenUI panel store: folds stable per-source panel operations into
 * one read-only snapshot per session. The toolview and the settled-fence
 * publisher submit operations (`replace`/`append`) carrying a stable
 * sourceId and a three-part order; the store deduplicates by source, sorts
 * by order, applies a deterministic fold under a node/append budget, and
 * notifies subscribers only when the folded snapshot actually changes.
 *
 * Ordering: no "last caller wins", no Infinity. Operations from DIFFERENT
 * sources always both apply; replays of the same source are idempotent; a
 * later replace resets everything earlier; an append beyond the budget is
 * remembered as an overflow barrier so an out-of-order earlier replace can
 * re-fold deterministically. A local `/panel` override (default panel or
 * clear) is the fold base and blocks every replay at/below the highest
 * message seq seen so far — old history can never resurrect the panel.
 *
 * Scale limits live in `PANEL_LIMITS` (adjustable defaults, not law — see
 * docs/plans/2026-08-12-dsh-genui-design-optimization.md). Budget
 * rejections are DETERMINISTIC (no LRU eviction: eviction would make the
 * fold depend on arrival order).
 *
 */
import type { GenuiSpec } from './spec.ts'
import { countGenuiNodes, partialRepairGenuiSpec, processGenuiSpec, type GenuiProcessResult } from './guard.ts'
import { obj } from './genui-runtime/value-utils.ts'
import { GENUI_LIMITS } from './genui-runtime/index.ts'
import { fingerprint, panelStateKey, savedToolStateKey, isQuotaExceededError } from './interaction-store.ts'
import { mergePanelSpecs, patchPanelSpecs } from '../shared/panel-merge.ts'
export { mergePanelSpecs, patchPanelSpecs } from '../shared/panel-merge.ts'

/** Panel scale limits — adjustable defaults (design doc: scale limits are
 *  configurable, not law). Folds read the CURRENT limits, so tuning applies
 *  from the next operation on. */
export const PANEL_LIMITS = {
  /** Max nodes in the folded panel snapshot. */
  maxNodes: 200,
  /** Max append/patch operations kept after the latest replace. */
  maxAppends: 200,
} as const

type PanelLimits = { maxNodes: number; maxAppends: number }

let limits: PanelLimits = { ...PANEL_LIMITS }
let limitsVersion = 0

/** Override the panel limits (operator tuning / tests). Applied at the next fold. */
export function setPanelLimits(next: Partial<PanelLimits>): void {
  limits = { ...limits, ...next }
  limitsVersion += 1
}

/** Three-part stable order: [messageSeq, textBlockIndex, fenceIndex]. */
export type PanelOrder = readonly [number, number, number]

/** One persistent panel operation from a settled source. */
export interface PanelOperation {
  /** Stable source identity (fence source id or `['render_ui', callId]`). */
  sourceId: string
  order: PanelOrder
  mode: 'replace' | 'append' | 'patch'
  spec: GenuiSpec
}

/** Outcome of a fold, committed atomically. */
interface FoldResult {
  snapshot: GenuiSpec | null
  stateIdentity: string | null
  /** 按顺序保存的操作，也包含等待更早基项的追加/补丁操作。 */
  kept: PanelOperation[]
  invalid: Map<string, string>
  /** First incremental/over-budget op rejected by the budget, or null. */
  overflow: PanelOperation | null
  /** Highest message seq among the candidate ops. */
  maxSeenSeq: number
  /** Incremental op count after the latest replace/base. */
  appendCount: number
  /** Order of the last op in `kept`, or null when `kept` is empty. */
  lastOrder: PanelOrder | null
  /** True when a valid replace superseded any hydrated baseline. */
  clearedHydratedBase: boolean
  /** Limits version used to produce this fold. */
  limitsVersion: number
}

interface SessionPanelState {
  baseIdentity: string | null
  stateIdentity: string | null
  ops: Map<string, PanelOperation>
  invalid: Map<string, string>
  /** Every sourceId ever processed (kept or dropped) — the replay dedup
   * register. `ops` only keeps the ops in the current fold, so a consumed op
   * dropped by a later replace used to be indistinguishable from a first
   * arrival and re-folded on history scroll; `seen` makes replays idempotent
   * without breaking genuine out-of-order first arrivals. */
  seen: Map<string, PanelOrder>
  overflow: PanelOperation | null
  /** Explicit local `/panel` override base; null = no explicit user override. */
  local: GenuiSpec | null
  /** Memory-only hydrated baseline restored from localStorage snapshot; never
   * written back to persisted `local` and cleared once a new replace succeeds. */
  hydratedBase: GenuiSpec | null
  /** Active saved tool id when opened from "My tools"; null for normal session panels. */
  activeToolId: string | null
  /** Replays at/below this seq are dead (blocked by the local override). */
  localBarrier: number
  /** Replays at/below this seq are dead (persisted-session hydration barrier;
   * live sessions keep -1 — the seen register covers them). */
  replayBarrier: number
  maxSeenSeq: number
  snapshot: GenuiSpec | null
  appendCount: number
  lastOrder: PanelOrder | null
  foldedLimitsVersion: number
}

const sessions = new Map<string, SessionPanelState>()
const listeners = new Set<() => void>()

function emptyState(): SessionPanelState {
  return {
    baseIdentity: null,
    stateIdentity: null,
    ops: new Map(),
    invalid: new Map(),
    seen: new Map(),
    overflow: null,
    local: null,
    activeToolId: null,
    hydratedBase: null,
    localBarrier: -1,
    replayBarrier: -1,
    maxSeenSeq: -1,
    snapshot: null,
    appendCount: 0,
    lastOrder: null,
    foldedLimitsVersion: limitsVersion,
  }
}

/* ---------------- localStorage persistence ---------------- */

const STORAGE_KEY = 'dsh.genui.panel'
/** Max persisted sessions; LRU-evicted on write (the deterministic fold is
 * unaffected — hydration only seeds the fold base, history replays rebuild
 * anything evicted). */
const MAX_PERSISTED_SESSIONS = 50

/** What survives a page reload: the folded snapshot, the local /panel
 * override, and the barriers that keep old replays from resurrecting either. */
interface PersistedPanel {
  stateIdentity?: string | null
  activeToolId?: string | null
  snapshot: GenuiSpec | null
  local: GenuiSpec | null
  localBarrier: number
  maxSeenSeq: number
  /** 未解决的追加项仍需更早历史，不应阻止后续重放。 */
  pending?: { ops: PanelOperation[]; overflow: PanelOperation | null; replayBarrier: number; baseIdentity: string | null }
}

interface PanelStorageShape {
  order: string[]
  sessions: Record<string, PersistedPanel>
}

function readPanelStorage(): PanelStorageShape {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (raw === null) return { order: [], sessions: {} }
    const parsed = JSON.parse(raw) as Partial<PanelStorageShape>
    if (!Array.isArray(parsed.order) || typeof parsed.sessions !== 'object' || parsed.sessions === null) {
      return { order: [], sessions: {} }
    }
    return {
      order: parsed.order.filter(k => typeof k === 'string'),
      sessions: parsed.sessions as Record<string, PersistedPanel>,
    }
  } catch {
    return { order: [], sessions: {} }
  }
}

let panelPersistWarned = false

function warnPanelPersistFailure(reason: string): void {
  if (panelPersistWarned) return
  panelPersistWarned = true
  console.warn(`[dsh-genui] ${reason}`)
}

function writePanelStorage(sessionId: string, entry: PersistedPanel): void {
  const store = readPanelStorage()
  const order = store.order.filter(k => k !== sessionId)
  order.unshift(sessionId)
  const sessions: Record<string, PersistedPanel> = { ...store.sessions, [sessionId]: entry }
  while (order.length > MAX_PERSISTED_SESSIONS) {
    const evicted = order.pop()
    if (evicted !== undefined) delete sessions[evicted]
  }
  while (true) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ order, sessions }))
      return
    } catch (error) {
      if (!isQuotaExceededError(error)) {
        // Privacy-mode or disabled storage failures are non-fatal: the panel
        // stays live in memory, only cross-restart persistence is skipped.
        warnPanelPersistFailure('panel persistence unavailable; keeping panel in memory.')
        return
      }
      let evictedKey: string | undefined
      for (let i = order.length - 1; i >= 0; i--) {
        const candidate = order[i]!
        if (candidate !== sessionId) {
          order.splice(i, 1)
          evictedKey = candidate
          break
        }
      }
      if (evictedKey === undefined) {
        warnPanelPersistFailure('localStorage quota exceeded; unable to persist panel state.')
        return
      }
      delete sessions[evictedKey]
    }
  }
}

/** Lazy session state: hydrate from localStorage once per session when the
 * in-memory record is absent (first access after a reload). The persisted
 * snapshot + barriers restore the panel instantly; replays at/below the
 * persisted maxSeenSeq are dead, so history scrolling can never resurrect or
 * duplicate content. */
function stateOf(sessionId: string): SessionPanelState {
  const existing = sessions.get(sessionId)
  if (existing !== undefined) return existing
  let state = emptyState()
  try {
    const stored = readPanelStorage().sessions[sessionId]
    if (stored !== undefined && obj(stored) !== undefined) {
      const storedLocalBarrier = storedSeq(stored.localBarrier)
      const maxSeenSeq = storedSeq(stored.maxSeenSeq)
      const snapshot = stored.snapshot === null ? null : checkedPanelSpec(stored.snapshot)
      const rawLocal = stored.local == null ? null : checkedPanelSpec(stored.local)
      // Backward compatibility for legacy records where hydration copied an
      // ordinary model snapshot into `stored.local` without a localBarrier.
      const pollutedLegacyLocal = rawLocal !== null
        && storedLocalBarrier === -1
        && maxSeenSeq >= 0
        && (snapshot === null || samePanelSpec(rawLocal, snapshot))
      const local = pollutedLegacyLocal ? null : rawLocal
      // An invalid snapshot must not keep a barrier that prevents valid history
      // from rebuilding it. An explicit user clear/override does keep its barrier.
      if (snapshot === null && stored.snapshot !== null) {
        console.warn('[genui] Invalid saved panel ignored; valid history can rebuild this session.')
        if (local !== null) {
          state.local = state.snapshot = local
          state.baseIdentity = state.stateIdentity = fingerprint(JSON.stringify(local))
          state.localBarrier = state.replayBarrier = state.maxSeenSeq = storedLocalBarrier
        }
        sessions.set(sessionId, state)
        return state
      }
      const stateIdentity = snapshot === null ? null : typeof stored.stateIdentity === 'string'
        ? stored.stateIdentity : fingerprint(JSON.stringify(snapshot))
      const restoredState: SessionPanelState = {
        baseIdentity: stateIdentity,
        stateIdentity,
        ops: new Map(),
        invalid: new Map(),
        seen: new Map(),
        overflow: null,
        local,
        hydratedBase: snapshot,
        localBarrier: storedLocalBarrier,
        activeToolId: snapshot !== null && typeof stored.activeToolId === 'string' && stored.activeToolId.trim() !== '' ? stored.activeToolId : null,
        replayBarrier: maxSeenSeq,
        maxSeenSeq,
        snapshot,
        appendCount: 0,
        lastOrder: null,
        foldedLimitsVersion: limitsVersion,
      }
      const pending = stored.pending
      if (obj(pending) !== undefined && Array.isArray(pending?.ops)
        && pending.ops.every(isStoredOperation)
        && (pending.overflow === null || isStoredOperation(pending.overflow))
        && Number.isSafeInteger(pending.replayBarrier) && pending.replayBarrier >= -1
        && (pending.baseIdentity === null || typeof pending.baseIdentity === 'string')
        && (stored.local == null || rawLocal !== null)) {
        const pendingState: SessionPanelState = {
          ...restoredState,
          local,
          hydratedBase: null,
          baseIdentity: pending.baseIdentity,
          ops: new Map(pending.ops.map(op => [op.sourceId, op])),
          seen: new Map(pending.ops.map(op => [op.sourceId, op.order])),
          replayBarrier: pending.replayBarrier,
          overflow: pending.overflow,
        }
        const restored = fold(pendingState, null)!
        // Shape-valid but incomplete history must not erase a valid snapshot.
        if (samePanelSpec(restored.snapshot, snapshot)) {
          Object.assign(restoredState, pendingState, {
            snapshot: restored.snapshot,
            stateIdentity: restored.stateIdentity,
            invalid: restored.invalid,
            ops: new Map(restored.kept.map(op => [op.sourceId, op])),
            overflow: restored.overflow,
            appendCount: restored.appendCount,
            lastOrder: restored.lastOrder,
            foldedLimitsVersion: restored.limitsVersion,
          })
          if (restoredState.overflow !== null) restoredState.seen.set(restoredState.overflow.sourceId, restoredState.overflow.order)
        }
      }
      // Commit only a completely constructed state. Malformed pending data
      // falls back to the valid snapshot as the next append/patch's base.
      state = restoredState
    }
  } catch {
    // storage unreadable: behave like a fresh session
  }
  sessions.set(sessionId, state)
  return state
}

function storedSeq(value: unknown): number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= -1 ? value : -1
}

/** Preserve identity for already-canonical inputs; never publish raw aliases. */
function canonicalPanelSpec(original: unknown, canonical: GenuiSpec): GenuiSpec {
  return samePanelSpec(original, canonical) ? original as GenuiSpec : canonical
}

/** Structural deep equality aligned with JSON.stringify semantics (omits
 *  object keys whose value is `undefined`, order-independent on objects). */
function samePanelSpec(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false
  const aArr = Array.isArray(a)
  const bArr = Array.isArray(b)
  if (aArr || bArr) {
    if (!aArr || !bArr || a.length !== b.length) return false
    for (let i = 0; i < a.length; i++) {
      if (!samePanelSpec(a[i], b[i])) return false
    }
    return true
  }
  const objA = a as Record<string, unknown>
  const objB = b as Record<string, unknown>
  let countA = 0
  for (const key in objA) {
    if (!Object.hasOwn(objA, key)) continue
    const valA = objA[key]
    if (valA === undefined) continue
    countA += 1
    if (!Object.hasOwn(objB, key)) return false
    const valB = objB[key]
    if (valB === undefined || !samePanelSpec(valA, valB)) return false
  }
  let countB = 0
  for (const key in objB) {
    if (Object.hasOwn(objB, key) && objB[key] !== undefined) countB += 1
  }
  return countA === countB
}

function checkedPanelSpec(value: unknown): GenuiSpec | null {
  const processed = processGenuiSpec(value)
  const repaired = partialRepairGenuiSpec(processed)
  return repaired !== null && !exceedsPanelBudget(repaired)
    ? canonicalPanelSpec(value, repaired) : null
}

function isStoredOperation(value: unknown): value is PanelOperation {
  const op = obj(value)
  if (op === undefined || typeof op.sourceId !== 'string' || op.sourceId === ''
    || !Array.isArray(op.order) || op.order.length !== 3
    || !op.order.every(n => typeof n === 'number' && Number.isSafeInteger(n))
    || (op.mode !== 'replace' && op.mode !== 'append' && op.mode !== 'patch')) return false
  return partialRepairGenuiSpec(processGenuiSpec(op.spec, { panelOperation: op.mode })) !== null
}

interface CheckedOperation {
  validation: GenuiProcessResult
  repaired: GenuiSpec | null
}

const opValidationCache = new WeakMap<PanelOperation, CheckedOperation>()

function checkOperation(op: PanelOperation): CheckedOperation {
  const cached = opValidationCache.get(op)
  if (cached !== undefined) return cached
  const validation = processGenuiSpec(op.spec, { panelOperation: op.mode })
  const repaired = partialRepairGenuiSpec(validation)
  const entry: CheckedOperation = { validation, repaired }
  opValidationCache.set(op, entry)
  return entry
}

function isIncrementalMode(mode: PanelOperation['mode']): boolean {
  return mode === 'append' || mode === 'patch'
}

function applyIncrementalSpec(prev: GenuiSpec | null, next: GenuiSpec, mode: 'append' | 'patch'): GenuiSpec {
  return mode === 'patch' ? patchPanelSpecs(prev, next) : mergePanelSpecs(prev, next)
}

function compareOrder(a: PanelOrder, b: PanelOrder): number {
  for (let i = 0; i < 3; i++) {
    const d = a[i]! - b[i]!
    if (d !== 0) return d
  }
  return 0
}

/**
 * Deterministic candidate fold. Returns null when the candidate changes
 * nothing (idempotent replay, replay blocked by the local barrier, or an
 * append/patch later than the overflow barrier); otherwise the state to commit.
 * Never mutates the session state.
 */
function fold(state: SessionPanelState, extra: PanelOperation | null): FoldResult | null {
  if (extra !== null) {
    if (extra.order[0] <= state.localBarrier || extra.order[0] <= state.replayBarrier) return null // old replay under a barrier
    if (state.seen.has(extra.sourceId)) return null // idempotent replay (kept OR previously consumed)
    if (state.overflow !== null && state.overflow.sourceId === extra.sourceId) return null
    if (isIncrementalMode(extra.mode) && state.overflow !== null && compareOrder(extra.order, state.overflow.order) > 0) {
      // Later than the overflow barrier: rejected without touching the fold.
      return null
    }
    // O(N) incremental tail fast path when limits have not changed, no overflow
    // barrier is active, and the incoming op strictly follows all folded ops.
    if (state.foldedLimitsVersion === limitsVersion
      && state.overflow === null
      && (state.lastOrder === null || compareOrder(extra.order, state.lastOrder) > 0)) {
      const { validation, repaired } = checkOperation(extra)
      const maxSeenSeq = Math.max(state.maxSeenSeq, extra.order[0])
      if (repaired === null) {
        const invalid = new Map(state.invalid)
        invalid.set(extra.sourceId, validation.errors.join('；') || 'invalid panel spec')
        return {
          snapshot: state.snapshot,
          stateIdentity: state.stateIdentity,
          kept: [...state.ops.values()],
          invalid,
          overflow: null,
          maxSeenSeq,
          appendCount: state.appendCount,
          lastOrder: state.lastOrder,
          clearedHydratedBase: false,
          limitsVersion,
        }
      }
      const canonical = canonicalPanelSpec(extra.spec, repaired)
      if (extra.mode === 'replace') {
        if (exceedsPanelBudget(canonical)) {
          return {
            snapshot: state.snapshot,
            stateIdentity: state.stateIdentity,
            kept: [...state.ops.values()],
            invalid: new Map(state.invalid),
            overflow: extra,
            maxSeenSeq,
            appendCount: state.appendCount,
            lastOrder: state.lastOrder,
            clearedHydratedBase: false,
            limitsVersion,
          }
        }
        return {
          snapshot: canonical,
          stateIdentity: fingerprint(JSON.stringify(canonical)),
          kept: [extra],
          invalid: new Map(),
          overflow: null,
          maxSeenSeq,
          appendCount: 0,
          lastOrder: extra.order,
          clearedHydratedBase: true,
          limitsVersion,
        }
      }
      const merged = applyIncrementalSpec(state.snapshot, canonical, extra.mode)
      if (state.appendCount >= limits.maxAppends
        || exceedsPanelBudget(canonical)
        || exceedsPanelBudget(merged)) {
        return {
          snapshot: state.snapshot,
          stateIdentity: state.stateIdentity,
          kept: [...state.ops.values()],
          invalid: new Map(state.invalid),
          overflow: extra,
          maxSeenSeq,
          appendCount: state.appendCount,
          lastOrder: state.lastOrder,
          clearedHydratedBase: false,
          limitsVersion,
        }
      }
      const kept = [...state.ops.values(), extra]
      const appendCount = state.appendCount + 1
      const lastOrder = extra.order
      const mergedValidation = processGenuiSpec(merged)
      if (mergedValidation.errors.length > 0 || mergedValidation.spec === null) {
        const invalid = new Map(state.invalid)
        invalid.set(extra.sourceId, mergedValidation.errors.join('；') || 'invalid panel spec')
        return {
          snapshot: state.snapshot,
          stateIdentity: state.stateIdentity,
          kept,
          invalid,
          overflow: null,
          maxSeenSeq,
          appendCount,
          lastOrder,
          clearedHydratedBase: false,
          limitsVersion,
        }
      }
      const stateIdentity = state.snapshot === null ? fingerprint(JSON.stringify(canonical)) : state.stateIdentity
      const snapshot = canonicalPanelSpec(merged, mergedValidation.spec)
      return {
        snapshot,
        stateIdentity,
        kept,
        invalid: new Map(state.invalid),
        overflow: null,
        maxSeenSeq,
        appendCount,
        lastOrder,
        clearedHydratedBase: false,
        limitsVersion,
      }
    }
  }
  // Full deterministic fold fallback (out-of-order, same-order tie, overflow,
  // limit changes, or local override). Only live ops strictly after both
  // barriers participate.
  const ops = [...state.ops.values()].filter(op => op.order[0] > state.localBarrier && op.order[0] > state.replayBarrier)
  if (state.overflow !== null && state.overflow.order[0] > state.localBarrier && state.overflow.order[0] > state.replayBarrier) ops.push(state.overflow)
  if (extra !== null) ops.push(extra)
  ops.sort((a, b) => compareOrder(a.order, b.order))
  const checked = new Map(ops.map(op => [op, checkOperation(op)]))
  // The latest VALID replace resets everything before it; start the fold
  // there. (A replace beyond the node budget — only reachable with
  // non-default limits — never becomes the base.)
  let start = 0
  for (let i = 0; i < ops.length; i++) {
    const op = ops[i]!
    const entry = checked.get(op)!
    if (op.mode === 'replace' && entry.repaired !== null && !exceedsPanelBudget(entry.repaired)) start = i
  }
  let snapshot: GenuiSpec | null = state.hydratedBase ?? state.local
  let stateIdentity = state.baseIdentity
  let overflow: PanelOperation | null = null
  let appendCount = 0
  let clearedHydratedBase = false
  const kept: PanelOperation[] = []
  const invalid = new Map<string, string>()
  let maxSeenSeq = state.maxSeenSeq
  for (let i = start; i < ops.length; i++) {
    const op = ops[i]!
    if (op.order[0] > maxSeenSeq) maxSeenSeq = op.order[0]
    const { validation, repaired } = checked.get(op)!
    if (repaired === null) {
      invalid.set(op.sourceId, validation.errors.join('；') || 'invalid panel spec')
      continue
    }
    const canonical = canonicalPanelSpec(op.spec, repaired)
    if (op.mode === 'replace') {
      if (exceedsPanelBudget(canonical)) {
        // Pathological replace beyond the node budget: rejected like any
        // over-budget op (remembered as the overflow barrier, fold kept).
        if (overflow === null || compareOrder(op.order, overflow.order) < 0) overflow = op
        continue
      }
      overflow = null
      snapshot = canonical
      stateIdentity = fingerprint(JSON.stringify(canonical))
      kept.length = 0
      appendCount = 0
      clearedHydratedBase = true
      kept.push(op)
      continue
    }
    // Each append/patch is gated independently against the current snapshot — a
    // rejection never retroactively drops ops that already fit.
    const merged = applyIncrementalSpec(snapshot, canonical, op.mode)
    if (appendCount >= limits.maxAppends
      || exceedsPanelBudget(canonical)
      || exceedsPanelBudget(merged)) {
      if (overflow === null || compareOrder(op.order, overflow.order) < 0) overflow = op
      continue
    }
    appendCount += 1
    kept.push(op)
    // 检查完整文档，不单独检查追加/补丁增量。暂存未通过检查的操作，供迟到的较早基项重新计算；
    // 该操作不会改变当前有效内容。
    const mergedValidation = processGenuiSpec(merged)
    if (mergedValidation.errors.length > 0 || mergedValidation.spec === null) {
      invalid.set(op.sourceId, mergedValidation.errors.join('；') || 'invalid panel spec')
      continue
    }
    if (snapshot === null) stateIdentity = fingerprint(JSON.stringify(canonical))
    snapshot = canonicalPanelSpec(merged, mergedValidation.spec)
  }
  if (extra !== null) {
    const sameSet = kept.length === state.ops.size
      && kept.every(op => state.ops.get(op.sourceId)?.mode === op.mode)
      && ((overflow === null && state.overflow === null)
        || (overflow !== null && state.overflow !== null && overflow.sourceId === state.overflow.sourceId))
    if (sameSet && invalid.size === state.invalid.size
      && [...invalid].every(([id, error]) => state.invalid.get(id) === error)) return null
  }
  const lastOrder = kept.length > 0 ? kept[kept.length - 1]!.order : null
  return { snapshot, stateIdentity, kept, invalid, overflow, maxSeenSeq, appendCount, lastOrder, clearedHydratedBase, limitsVersion }
}

function commit(state: SessionPanelState, result: FoldResult, sessionId: string): void {
  state.snapshot = result.snapshot
  state.stateIdentity = result.stateIdentity
  if (result.kept.some(op => op.mode === 'replace') || result.snapshot === null) {
    state.activeToolId = null
  }
  state.invalid = result.invalid
  state.overflow = result.overflow
  state.maxSeenSeq = result.maxSeenSeq
  state.appendCount = result.appendCount
  state.lastOrder = result.lastOrder
  state.foldedLimitsVersion = result.limitsVersion
  if (result.clearedHydratedBase) state.hydratedBase = null
  state.ops = new Map(result.kept.map(op => [op.sourceId, op]))
  // Every processed op joins the replay dedup register — kept or dropped,
  // accepted or overflow-rejected: a history-scroll replay must never
  // re-fold a source the fold already consumed.
  for (const op of result.kept) state.seen.set(op.sourceId, op.order)
  if (result.overflow !== null) state.seen.set(result.overflow.sourceId, result.overflow.order)
  writePanelStorage(sessionId, {
    stateIdentity: state.stateIdentity,
    ...(state.activeToolId === null ? {} : { activeToolId: state.activeToolId }),
    snapshot: state.snapshot,
    local: state.local,
    localBarrier: state.localBarrier,
    maxSeenSeq: state.maxSeenSeq,
    ...(state.invalid.size === 0 ? {} : { pending: {
      ops: [...state.ops.values()], overflow: state.overflow, replayBarrier: state.replayBarrier, baseIdentity: state.baseIdentity,
    } }),
  })
}

export type PanelOperationStatus = 'accepted' | 'idempotent' | 'blocked' | 'overflow' | 'invalid'

/**
 * Submit one panel operation. Idempotent per sourceId; ordering and budget
 * per the module doc. Returns the outcome so callers can diagnose once per
 * source (e.g. "panel at its node/appends budget — send a replace").
 */
export function applyPanelOperation(sessionId: string, op: PanelOperation): PanelOperationStatus {
  const state = stateOf(sessionId)
  const result = fold(state, op)
  if (result === null) {
    if (state.seen.has(op.sourceId) || state.overflow?.sourceId === op.sourceId) return 'idempotent'
    // A rejection may come from the replay/local barriers (dead old content
    // — worth one diagnostic) or from the budget overflow barrier (a later
    // append/patch beyond the panel budget — the budget diagnostic covers it).
    const laterThanOverflow = state.overflow !== null
      && isIncrementalMode(op.mode)
      && compareOrder(op.order, state.overflow.order) > 0
    if (!laterThanOverflow) diagnosePanelBlocked(sessionId, op, state)
    return 'blocked'
  }
  const status: PanelOperationStatus = result.overflow !== null && result.overflow.sourceId === op.sourceId
    ? 'overflow'
    : result.invalid.has(op.sourceId) ? 'invalid' : 'accepted'
  const changed = state.snapshot !== result.snapshot || state.invalid.size !== result.invalid.size
    || [...result.invalid].some(([sourceId, error]) => state.invalid.get(sourceId) !== error)
  commit(state, result, sessionId)
  state.seen.set(op.sourceId, op.order)
  if (changed) for (const fn of listeners) fn()
  return status
}

/* ---------------- barrier-rejection diagnostics ---------------- */

/** One diagnostic per blocked source per page session (replays stay quiet). */
const diagnosedBlocked = new Set<string>()

/**
 * Log one barrier-rejection diagnostic. Barrier kills are EXPECTED for
 * history replays (the persisted hydration barrier makes replays at/below
 * the persisted max seq dead), so this stays quiet on repeat visits — but a
 * NEW message's fence being blocked is a real defect (broken seq
 * derivation), and the one-time warning makes it observable instead of a
 * silent dock freeze (issue #4 asked for exactly this).
 */
function diagnosePanelBlocked(sessionId: string, op: PanelOperation, state: SessionPanelState): void {
  const key = `${sessionId}\u0000${op.sourceId}`
  if (diagnosedBlocked.has(key)) return
  diagnosedBlocked.add(key)
  console.warn(
    `[genui] 面板操作被重放屏障拒绝（source ${op.sourceId}，order[0]=${op.order[0]} ≤ replayBarrier ${state.replayBarrier} / localBarrier ${state.localBarrier}）。历史消息重放被拒是预期行为；若是刚发送的新消息，说明消息序号推导异常，请报告。`,
  )
}

/* ---------------- local /panel override ---------------- */

/**
 * Apply the local `/panel` override: `spec` (the default panel) or null
 * (clear) becomes the fold base, and every operation at/below the highest
 * message seq seen so far is dead — old history replays cannot resurrect
 * the panel. A later real operation (order[0] > barrier) replaces or merges
 * into the override as usual.
 */
export function setLocalPanel(sessionId: string, spec: GenuiSpec | null, options?: { toolId?: string | null }): void {
  if (spec !== null) {
    const checked = checkedPanelSpec(spec)
    if (checked === null) return
    spec = checked
  }
  const nextToolId = spec !== null && typeof options?.toolId === 'string' && options.toolId.trim() !== ''
    ? options.toolId.trim()
    : null
  const state = stateOf(sessionId)
  const barrier = state.maxSeenSeq
  // A clear when local is already null is still a change when the barrier
  // moves or a hydrated baseline is cleared: the barrier kills old replays.
  if (state.local === spec && state.hydratedBase === null && state.localBarrier === barrier && state.activeToolId === nextToolId) return
  state.local = spec
  state.hydratedBase = null
  state.activeToolId = nextToolId
  state.baseIdentity = spec === null ? null : fingerprint(JSON.stringify(spec))
  state.localBarrier = barrier
  // extra is null here, so fold never rejects the candidate (its null
  // returns live behind the `extra !== null` gate).
  const result = fold(state, null)!
  commit(state, result, sessionId)
  for (const fn of listeners) fn()
}

/** One diagnostic per over-budget source (replays stay silent). */
const diagnosedOverflow = new Set<string>()

/** Log one budget-overflow diagnostic per source (replays stay silent). */
export function diagnosePanelBudget(sessionId: string, sourceId: string): void {
  const key = `${sessionId}\u0000${sourceId}`
  if (diagnosedOverflow.has(key)) return
  diagnosedOverflow.add(key)
  console.warn(
    `[genui] 面板已到内容/操作上限（${limits.maxNodes} 节点、${GENUI_LIMITS.maxComputedFields} 个计算字段、${limits.maxAppends} 条追加），本次 append 被拒绝；请让模型发送 replace 更新面板。`,
  )
}

/** Tear down a session's panel state (session destroy / hard clear). Memory
 * only: drops the in-memory record, the session's expand token, and overflow
 * diagnostics, so a long-lived app never accumulates per-session state for
 * closed sessions. The localStorage entry SURVIVES — reopening the session
 * restores the panel instantly (that is the persistence feature); an explicit
 * user clear goes through setLocalPanel(null), which persists the cleared
 * state + barrier. */
export function clearSessionPanel(sessionId: string): void {
  const had = sessions.delete(sessionId)
  const hadToken = expandTokens.delete(sessionId)
  const hadTemplateToken = templateTokens.delete(sessionId)
  const hadNotice = panelNotices.delete(sessionId)
  const prefix = `${sessionId}\u0000`
  for (const key of diagnosedOverflow) {
    if (key.startsWith(prefix)) diagnosedOverflow.delete(key)
  }
  for (const key of diagnosedBlocked) {
    if (key.startsWith(prefix)) diagnosedBlocked.delete(key)
  }
  if (!had && !hadToken && !hadTemplateToken && !hadNotice) return
  for (const fn of listeners) fn()
  for (const fn of expandListeners) fn()
  for (const fn of templateListeners) fn()
  for (const fn of noticeListeners) fn()
}

/* ---------------- reads / subscription ---------------- */

/** Current folded spec for a session (useSyncExternalStore getSnapshot).
 * Lazily hydrates from localStorage on first access after a reload. */
export function getPanelSpec(sessionId: string): GenuiSpec | null {
  return stateOf(sessionId).snapshot
}

/** 返回面板状态标识；收藏工具使用跨会话独立的 `tool:<toolId>`，其余沿用会话内容标识。 */
export function getPanelStateKey(sessionId: string): string | undefined {
  const state = stateOf(sessionId)
  if (state.activeToolId !== null) return savedToolStateKey(state.activeToolId)
  const stateId = state.snapshot?.stateId
  if (typeof stateId === 'string' && stateId.trim() !== '') {
    return panelStateKey(sessionId, '', stateId)
  }
  const identity = state.stateIdentity
  return identity === null ? undefined : `p:${sessionId}:${identity}`
}

/** 返回当前面板绑定的收藏工具 ID，普通会话面板返回 null。 */
export function getPanelToolId(sessionId: string): string | null {
  return stateOf(sessionId).activeToolId
}

/** 返回追加操作的当前错误；较早操作解决依赖后会清除错误。 */
export function getPanelOperationError(sessionId: string, sourceId: string): string | null {
  return stateOf(sessionId).invalid.get(sourceId) ?? null
}

/** Subscribe to panel changes. Returns the disposer. */
export function subscribePanel(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/* ---------------- incremental append (pure merge) ---------------- */

/** 合并后的面板仍须遵守单份规格的节点和计算字段预算。 */
function exceedsPanelBudget(spec: GenuiSpec): boolean {
  return countGenuiNodes(spec, limits.maxNodes + 1) > limits.maxNodes
    || (spec.computed?.length ?? 0) > GENUI_LIMITS.maxComputedFields
}

/* ---------------- expand requests ---------------- */

/**
 * Per-session expand tokens: a monotone counter bumped by every explicit
 * expand request (the /panel slash command). The dock compares the token
 * against its own last-seen value so a fresh request expands the panel even
 * when the user collapsed it manually in between.
 */
const expandTokens = new Map<string, number>()

const expandListeners = new Set<() => void>()

/** Request the panel dock to expand for a session (e.g. the /panel command). */
export function requestPanelExpand(sessionId: string): void {
  expandTokens.set(sessionId, (expandTokens.get(sessionId) ?? 0) + 1)
  for (const fn of expandListeners) fn()
}

/** Current expand token for a session (useSyncExternalStore getSnapshot). */
export function getPanelExpandToken(sessionId: string): number {
  return expandTokens.get(sessionId) ?? 0
}

/** Subscribe to expand requests. Returns the disposer. */
export function subscribePanelExpand(listener: () => void): () => void {
  expandListeners.add(listener)
  return () => {
    expandListeners.delete(listener)
  }
}

/* ---------------- template drawer requests ---------------- */

const templateTokens = new Map<string, number>()
const templateListeners = new Set<() => void>()

/** Request the panel dock to open directly on the Template Center for a session. */
export function requestPanelTemplates(sessionId: string): void {
  templateTokens.set(sessionId, (templateTokens.get(sessionId) ?? 0) + 1)
  for (const fn of templateListeners) fn()
}

/** Current template-drawer request token for a session. */
export function getPanelTemplateToken(sessionId: string): number {
  return templateTokens.get(sessionId) ?? 0
}

/** Subscribe to template-drawer requests. Returns the disposer. */
export function subscribePanelTemplates(listener: () => void): () => void {
  templateListeners.add(listener)
  return () => {
    templateListeners.delete(listener)
  }
}

/* ---------------- panel action notices (/panel failures) ---------------- */

/** Visible panel-level notice (e.g. `/panel <instruction>` send failure + retry). */
export interface PanelNotice {
  readonly kind: 'error'
  readonly message: string
  readonly retry?: () => void | Promise<void>
}

const panelNotices = new Map<string, PanelNotice>()
const noticeListeners = new Set<() => void>()

/** Set or clear a session's panel notice. */
export function setPanelNotice(sessionId: string, notice: PanelNotice | null): void {
  if (notice === null) {
    if (!panelNotices.delete(sessionId)) return
  } else {
    panelNotices.set(sessionId, notice)
  }
  for (const fn of noticeListeners) fn()
}

/** Current panel notice for a session (useSyncExternalStore getSnapshot). */
export function getPanelNotice(sessionId: string): PanelNotice | null {
  return panelNotices.get(sessionId) ?? null
}

/** Subscribe to panel notice changes. Returns the disposer. */
export function subscribePanelNotice(listener: () => void): () => void {
  noticeListeners.add(listener)
  return () => {
    noticeListeners.delete(listener)
  }
}
