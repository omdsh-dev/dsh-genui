import type { GenuiSlider } from './spec.ts'

/** Keep the stored payload, number label and native range input on the same step. */
export function normalizeSlider(node: GenuiSlider, saved: number): number {
  const min = node.min ?? 0
  const max = Math.max(min, node.max ?? 100)
  const step = node.step && node.step > 0 ? node.step : 1
  const value = Number.isFinite(saved) ? saved : node.value ?? min
  const index = Math.round((Math.max(min, Math.min(value, max)) - min) / step)
  const last = Math.floor((max - min) / step + 1e-10)
  const snapped = min + Math.min(last, index) * step
  return Number.isFinite(snapped) ? Number(snapped.toPrecision(14)) : min
}
