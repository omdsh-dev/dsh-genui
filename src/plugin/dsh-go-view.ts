import type { GenuiSpec } from '../client/spec.ts'
import type { CountHost } from '../shared/usage.ts'
import { compileDshGo, fitsNativeView, type NativeDegradation } from './dsh-go-compiler.ts'
import type { NativeView } from './dsh-go-types.ts'

/** Aggregate compiler degradations into closed local host counters. */
export function countNativeDegradations(degradations: readonly NativeDegradation[], count?: CountHost): void {
  if (!count || degradations.length === 0) return
  let unmapped = 0
  let unsupported = 0
  let panelOnly = 0
  for (const item of degradations) {
    if (item.kind === 'unmapped') unmapped++
    else if (item.reason === 'panel_only') panelOnly++
    else unsupported++
  }
  if (unmapped > 0) count('native.degrade_unmapped', unmapped)
  if (unsupported > 0) count('native.degrade_unsupported', unsupported)
  if (panelOnly > 0) count('native.degrade_panel_only', panelOnly)
}

/** A complete read-only projection; tool cards have no native action handler. */
export function toDshGoView(spec: GenuiSpec, count?: CountHost): NativeView | null {
  try {
    if (spec.panel || spec.append) return null
    const result = compileDshGo(spec,'tool')
    countNativeDegradations(result.degradations, count)
    return result.issues.length || !fitsNativeView(result.view,'tool') ? null:result.view
  } catch { return null }
}
