/**
 * Sanitized state summary & card-refine draft builders.
 *
 * Strictly excludes:
 * 1. `inputType: 'password'` fields (both key names and values).
 * 2. Any field or answer group currently hidden by a `when` condition.
 * 3. Blank values and incomplete numeric edits.
 *
 * Deterministically bounded to MAX_SUMMARY_ENTRIES (16) entries and
 * MAX_SUMMARY_CHARS (600) characters so composer drafts stay compact and readable.
 */
import { resolveComputedVisibility } from './computed-visibility.ts'
import { resolveVisualState, restoreVisualStates, visualSource } from './blocks/visual-state.ts'
import { t } from './i18n/index.ts'
import type { BlockInteractionState } from './interaction-store.ts'
import { parseDecimalNumber } from './safe-math.ts'
import type { GenuiSpec } from './spec.ts'
import { compileSubmissionRegistry } from './submission-registry.ts'
import { walkGenuiNodes } from './walk-spec.ts'

export const MAX_SUMMARY_ENTRIES = 16
export const MAX_SUMMARY_CHARS = 600

const SENSITIVE_VISUAL_KEY = /(?:password|passwd|secret|token|api[-_]?key|credential|auth|private[-_]?key)/i

export interface StateSummaryEntry {
  key: string
  value: string
}

export interface SanitizedStateSummary {
  entries: StateSummaryEntry[]
  text: string
  count: number
  truncated: boolean
}

function collectExcludedFields(spec: GenuiSpec, fields: Record<string, string>): Set<string> {
  const excluded = new Set<string>()
  walkGenuiNodes(spec, node => {
    if (node.type !== 'input' || node.id === undefined) return
    const draft = Object.hasOwn(fields, node.id) ? fields[node.id] : undefined
    if (node.inputType === 'password'
      || (node.inputType === 'number' && draft !== undefined && parseDecimalNumber(draft) === undefined)) {
      excluded.add(node.id)
    }
  })
  return excluded
}

function compactValue(raw: string, maxLen = 80): string {
  const normalized = raw.replace(/\s+/g, ' ').trim()
  if (normalized.length <= maxLen) return normalized
  return `${normalized.slice(0, maxLen - 1)}…`
}

function flattenVisualJson(
  prefix: string,
  value: unknown,
  out: StateSummaryEntry[],
  depth = 0,
): void {
  if (out.length >= MAX_SUMMARY_ENTRIES * 2 || depth > 3) return
  if (value === null || value === undefined) return
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (trimmed !== '') out.push({ key: prefix, value: compactValue(trimmed) })
    return
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    out.push({ key: prefix, value: String(value) })
    return
  }
  if (Array.isArray(value)) {
    const primitives = value
      .filter((item): item is string | number | boolean =>
        typeof item === 'string' || typeof item === 'number' || typeof item === 'boolean')
      .map(item => String(item).trim())
      .filter(Boolean)
    if (primitives.length > 0) {
      out.push({ key: prefix, value: compactValue(primitives.join(', ')) })
    }
    return
  }
  if (typeof value === 'object') {
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      const cleanKey = k.trim()
      if (cleanKey === '' || SENSITIVE_VISUAL_KEY.test(cleanKey)) continue
      flattenVisualJson(`${prefix}.${cleanKey}`, v, out, depth + 1)
    }
  }
}

/** Extract a deterministic, secret-free, visibility-aware state summary from a spec + snapshot. */
export function extractSanitizedStateSummary(
  spec: GenuiSpec,
  state: BlockInteractionState | undefined,
): SanitizedStateSummary {
  if (state === undefined) return { entries: [], text: '', count: 0, truncated: false }
  const excluded = collectExcludedFields(spec, state.fields ?? {})
  // A patch may have removed or replaced a field since the last snapshot.
  const { members } = compileSubmissionRegistry(spec)
  const safeFields = Object.fromEntries(Object.entries(state.fields ?? {}).filter(([id]) =>
    members.get(id)?.kind === 'field' && !excluded.has(id)))
  const answers = Object.fromEntries(Object.entries(state.answers ?? {}).filter(([id, choice]) => {
    const member = members.get(id)
    return member?.kind === 'radio' && member.options.includes(choice)
  }))
  const multiAnswers = Object.fromEntries(Object.entries(state.multiAnswers ?? {}).flatMap(([id, choices]) => {
    const member = members.get(id)
    if (member?.kind !== 'checkbox') return []
    return [[id, choices.filter(choice => member.choices.has(choice)).slice(0, member.limit ?? choices.length)] as const]
  }))
  const { hiddenKeys } = resolveComputedVisibility(spec, {
    fields: safeFields,
    answers,
    multiAnswers,
  })

  const rawEntries: StateSummaryEntry[] = []

  for (const [id, value] of Object.entries(safeFields)) {
    if (hiddenKeys.has(id)) continue
    const trimmed = value.trim()
    if (trimmed === '') continue
    rawEntries.push({ key: id, value: compactValue(trimmed) })
  }

  for (const [group, choice] of Object.entries(answers)) {
    if (excluded.has(group) || hiddenKeys.has(group)) continue
    const trimmed = choice.trim()
    if (trimmed === '') continue
    rawEntries.push({ key: group, value: compactValue(trimmed) })
  }

  for (const [group, choices] of Object.entries(multiAnswers)) {
    if (excluded.has(group) || hiddenKeys.has(group)) continue
    const nonEmpty = choices.map(c => c.trim()).filter(Boolean)
    if (nonEmpty.length === 0) continue
    rawEntries.push({ key: group, value: compactValue(nonEmpty.join(', ')) })
  }

  const safeVisualStates = restoreVisualStates(state.visualStates)
  if (Object.keys(safeVisualStates).length > 0) {
    const stable = typeof spec.stateId === 'string' && spec.stateId.trim() !== ''
    const seenVisualIds = new Set<string>()
    walkGenuiNodes(spec, node => {
      if (node.type !== 'visual' || typeof node.id !== 'string' || node.id.trim() === '') return
      if (hiddenKeys.has(node.id) || seenVisualIds.has(node.id)) return
      seenVisualIds.add(node.id)
      const source = visualSource(node)
      const raw = resolveVisualState(safeVisualStates, node.id, source, stable)
      if (raw === undefined) return
      try {
        const parsed = JSON.parse(raw) as unknown
        flattenVisualJson(node.id, parsed, rawEntries)
      } catch {
        // Ignore unparseable snapshots.
      }
    })
  }

  if (rawEntries.length === 0) return { entries: [], text: '', count: 0, truncated: false }

  let truncated = rawEntries.length > MAX_SUMMARY_ENTRIES
  const bounded = rawEntries.slice(0, MAX_SUMMARY_ENTRIES)
  const kept: StateSummaryEntry[] = []
  let text = ''

  for (const entry of bounded) {
    const piece = `${entry.key}=${entry.value}`
    const candidate = text === '' ? piece : `${text}; ${piece}`
    if (candidate.length > MAX_SUMMARY_CHARS) {
      truncated = true
      if (text === '') {
        const clipped = `${piece.slice(0, Math.max(1, MAX_SUMMARY_CHARS - 1))}…`
        text = clipped
        kept.push({ key: entry.key, value: compactValue(entry.value, Math.max(8, MAX_SUMMARY_CHARS - entry.key.length - 2)) })
      }
      break
    }
    text = candidate
    kept.push(entry)
  }

  if (truncated && !text.endsWith('…')) {
    text = text.length + 1 <= MAX_SUMMARY_CHARS
      ? `${text}…`
      : `${text.slice(0, Math.max(1, MAX_SUMMARY_CHARS - 1))}…`
  }

  return { entries: kept, text, count: kept.length, truncated }
}

/** Collect distinct component types present in the spec for concise card identification. */
export function summarizeSpecComponents(spec: GenuiSpec, maxTypes = 5): string[] {
  const types: string[] = []
  const seen = new Set<string>()
  const layoutTypes = new Set(['row', 'col', 'grid', 'card', 'divider'])
  walkGenuiNodes(spec, node => {
    if (layoutTypes.has(node.type) || seen.has(node.type)) return
    seen.add(node.type)
    if (types.length < maxTypes) types.push(node.type)
  })
  if (types.length === 0) {
    walkGenuiNodes(spec, node => {
      if (seen.has(node.type)) return
      seen.add(node.type)
      if (types.length < maxTypes) types.push(node.type)
    })
  }
  return types
}

/** Build composer draft prefix for "Continue with current panel state". */
export function buildContinueWithStateDraft(
  spec: GenuiSpec,
  state: BlockInteractionState | undefined,
): string {
  const summary = extractSanitizedStateSummary(spec, state)
  if (summary.count === 0) return ''
  const title = spec.title?.trim()
  return title
    ? t('state.continuePrefix', { title, summary: summary.text })
    : t('state.continuePrefixUntitled', { summary: summary.text })
}

/** Build composer draft prefix for card-level "Refine this card". */
export function buildCardRefineDraft(
  spec: GenuiSpec,
  state: BlockInteractionState | undefined,
): string {
  const title = spec.title?.trim() || t('state.untitledCard')
  const components = summarizeSpecComponents(spec).join(' / ') || 'genui'
  const summary = extractSanitizedStateSummary(spec, state)
  return summary.count > 0
    ? t('state.refinePrefixWithState', { title, components, summary: summary.text })
    : t('state.refinePrefix', { title, components })
}
