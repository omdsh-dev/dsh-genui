import { collectHiddenKeys, type ConditionState } from './conditions.ts'
import { evaluateComputed, getComputedPlanInputIds } from './computed.ts'
import type { GenuiSpec } from './spec.ts'

/** A formula can hide an input to a different formula. Resolve both together
 * so the card and the continue/refine draft agree on which values are visible.
 * The renderer may use a last valid numeric value while a draft is incomplete. */
export function resolveComputedVisibility(
  spec: GenuiSpec,
  state: Omit<ConditionState, 'computed'>,
  effectiveFields = state.fields,
) {
  const { answers, multiAnswers } = state
  let result = evaluateComputed(spec, effectiveFields, { answers, multiAnswers })
  const collect = () => collectHiddenKeys(spec.items, { ...state, computed: result.values })
  let hidden = collect()
  const inputIds = getComputedPlanInputIds(spec)
  if (Array.from(hidden).some(key => inputIds.has(key))) {
    const maxIterations = Math.min(16, inputIds.size + 2)
    for (let i = 0; i < maxIterations; i++) {
      result = evaluateComputed(spec, effectiveFields, { answers, multiAnswers, hidden })
      const next = collect()
      if (next.size === hidden.size && [...next].every(key => hidden.has(key))) {
        return { computedResult: result, hiddenKeys: hidden }
      }
      hidden = next
    }
    // If an incomplete streaming spec oscillates, withhold both sets of fields.
    result = evaluateComputed(spec, effectiveFields, { answers, multiAnswers, hidden })
    hidden = new Set([...hidden, ...collect()])
    result = evaluateComputed(spec, effectiveFields, { answers, multiAnswers, hidden })
  }
  return { computedResult: result, hiddenKeys: hidden }
}
