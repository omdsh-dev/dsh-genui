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
import { evaluateWhen, type ConditionState } from './conditions.ts'
import { t } from './i18n/index.ts'
import type { BlockInteractionState, ViewFocusContext } from './interaction-store.ts'
import { collectPlotParams } from './plot-params.ts'
import { parseDecimalNumber } from './safe-math.ts'
import type { GenuiNode, GenuiSpec } from './spec.ts'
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

export interface RefinableNodeInfo {
  id: string
  type: string
  label: string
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

function resolveSanitizedVisibility(spec: GenuiSpec, state: BlockInteractionState | undefined) {
  const excluded = collectExcludedFields(spec, state?.fields ?? {})
  const { members } = compileSubmissionRegistry(spec)
  const safeFields = Object.fromEntries(Object.entries(state?.fields ?? {}).filter(([id]) =>
    members.get(id)?.kind === 'field' && !excluded.has(id)))
  const answers = Object.fromEntries(Object.entries(state?.answers ?? {}).filter(([id, choice]) => {
    const member = members.get(id)
    return member?.kind === 'radio' && member.options.includes(choice)
  }))
  const multiAnswers = Object.fromEntries(Object.entries(state?.multiAnswers ?? {}).flatMap(([id, choices]) => {
    const member = members.get(id)
    if (member?.kind !== 'checkbox') return []
    return [[id, choices.filter(choice => member.choices.has(choice)).slice(0, member.limit ?? choices.length)] as const]
  }))
  const { hiddenKeys, computedResult } = resolveComputedVisibility(spec, {
    fields: safeFields,
    answers,
    multiAnswers,
  })
  const condState: ConditionState = {
    fields: safeFields,
    answers,
    multiAnswers,
    computed: computedResult.values,
    conditionHidden: hiddenKeys,
  }
  return { excluded, safeFields, answers, multiAnswers, hiddenKeys, condState }
}

function nodeDisplayLabel(node: GenuiNode, fallbackId: string): string {
  const record = node as unknown as Record<string, unknown>
  for (const key of ['title', 'caption', 'label', 'heading', 'question']) {
    const val = record[key]
    if (typeof val === 'string' && val.trim() !== '') {
      return compactValue(val, 36)
    }
  }
  return compactValue(fallbackId, 36)
}

/** Extract a deterministic, secret-free, visibility-aware state summary from a spec + snapshot. */
export function extractSanitizedStateSummary(
  spec: GenuiSpec,
  state: BlockInteractionState | undefined,
): SanitizedStateSummary {
  if (state === undefined) return { entries: [], text: '', count: 0, truncated: false }
  const { excluded, safeFields, answers, multiAnswers, hiddenKeys } = resolveSanitizedVisibility(spec, state)

  const plotLabelMap = new Map<string, string>()
  walkGenuiNodes(spec, (node, path) => {
    if (node.type === 'plot') {
      for (const p of collectPlotParams(node, path)) {
        plotLabelMap.set(p.key, p.displayLabel)
      }
    }
  })

  const rawEntries: StateSummaryEntry[] = []

  for (const [id, value] of Object.entries(safeFields)) {
    if (hiddenKeys.has(id)) continue
    const trimmed = value.trim()
    if (trimmed === '') continue
    const label = plotLabelMap.get(id) ?? id
    rawEntries.push({ key: label, value: compactValue(trimmed) })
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

/** Enumerate visible, non-secret named nodes that can be targeted for node-level refinement. */
export function collectRefinableNodes(
  spec: GenuiSpec,
  state?: BlockInteractionState,
  maxItems = 8,
): RefinableNodeInfo[] {
  const { hiddenKeys } = resolveSanitizedVisibility(spec, state)
  const result: RefinableNodeInfo[] = []
  const seen = new Set<string>()
  walkGenuiNodes(spec, node => {
    if (result.length >= maxItems) return
    if (!('id' in node) || typeof node.id !== 'string' || node.id.trim() === '') return
    if (node.type === 'input' && node.inputType === 'password') return
    if (hiddenKeys.has(node.id)) return
    if (seen.has(node.id)) return
    seen.add(node.id)
    result.push({
      id: node.id,
      type: node.type,
      label: nodeDisplayLabel(node, node.id),
    })
  })
  return result
}

/** Validate that a recorded `viewFocus` still points to a visible, non-secret node in `spec`. */
export function resolveValidViewFocus(
  spec: GenuiSpec,
  state: BlockInteractionState | undefined,
): ViewFocusContext | undefined {
  const focus = state?.viewFocus
  if (focus === undefined) return undefined
  const label = compactValue(focus.label, 80)
  if (label === '') return undefined
  const value = focus.value !== undefined ? compactValue(focus.value, 80) : undefined

  const { hiddenKeys, condState } = resolveSanitizedVisibility(spec, state)
  if (focus.nodeId !== undefined) {
    if (hiddenKeys.has(focus.nodeId)) return undefined
    let matched = false
    walkGenuiNodes(spec, node => {
      if (matched) return
      if (!('id' in node) || node.id !== focus.nodeId) return
      if (node.type === 'input' && node.inputType === 'password') return
      matched = true
    })
    if (!matched) return undefined
    return {
      nodeId: focus.nodeId,
      nodeType: focus.nodeType,
      label,
      ...(value !== undefined && value !== '' ? { value } : {}),
    }
  }

  // Unnamed node focus: ensure at least one visible node of `focus.nodeType` exists.
  let hasVisibleType = false
  walkGenuiNodes(spec, node => {
    if (hasVisibleType) return
    if (node.type !== focus.nodeType) return
    if (node.when !== undefined && !evaluateWhen(node.when, condState)) return
    hasVisibleType = true
  })
  if (!hasVisibleType) return undefined
  return {
    nodeType: focus.nodeType,
    label,
    ...(value !== undefined && value !== '' ? { value } : {}),
  }
}

function mergeSummaryWithFocus(
  summary: SanitizedStateSummary,
  focus: ViewFocusContext | undefined,
): string {
  if (focus === undefined) return summary.text
  if (focus.nodeId !== undefined && summary.entries.some(e => e.key === focus.nodeId)) {
    return summary.text
  }
  if (summary.count >= MAX_SUMMARY_ENTRIES) return summary.text
  const focusKey = focus.nodeId ?? focus.nodeType
  const focusVal = focus.value !== undefined && focus.value !== ''
    ? `${focus.label} (${focus.value})`
    : focus.label
  const piece = `${focusKey}=${focusVal}`
  if (summary.text === '') {
    return piece.length <= MAX_SUMMARY_CHARS
      ? piece
      : `${piece.slice(0, Math.max(1, MAX_SUMMARY_CHARS - 1))}…`
  }
  const candidate = `${summary.text}; ${piece}`
  if (candidate.length <= MAX_SUMMARY_CHARS) return candidate
  return summary.text.endsWith('…')
    ? summary.text
    : (summary.text.length + 1 <= MAX_SUMMARY_CHARS
        ? `${summary.text}…`
        : `${summary.text.slice(0, Math.max(1, MAX_SUMMARY_CHARS - 1))}…`)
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

/** Build composer draft prefix for "Continue with state" (panel or inline card). */
export function buildContinueWithStateDraft(
  spec: GenuiSpec,
  state: BlockInteractionState | undefined,
  options?: { surface?: 'panel' | 'inline' },
): string {
  const summary = extractSanitizedStateSummary(spec, state)
  const focus = resolveValidViewFocus(spec, state)
  const combined = mergeSummaryWithFocus(summary, focus)
  if (combined === '') return ''
  const title = spec.title?.trim()
  if (options?.surface === 'inline') {
    return title
      ? t('state.continueInlinePrefix', { title, summary: combined })
      : t('state.continueInlinePrefixUntitled', { summary: combined })
  }
  return title
    ? t('state.continuePrefix', { title, summary: combined })
    : t('state.continuePrefixUntitled', { summary: combined })
}

/** Build composer draft prefix for card-level or node-targeted "Refine this card". */
export function buildCardRefineDraft(
  spec: GenuiSpec,
  state: BlockInteractionState | undefined,
  options?: { targetNodeId?: string; surface?: 'panel' | 'inline' },
): string {
  const title = spec.title?.trim() || t('state.untitledCard')
  const summary = extractSanitizedStateSummary(spec, state)
  const focus = resolveValidViewFocus(spec, state)
  const combined = mergeSummaryWithFocus(summary, focus)

  if (options?.targetNodeId !== undefined) {
    const target = collectRefinableNodes(spec, state, 64).find(n => n.id === options.targetNodeId)
    if (target !== undefined) {
      if (options.surface === 'panel') {
        return combined !== ''
          ? t('state.refineNodePanelPrefixWithState', {
              nodeLabel: target.label,
              nodeType: target.type,
              nodeId: target.id,
              title,
              summary: combined,
            })
          : t('state.refineNodePanelPrefix', {
              nodeLabel: target.label,
              nodeType: target.type,
              nodeId: target.id,
              title,
            })
      }
      return combined !== ''
        ? t('state.refineNodePrefixWithState', {
            nodeLabel: target.label,
            nodeType: target.type,
            nodeId: target.id,
            title,
            summary: combined,
          })
        : t('state.refineNodePrefix', {
            nodeLabel: target.label,
            nodeType: target.type,
            nodeId: target.id,
            title,
          })
    }
  }

  const components = summarizeSpecComponents(spec).join(' / ') || 'genui'
  return combined !== ''
    ? t('state.refinePrefixWithState', { title, components, summary: combined })
    : t('state.refinePrefix', { title, components })
}
