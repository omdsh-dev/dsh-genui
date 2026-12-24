/**
 * Partial GenUI spec parsing: extract the components that are already
 * complete from a still-growing ```dsh-ui fence body, so the UI can render
 * top-down as the model writes — each finished component appears the moment
 * its JSON object closes, instead of the whole block waiting for the fence.
 *
 * Strategy (tolerant, white-list-agnostic, BOUNDED):
 * 1. Full parse first (the common settled case) — at most one.
 * 2. ONE left-to-right scan collects the repair candidates: every position
 *    where the prefix is bracket-balanced (trailing comma / fence tail) and
 *    every value close inside the still-open root, with the closing brackets
 *    that would end the open scopes there. The latter is what makes a finished
 *    CHILD appear before its container closes. Partial candidates must parse as
 *    a spec root (an invalid close is simply skipped); bare components wait for
 *    their own root close.
 *    The ring buffer keeps only the longest-direction candidates (≤ MAX_PARTIAL_REPAIR_ATTEMPTS),
 *    so the work is O(n) with a hard parse-attempt cap — a pathological
 *    input can never re-scan prefixes or burn seconds in JSON.parse.
 * 3. Candidates are tried longest first; the first that parses as a GenUI
 *    spec wins. Nothing parses → null (streaming partial, wait for more).
 *
 * The result is only ever a PREFIX of the intended spec, so it is always
 * safe to render: components already present are complete and valid.
 *
 * `ponytail:` the 32-candidate / 33-parse budget is the protection ceiling;
 * only real streaming samples proving a recovery shortfall justify switching
 * to a tokenizing parser.
 */
import { isGenuiSpec, type GenuiSpec } from './spec.ts'
import { wrapSingleComponentRoot } from './spec.ts'

/** Default repair-candidate budget (adjustable; see the design doc). */
export const MAX_PARTIAL_REPAIR_ATTEMPTS = 32

let repairAttemptsLimit = MAX_PARTIAL_REPAIR_ATTEMPTS

/** Override the repair-candidate budget (tests / tuning). */
export function setMaxPartialRepairAttempts(n: number): void {
  repairAttemptsLimit = n
}

/** One repair candidate: a balanced prefix of the body ending at `end`,
 *  plus the closing brackets to append (empty when already balanced). */
export interface PartialCandidate {
  end: number
  closingSuffix: string
}

/** Result of a partial parse attempt including structural metadata for
 *  streaming repair gating and settled truncation detection. */
export interface PartialParseMeta {
  spec: GenuiSpec | null
  /** True when the root value appears structurally closed (balanced root
   *  brackets or closed top-level JSON string). */
  rootClosed: boolean
  /** True when `spec` came from a prefix candidate rather than a full parse. */
  isPartialPrefix: boolean
  /** True when the parsed result changed since the previous incremental scan. */
  changed: boolean
}

/** Bare single-component root types whose items/rows accumulate progressively
 *  and are safe to render incrementally during streaming. Charts (`chart`,
 *  `echart`, `plot`) are deliberately excluded so half-configured options
 *  never flash or lock chart engines. */
const PROGRESSIVE_BARE_ITEMS_TYPES: ReadonlySet<string> = new Set([
  'col', 'row', 'grid', 'card', 'list', 'steps', 'timeline',
])

/** Check whether a parsed partial candidate is an allowed progressive bare
 *  single-component root with enough complete content to render safely. */
function isProgressiveBareRoot(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) return false
  const v = value as { type?: unknown; columns?: unknown; rows?: unknown; items?: unknown }
  if (typeof v.type !== 'string') return false
  if (v.type === 'table') {
    return Array.isArray(v.columns) && v.columns.length > 0
      && Array.isArray(v.rows) && v.rows.length > 0
  }
  if (PROGRESSIVE_BARE_ITEMS_TYPES.has(v.type)) {
    return Array.isArray(v.items) && v.items.length > 0
  }
  return false
}

/** Push a candidate into a bounded FIFO ring buffer. */
function pushBounded(queue: PartialCandidate[], candidate: PartialCandidate, limit: number): void {
  if (limit <= 0) return
  if (queue.length >= limit) queue.shift()
  queue.push(candidate)
}

/** Merge stratified shallow (top-level) and deep (nested array) candidates
 *  longest-first within `limit`, guaranteeing top-level closure points are
 *  never evicted by deep arrays with >32 elements. */
function mergeStratifiedCandidates(
  shallow: readonly PartialCandidate[],
  deep: readonly PartialCandidate[],
  limit: number,
): PartialCandidate[] {
  if (limit <= 0) return []
  let selected: PartialCandidate[]
  if (shallow.length + deep.length <= limit) {
    selected = [...shallow, ...deep]
  } else if (deep.length === 0) {
    selected = shallow.slice(-limit)
  } else if (shallow.length === 0) {
    selected = deep.slice(-limit)
  } else {
    const minShallowReserve = Math.max(1, Math.min(8, Math.floor(limit / 4)))
    const shallowQuota = Math.min(shallow.length, minShallowReserve)
    const deepQuota = Math.min(deep.length, limit - shallowQuota)
    const extraShallow = Math.min(shallow.length - shallowQuota, limit - shallowQuota - deepQuota)
    selected = [
      ...shallow.slice(-(shallowQuota + extraShallow)),
      ...deep.slice(-deepQuota),
    ]
  }
  selected.sort((a, b) => b.end - a.end)
  const deduped: PartialCandidate[] = []
  for (const c of selected) {
    if (deduped.length === 0 || deduped[deduped.length - 1]!.end !== c.end) deduped.push(c)
  }
  return deduped.slice(0, limit)
}

/** Compute the closing suffix for the remaining open brackets in `stack`. */
function closingSuffixFor(stack: readonly string[]): string {
  let closing = ''
  for (let i = stack.length - 1; i >= 0; i--) closing += stack[i] === '[' ? ']' : '}'
  return closing
}

/** Single left-to-right pass over the raw body. Tracks the bracket stack
 *  (skipping strings/escapes correctly) and records:
 *  - every position where the prefix is fully balanced (trailing comma or
 *    fence tail) — candidate with an empty closing suffix;
 *  - every top-level `items[]` component close (shallow tier, protected from
 *    eviction by deep nested arrays) and every nested array element close
 *    (deep tier, enabling progressive table rows / nested container items).
 *  Candidates are stratified and bounded to `repairAttemptsLimit`, then
 *  returned longest-first, deduplicated by end. The scan stops at the first
 *  unbalanced close — earlier balanced prefixes remain valid candidates.
 *
 * Exposed for tests (the `scannedChars` diagnostic); not exported from the
 * package entry. The parser calls this exactly once per stateless parse.
 */
export function collectPartialCandidates(raw: string): { candidates: PartialCandidate[]; scannedChars: number } {
  const stack: string[] = []
  const shallowCandidates: PartialCandidate[] = []
  const deepCandidates: PartialCandidate[] = []
  let inString = false
  let escaped = false
  let scanned = 0
  for (; scanned < raw.length; scanned++) {
    const ch = raw[scanned]!
    if (inString) {
      if (escaped) escaped = false
      else if (ch === '\\') escaped = true
      else if (ch === '"') inString = false
      continue
    }
    if (ch === '"') {
      inString = true
      continue
    }
    if (ch === '{' || ch === '[') {
      stack.push(ch)
      continue
    }
    if (ch === '}' || ch === ']') {
      const open = stack.pop()
      const expects = ch === '}' ? '{' : '['
      if (open !== expects) {
        // Unbalanced (mismatched or stray close): the tail is unusable, but
        // balanced prefixes recorded earlier stay valid. Stop scanning.
        break
      }
      if (stack.length > 0 && stack[stack.length - 1] === '[') {
        const candidate: PartialCandidate = { end: scanned + 1, closingSuffix: closingSuffixFor(stack) }
        if (stack.length <= 2) pushBounded(shallowCandidates, candidate, repairAttemptsLimit)
        else pushBounded(deepCandidates, candidate, repairAttemptsLimit)
      }
      if (stack.length === 0) {
        // Whole prefix balanced: a complete-JSON candidate (trailing comma /
        // fence tail cases).
        pushBounded(shallowCandidates, { end: scanned + 1, closingSuffix: '' }, repairAttemptsLimit)
      }
      continue
    }
  }
  return {
    candidates: mergeStratifiedCandidates(shallowCandidates, deepCandidates, repairAttemptsLimit),
    scannedChars: scanned,
  }
}

/** Try to parse a candidate as a GenuiSpec.
 *  - `'full'`: allows any valid bare single-component root.
 *  - `'partial'`: allows only whitelisted progressive bare roots.
 *  - `'none'`: disallows bare single-component roots. */
function trySpec(candidate: string, singleRootMode: 'full' | 'partial' | 'none'): GenuiSpec | null {
  try {
    let value: unknown = JSON.parse(candidate)
    // Double-encoded body (issue #186): the whole spec arrived as a JSON
    // string — decode exactly once so the fence channel reaches the guard,
    // which reports the rewrite when the same value arrives un-parsed from a
    // tool call.
    if (typeof value === 'string') {
      try {
        value = JSON.parse(value)
      } catch {
        return null
      }
    }
    if (isGenuiSpec(value)) return value
    // A root-level component list is the envelope minus its braces (issue
    // #186): adopt it as `items` instead of rejecting the body.
    if (Array.isArray(value) && value.length > 0) return { items: value }
    // Single-component roots are part of the documented fence vocabulary
    // (e.g. a bare {"type":"callout",…} body) — wrap into a spec so the
    // items-gated pipeline renders them (panel/append hoisted).
    if (singleRootMode === 'full') return wrapSingleComponentRoot(value)
    if (singleRootMode === 'partial' && isProgressiveBareRoot(value)) return wrapSingleComponentRoot(value)
    return null
  } catch {
    return null
  }
}

/**
 * Per-fence monotonic incremental streaming scanner.
 *
 * Persists bracket-stack and stratified candidate state across streaming frames
 * so each appended chunk scans only the newly arrived bytes (O(N) total across
 * the whole stream instead of O(N²)). Frames with no new closing candidate and
 * an unclosed root short-circuit without calling `JSON.parse`. Any non-monotonic
 * rewrite automatically resets state and falls back to a full scan.
 */
export class StreamingPartialScanner {
  private lastText = ''
  private cursor = 0
  private inString = false
  private escaped = false
  private stack: string[] = []
  private unbalanced = false
  private hasRootClose = false
  private shallowCandidates: PartialCandidate[] = []
  private deepCandidates: PartialCandidate[] = []
  private lastResolvedEnd = -1
  private lastSpec: GenuiSpec | null = null
  private lastIsPartialPrefix = false
  private _totalScannedChars = 0
  /** Optional opaque cached resolution stored by `resolveFence` so callers can
   *  detect unchanged resolutions by reference equality. */
  public cachedResolution: unknown = undefined

  /** Cumulative characters scanned across monotonic calls (for diagnostics/tests). */
  get totalScannedChars(): number {
    return this._totalScannedChars
  }

  /** Reset all incremental state (called on non-monotonic rewrites or clear). */
  reset(): void {
    this.lastText = ''
    this.cursor = 0
    this.inString = false
    this.escaped = false
    this.stack = []
    this.unbalanced = false
    this.hasRootClose = false
    this.shallowCandidates = []
    this.deepCandidates = []
    this.lastResolvedEnd = -1
    this.lastSpec = null
    this.lastIsPartialPrefix = false
    this.cachedResolution = undefined
  }

  /** Whether the root value is structurally closed based on scanned state. */
  isRootClosed(): boolean {
    if (this.lastText.length === 0) return false
    const first = this.lastText[0]
    if (first === '{' || first === '[') {
      return !this.unbalanced && this.stack.length === 0 && this.hasRootClose
    }
    if (first === '"') {
      return !this.inString && this.cursor >= 2
    }
    return false
  }

  /** Advance the incremental scan with the latest raw fence body and return
   *  the parsed spec plus structural metadata. */
  parse(raw: string): PartialParseMeta {
    const text = raw.trimStart()
    if (text.trim() === '') {
      const hadSpec = this.lastSpec !== null
      this.reset()
      return { spec: null, rootClosed: false, isPartialPrefix: false, changed: hadSpec }
    }

    const monotonic = this.lastText.length > 0 && text.startsWith(this.lastText)
    if (!monotonic) {
      this.reset()
    } else if (text.length === this.lastText.length) {
      return {
        spec: this.lastSpec,
        rootClosed: this.isRootClosed(),
        isPartialPrefix: this.lastIsPartialPrefix,
        changed: false,
      }
    }

    let hadNewCandidate = false
    if (!this.unbalanced) {
      for (; this.cursor < text.length; this.cursor++) {
        this._totalScannedChars++
        const ch = text[this.cursor]!
        if (this.inString) {
          if (this.escaped) this.escaped = false
          else if (ch === '\\') this.escaped = true
          else if (ch === '"') this.inString = false
          continue
        }
        if (ch === '"') {
          this.inString = true
          continue
        }
        if (ch === '{' || ch === '[') {
          this.stack.push(ch)
          continue
        }
        if (ch === '}' || ch === ']') {
          const open = this.stack.pop()
          const expects = ch === '}' ? '{' : '['
          if (open !== expects) {
            this.unbalanced = true
            this.cursor++
            break
          }
          if (this.stack.length > 0 && this.stack[this.stack.length - 1] === '[') {
            const candidate: PartialCandidate = {
              end: this.cursor + 1,
              closingSuffix: closingSuffixFor(this.stack),
            }
            if (this.stack.length <= 2) pushBounded(this.shallowCandidates, candidate, repairAttemptsLimit)
            else pushBounded(this.deepCandidates, candidate, repairAttemptsLimit)
            hadNewCandidate = true
          }
          if (this.stack.length === 0) {
            pushBounded(this.shallowCandidates, { end: this.cursor + 1, closingSuffix: '' }, repairAttemptsLimit)
            hadNewCandidate = true
            this.hasRootClose = true
          }
        }
      }
    }
    this.lastText = text
    const rootClosed = this.isRootClosed()

    // Zero-change short-circuit: monotonic append produced no new closure
    // candidate and the root is still open — reuse cached spec without JSON.parse.
    if (monotonic && !hadNewCandidate && !rootClosed) {
      return {
        spec: this.lastSpec,
        rootClosed: false,
        isPartialPrefix: this.lastIsPartialPrefix,
        changed: false,
      }
    }

    // 1. Full parse when the root is structurally closed.
    if (rootClosed) {
      const trimmed = text.trimEnd()
      const full = trySpec(trimmed, 'full')
      if (full !== null) {
        const changed = !monotonic || this.lastResolvedEnd !== trimmed.length || this.lastIsPartialPrefix || this.lastSpec === null
        this.lastSpec = full
        this.lastResolvedEnd = trimmed.length
        this.lastIsPartialPrefix = false
        return { spec: full, rootClosed: true, isPartialPrefix: false, changed }
      }
    }

    // 2. Stratified bounded candidate loop, longest first.
    const candidates = mergeStratifiedCandidates(this.shallowCandidates, this.deepCandidates, repairAttemptsLimit)
    for (const candidate of candidates) {
      // All longer candidates failed; if we hit the previously resolved end
      // under a monotonic append, reuse the cached spec without re-parsing.
      if (monotonic && candidate.end === this.lastResolvedEnd && this.lastSpec !== null) {
        return {
          spec: this.lastSpec,
          rootClosed,
          isPartialPrefix: this.lastIsPartialPrefix,
          changed: false,
        }
      }
      const spec = trySpec(text.slice(0, candidate.end) + candidate.closingSuffix, 'partial')
      if (spec !== null) {
        const changed = !monotonic || candidate.end !== this.lastResolvedEnd || this.lastSpec === null
        this.lastSpec = spec
        this.lastResolvedEnd = candidate.end
        this.lastIsPartialPrefix = true
        return { spec, rootClosed, isPartialPrefix: true, changed }
      }
    }

    const hadSpec = this.lastSpec !== null
    this.lastSpec = null
    this.lastResolvedEnd = -1
    this.lastIsPartialPrefix = false
    return { spec: null, rootClosed, isPartialPrefix: false, changed: !monotonic || hadSpec || rootClosed }
  }
}

/**
 * Parse a possibly incomplete genui spec body with structural metadata.
 * Uses `scanner` incrementally when supplied, or performs a single stateless
 * pass otherwise.
 */
export function parsePartialGenuiSpecWithMeta(raw: string, scanner?: StreamingPartialScanner): PartialParseMeta {
  if (scanner !== undefined) return scanner.parse(raw)

  const text = raw.trim()
  if (text === '') return { spec: null, rootClosed: false, isPartialPrefix: false, changed: true }

  // 1. Full parse (settled / already-complete body).
  const full = trySpec(text, 'full')
  if (full !== null) return { spec: full, rootClosed: true, isPartialPrefix: false, changed: true }

  // 2. Bounded stratified repair: ONE forward scan, at most `repairAttemptsLimit`
  //    candidates, longest first — never a re-scan per `}`.
  const { candidates } = collectPartialCandidates(text)
  const rootClosed = candidates.some(c => c.closingSuffix === '')
  for (const candidate of candidates) {
    const spec = trySpec(text.slice(0, candidate.end) + candidate.closingSuffix, 'partial')
    if (spec !== null) return { spec, rootClosed, isPartialPrefix: true, changed: true }
  }

  // 3. Not even one complete element yet (e.g. `{"items":[{"type":"tex`).
  return { spec: null, rootClosed, isPartialPrefix: false, changed: true }
}

/**
 * Parse a possibly incomplete genui spec body.
 * @param raw - the fence body as accumulated so far.
 * @returns a spec containing only finished components, or null when nothing
 *   usable has been written yet.
 */
export function parsePartialGenuiSpec(raw: string): GenuiSpec | null {
  return parsePartialGenuiSpecWithMeta(raw).spec
}
