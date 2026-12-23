import type { GenuiSpec } from '../client/spec.ts'
import type { CountHost } from '../shared/usage.ts'
import { compileDshGo, fitsNativeView, reportNativeDegradations } from './dsh-go-compiler.ts'
import type { NativeView } from './dsh-go-types.ts'

/** A complete read-only projection; tool cards have no native action handler. */
export function toDshGoView(spec: GenuiSpec, count?: CountHost): NativeView | null {
  try {
    if (spec.panel || spec.append) return null
    const result = compileDshGo(spec,'tool')
    reportNativeDegradations(result.degradations, count)
    if (result.issues.length) return null
    if (!fitsNativeView(result.view,'tool')) {
      count?.('native.budget_exceeded.tool')
      return null
    }
    return result.view
  } catch { return null }
}
