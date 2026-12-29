/**
 * Deterministic field-key and normalization helpers for `PlotBlock` built-in
 * parameter sliders so they share the same `answers.fields` persistence,
 * `when`-visibility, submission-registry, and state-summary pipeline as
 * standalone `slider` controls.
 * @module @changfenhuang/dsh-genui/client/plot-params
 */
import { GENUI_LIMITS } from './genui-runtime/index.ts'
import type { GenuiPlot } from './spec.ts'

export const PLOT_PARAM_PREFIX = '__plot__:'

export interface PlotParamDescriptor {
  key: string
  seriesIndex: number
  paramName: string
  displayLabel: string
  min: number
  max: number
  step: number
  defaultValue: number
}

/** Deterministic field key isolated from user-declared form ids. */
export function plotParamFieldKey(path: string, seriesIndex: number, paramName: string): string {
  return `${PLOT_PARAM_PREFIX}${path}:${seriesIndex}:${paramName}`
}

export function isPlotParamFieldKey(key: string): boolean {
  return key.startsWith(PLOT_PARAM_PREFIX)
}

/** Collect all parameter descriptors for a `plot` node at `path`. */
export function collectPlotParams(plot: GenuiPlot, path: string): PlotParamDescriptor[] {
  const result: PlotParamDescriptor[] = []
  const series = plot.series.slice(0, GENUI_LIMITS.maxPlotSeries)
  const multiSeries = series.length > 1
  for (let si = 0; si < series.length; si++) {
    const s = series[si]!
    const seriesLabel = s.label?.trim()
    for (const p of s.params ?? []) {
      if (p === null || p === undefined || typeof p.name !== 'string' || p.name.trim() === '') continue
      const min = typeof p.min === 'number' && Number.isFinite(p.min) ? p.min : 0
      const max = typeof p.max === 'number' && Number.isFinite(p.max) ? Math.max(min, p.max) : Math.max(min, 10)
      const step = typeof p.step === 'number' && Number.isFinite(p.step) && p.step > 0 ? p.step : 0.1
      const defaultValue = typeof p.value === 'number' && Number.isFinite(p.value) ? p.value : min
      const displayLabel = seriesLabel
        ? `${seriesLabel} · ${p.name}`
        : multiSeries
          ? `${s.expr} · ${p.name}`
          : p.name
      result.push({
        key: plotParamFieldKey(path, si, p.name),
        seriesIndex: si,
        paramName: p.name,
        displayLabel,
        min,
        max,
        step,
        defaultValue,
      })
    }
  }
  return result
}

/** Clamp and snap a persisted/draft plot parameter value to its declared bounds. */
export function normalizePlotParamValue(
  param: Pick<PlotParamDescriptor, 'min' | 'max' | 'step' | 'defaultValue'>,
  saved: number,
): number {
  const { min, max, step, defaultValue } = param
  const value = Number.isFinite(saved) ? saved : defaultValue
  const clamped = Math.max(min, Math.min(value, max))
  const index = Math.round((clamped - min) / step)
  const last = Math.floor((max - min) / step + 1e-10)
  const snapped = min + Math.min(last, Math.max(0, index)) * step
  return Number.isFinite(snapped) ? Number(snapped.toPrecision(14)) : defaultValue
}
