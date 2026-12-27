import type { GenuiSpec } from '../client/spec.ts'
import { compileDshGo, fitsNativeView } from './dsh-go-compiler.ts'
import type { NativeDegradation } from './dsh-go-compiler.ts'
import type { NativeView } from './dsh-go-types.ts'

export interface DshGoViewResult {
  view: NativeView | null
  degradations: NativeDegradation[]
}

/** A complete read-only projection with non-blocking partial degradation and empty-shell protection. */
export function compileDshGoView(spec: GenuiSpec): DshGoViewResult {
  try {
    if (spec.panel || spec.append) return { view: null, degradations: [] }
    const result = compileDshGo(spec, 'tool')
    const valid = !result.issues.length && result.hasEffectiveContent && fitsNativeView(result.view, 'tool')
    return { view: valid ? result.view : null, degradations: result.degradations }
  } catch {
    return { view: null, degradations: [] }
  }
}

/** A complete read-only projection; tool cards have no native action handler. */
export function toDshGoView(spec: GenuiSpec): NativeView | null {
  return compileDshGoView(spec).view
}
