/**
 * PlotBlock: renders one or more math functions as an SVG line chart. The
 * model supplies expressions (e.g. "sin(x)") which are evaluated by the
 * SafeMath white-listed evaluator — never eval — and sampled into polylines.
 * Pure SVG: linear x/y scales computed in place, no chart library.
 *
 * v2 interactivity: series may declare `params` (e.g. {a: 2} in "a*sin(x)")
 * which render as live sliders under the chart — dragging re-samples the
 * curve in place. The plot itself supports drag-to-pan and wheel-to-zoom.
 */
import { renderInline } from './inline.ts'
import { memo, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react'
import { compileMathExprProgram, sampleExpr, sampleProgram, type SafeMathProgram } from './safe-math.ts'
import './tokens.module.css'
import css from './PlotBlock.module.css'
import { useT } from './i18n/index.ts'
import { ViewportControls, useViewportKeyboard } from './a11y/index.ts'

export interface PlotSeriesParam {
  name: string
  value: number
  min?: number | undefined
  max?: number | undefined
  step?: number | undefined
  /** v1.5: animate this parameter from its initial value to this target. */
  animateTo?: number | undefined
  /** Animation duration in ms (default 4000). */
  durationMs?: number | undefined
  /** Loop the animation (default false). */
  loop?: boolean | undefined
}

export interface PlotSeries {
  /** Math expression in x. */
  expr: string
  /** Optional label shown in a legend row. */
  label?: string | undefined
  /** Stroke color; defaults to the accent token (multi-series auto-assign). */
  color?: string | undefined
  /** v2.9 draw shape: line (default), area (fill to baseline), scatter. */
  kind?: 'line' | 'area' | 'scatter' | undefined
  /** v2: adjustable parameters, one slider each, live re-render. */
  params?: PlotSeriesParam[] | undefined
}

/** Categorical palette for multi-series plots: host static tokens only
 * (design system v2 — same families as the chart/avatar palettes in
 * GenuiBlock, no off-theme hexes). CSS custom properties resolve inside
 * inline `style` on SVG strokes and legend swatches. */
export const PLOT_COLORS = [
  'var(--dsw-static-deepseek-400)',
  'var(--dsw-static-green-400)',
  'var(--dsw-static-amber-400)',
  'var(--dsw-static-red-400)',
  'var(--dsw-static-blue-450)',
  'var(--dsw-static-deepseek-450)',
  'var(--dsw-static-neutral-bluish-400)',
  'var(--dsw-static-deepseek-300)',
]

/** Series color: explicit wins; multi-series auto-assign from the palette. */
const seriesColor = (i: number, n: number, c?: string): string | undefined =>
  c ?? (n > 1 ? PLOT_COLORS[i % PLOT_COLORS.length] : undefined)

export interface PlotBlockProps {
  /** Functions to draw, in draw order. */
  series: PlotSeries[]
  /** Horizontal range, inclusive. */
  xMin?: number | undefined
  xMax?: number | undefined
  /** Vertical bounds; omitted = auto-fit to the sampled data. */
  yMin?: number | undefined
  yMax?: number | undefined
  /** Chart title. */
  title?: string | undefined
  /** Persisted parameter overrides keyed by `${seriesIndex}:${paramName}` (from answers.fields). */
  persistedParams?: Readonly<Record<string, number>> | undefined
  /** Callback when the user drags a parameter slider. */
  onParamChange?: ((seriesIndex: number, paramName: string, value: number) => void) | undefined
  /** Callback when an external `$computed` update invalidates a persisted override. */
  onParamClear?: ((seriesIndex: number, paramName: string) => void) | undefined
  /** Callback when the user clicks Reset to clear persisted overrides. */
  onParamsReset?: (() => void) | undefined
}

const DEFAULT_WIDTH = 480
const HEIGHT = 220
const PAD_L_MIN = 34
const PAD_R = 10
const PAD_T = 14
const PAD_B = 24
const SAMPLES = 240

/** Measured plot width in CSS pixels (1 SVG unit = 1px) so axis labels keep
 *  their true pixel size at every container width, matching LineChartNode. */
function useMeasuredWidth(defaultWidth = DEFAULT_WIDTH): [RefObject<HTMLDivElement>, number] {
  const ref = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(defaultWidth)
  useLayoutEffect(() => {
    const el = ref.current
    if (el === null) return
    const measure = (): void => {
      const cs = getComputedStyle(el)
      const padX = (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0)
      const next = Math.round(el.clientWidth - padX)
      if (next > 0) setWidth(next)
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  return [ref, width]
}

/** Auto-fit y-range from finite samples with a small margin. */
function fitY(points: ReadonlyArray<readonly [number, number]>): [number, number] {
  let lo = Infinity
  let hi = -Infinity
  for (const [, y] of points) {
    if (y < lo) lo = y
    if (y > hi) hi = y
  }
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return [-1, 1]
  if (lo === hi) { lo -= 1; hi += 1 }
  const pad = (hi - lo) * 0.08
  return [lo - pad, hi + pad]
}

function niceTicks(min: number, max: number, count = 5): number[] {
  const span = max - min
  if (!Number.isFinite(span) || span <= 0) return []
  const step = Math.pow(10, Math.floor(Math.log10(span / count)))
  const err = span / count / step
  const mult = err >= 7.5 ? 10 : err >= 3.5 ? 5 : err >= 1.5 ? 2 : 1
  const size = step * mult
  const ticks: number[] = []
  for (let v = Math.ceil(min / size) * size; v <= max + size * 1e-9; v += size) {
    ticks.push(Math.round(v * 1e9) / 1e9)
  }
  return ticks
}

function formatTick(v: number): string {
  if (Math.abs(v) >= 1e5 || (Math.abs(v) < 1e-3 && v !== 0)) return v.toExponential(1)
  return String(Math.round(v * 100) / 100)
}

/** Polyline with manual points sync: React 18 does not reliably update the
 * SVG `points` attribute when only the value changes (the element is diffed
 * but the attribute write is skipped), so this wrapper writes it through a
 * ref on every render. */
function Polyline({ points, className, color }: { points: string; className: string | undefined; color?: string | undefined }) {
  // React 18 does not reliably update the SVG `points` attribute when the
  // value changes on an existing element (the DOM write is skipped). Keying
  // the element on a prefix of the points string forces a fresh element per
  // distinct curve, which sidesteps the update entirely. The prefix must
  // change whenever the curve changes: include the first and last point.
  const key = points.length > 40 ? `${points.slice(0, 16)}|${points.slice(-16)}` : points
  return (
    <polyline
      key={key}
      points={points}
      className={className}
      style={color !== undefined ? { stroke: color } : undefined}
    />
  )
}

function computeDefaultView(
  series: PlotSeries[],
  propXMin: number,
  propXMax: number,
  yMin: number | undefined,
  yMax: number | undefined,
): { xMin: number; xMax: number; yMin: number; yMax: number } {
  // Fit y from the default parameter values (the same fallback the render
  // path uses), so the initial axis already frames the default curve.
  const defaults: Record<string, number> = {}
  for (const [si, s] of series.entries()) {
    for (const p of s.params ?? []) {
      if (p !== null && p !== undefined) defaults[`${si}:${p.name}`] = p.value
    }
  }
  const probe = series.map((s, si) => {
    const p: Record<string, number> = {}
    for (const param of s.params ?? []) {
      if (param === null || param === undefined) continue
      p[param.name] = defaults[`${si}:${param.name}`] ?? param.value
    }
    return sampleExpr(s.expr, propXMin, propXMax, SAMPLES, p)
  })
  const [autoLo, autoHi] = fitY(probe.flatMap(p => p))
  return {
    xMin: propXMin,
    xMax: propXMax,
    yMin: yMin ?? autoLo,
    yMax: yMax ?? autoHi,
  }
}

/** Render one plot: grid, axes, one polyline per series, legend, sliders. */
export const PlotBlock = memo(function PlotBlock({
  series, xMin: propXMin = -5, xMax: propXMax = 5, yMin, yMax, title,
  persistedParams, onParamChange, onParamClear, onParamsReset,
}: PlotBlockProps) {
  const t = useT()
  // Pan/zoom view state: x range plus a LOCKED y range. The y range is fit
  // from the declared series/bounds (not live slider params), so dragging a
  // parameter slider changes the curve's SHAPE (amplitude/slope) instead of
  // rescaling the axis every time — the user sees the function move, not the
  // numbers. Before the user manually pans or zooms, streaming updates to
  // series or bounds keep the viewport synchronized with the latest data.
  const [view, setView] = useState(() => computeDefaultView(series, propXMin, propXMax, yMin, yMax))
  const initialViewRef = useRef(view)
  const userMovedViewRef = useRef(false)
  // Parameter changes alter the amplitude. Refitting Y on each slider step
  // would make a scaled function look identical at every value.
  const geometry = JSON.stringify([propXMin, propXMax, yMin, yMax,
    series.map(line => [line.expr, line.params?.map(param => param.name)])])
  const previousGeometry = useRef(geometry)
  const dragRef = useRef<{ startX: number; startY: number; xMin: number; xMax: number } | null>(null)

  useEffect(() => {
    if (geometry === previousGeometry.current) return
    previousGeometry.current = geometry
    const nextDefault = computeDefaultView(series, propXMin, propXMax, yMin, yMax)
    initialViewRef.current = nextDefault
    if (!userMovedViewRef.current) {
      setView(prev => (
        prev.xMin === nextDefault.xMin
        && prev.xMax === nextDefault.xMax
        && prev.yMin === nextDefault.yMin
        && prev.yMax === nextDefault.yMax
          ? prev
          : nextDefault
      ))
    }
  }, [geometry, series, propXMin, propXMax, yMin, yMax])

  // Parameter values keyed by series index + param name; slider drag updates.
  // Deliberately starts EMPTY: the initializer must never read series props
  // (a parent re-mount can rebuild them mid-interaction), so every value
  // falls back to persistedParams (if wired) or the param's declared default
  // at render time. This makes remounts during slider drags crash-proof.
  const [localParams, setParams] = useState<Record<string, number>>(() => ({}))
  const params: Readonly<Record<string, number>> = persistedParams !== undefined
    ? { ...persistedParams, ...localParams }
    : localParams
  const [hoverX, setHoverX] = useState<number | null>(null)

  // Sync external parameter updates (e.g. from `$computed` bindings): when a
  // prop param's value changes, drop any stale local and persisted slider
  // override for that key so the curve and slider immediately reflect the new
  // computed value.
  const prevPropParamsRef = useRef<Record<string, number>>({})
  const propParamSignature = series
    .flatMap((s, si) => (s.params ?? []).map(p => (p !== null && p !== undefined ? `${si}:${p.name}=${p.value}` : '')))
    .join('|')
  useEffect(() => {
    const prev = prevPropParamsRef.current
    const next: Record<string, number> = {}
    const changedKeys: Array<{ key: string; si: number; name: string }> = []
    for (const [si, s] of series.entries()) {
      for (const p of s.params ?? []) {
        if (p === null || p === undefined) continue
        const key = `${si}:${p.name}`
        next[key] = p.value
        if (Object.hasOwn(prev, key) && prev[key] !== p.value) {
          changedKeys.push({ key, si, name: p.name })
        }
      }
    }
    prevPropParamsRef.current = next
    if (changedKeys.length > 0) {
      setParams(current => {
        let mutated = false
        const updated = { ...current }
        for (const { key } of changedKeys) {
          if (Object.hasOwn(updated, key)) {
            delete updated[key]
            mutated = true
          }
        }
        return mutated ? updated : current
      })
      if (onParamClear !== undefined) {
        for (const { si, name } of changedKeys) {
          onParamClear(si, name)
        }
      }
    }
  }, [propParamSignature, series, onParamClear])

  // Animation: pick the first parameter that declares animateTo. A play/pause
  // button drives it from its current value to animateTo over durationMs
  // using requestAnimationFrame; the curve moves in place (y axis is locked).
  const animParam = (() => {
    for (const [si, s] of series.entries()) {
      for (const p of s.params ?? []) {
        if (p !== null && p !== undefined && p.animateTo !== undefined) {
          return { si, param: p }
        }
      }
    }
    return null
  })()
  const [playing, setPlaying] = useState(false)
  const [animProgress, setAnimProgress] = useState(0)
  const animRef = useRef<number | null>(null)

  useEffect(() => {
    if (!playing || animParam === null) return
    const key = `${animParam.si}:${animParam.param.name}`
    let cycleFrom = params[key] ?? animParam.param.value
    const to = animParam.param.animateTo!
    const duration = Math.max(0, animParam.param.durationMs ?? 4000)
    let cycleStart = performance.now()
    const tick = (now: number): void => {
      const t = duration === 0 ? 1 : Math.min(1, Math.max(0, (now - cycleStart) / duration))
      const eased = 1 - Math.pow(1 - t, 3) // easeOutCubic
      const value = cycleFrom + (to - cycleFrom) * eased
      setParams(prev => ({ ...prev, [key]: value }))
      setAnimProgress(t)
      if (t < 1) {
        animRef.current = requestAnimationFrame(tick)
      } else if (animParam.param.loop === true) {
        cycleFrom = animParam.param.value
        cycleStart = now
        setParams(prev => ({ ...prev, [key]: cycleFrom }))
        setAnimProgress(0)
        animRef.current = requestAnimationFrame(tick)
      } else {
        animRef.current = null
        setPlaying(false)
      }
    }
    animRef.current = requestAnimationFrame(tick)
    return () => {
      if (animRef.current !== null) cancelAnimationFrame(animRef.current)
      animRef.current = null
    }
  }, [
    playing,
    animParam?.si,
    animParam?.param.name,
    animParam?.param.value,
    animParam?.param.animateTo,
    animParam?.param.durationMs,
    animParam?.param.loop,
  ])

  const [plotBoxRef, measuredWidth] = useMeasuredWidth(DEFAULT_WIDTH)
  const width = Math.max(measuredWidth, 220)
  const xMin = view.xMin
  const xMax = view.xMax
  const lo = view.yMin
  const hi = view.yMax
  const yTicks = useMemo(() => niceTicks(lo, hi), [lo, hi])
  const maxYTickChars = yTicks.reduce((max, tick) => Math.max(max, formatTick(tick).length), 0)
  const padL = Math.max(PAD_L_MIN, Math.ceil(maxYTickChars * 7.5) + 12)
  const plotW = Math.max(1, width - padL - PAD_R)
  const plotH = HEIGHT - PAD_T - PAD_B
  const fromX = useCallback((px: number): number => xMin + ((px - padL) / plotW) * (xMax - xMin), [xMin, xMax, padL, plotW])
  const toX = useCallback((x: number): number => padL + ((x - xMin) / (xMax - xMin)) * plotW, [xMin, xMax, padL, plotW])
  const toY = useCallback((y: number): number => PAD_T + (1 - (y - lo) / (hi - lo)) * plotH, [lo, hi, plotH])

  // Cache compiled SafeMathPrograms keyed by each series expression and its
  // declared parameter names so hover/slider/animation frames never re-parse.
  const compileSignature = series
    .map(s => {
      const names = (s.params ?? [])
        .filter((param): param is PlotSeriesParam => param !== null && param !== undefined && param.name !== '')
        .map(param => param.name)
      return `${s.expr}\0${names.join('\u0001')}`
    })
    .join('\u0002')

  const compiledPrograms = useMemo<Array<SafeMathProgram | null>>(() => {
    return series.map(s => {
      const declaredVars: Record<string, number> = {}
      for (const param of s.params ?? []) {
        if (param === null || param === undefined || param.name === '') continue
        declaredVars[param.name] = 0
      }
      return compileMathExprProgram(s.expr, { vars: declaredVars })
    })
    // Intentionally keyed on compileSignature so prop param value changes
    // (e.g. $computed updates) reuse the already-compiled programs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [compileSignature])

  // Sample with current parameter values, then convert to screen coordinates
  // in one pass against the LOCKED y range — decoupled from hoverX and
  // animProgress so pointer hover never re-samples or rebuilds SVG points.
  const sampled = useMemo(() => {
    return series.map((s, si) => {
      const p: Record<string, number> = {}
      for (const param of s.params ?? []) {
        if (param === null || param === undefined) continue
        p[param.name] = params[`${si}:${param.name}`] ?? param.value
      }
      const program = compiledPrograms[si] ?? null
      const pts = sampleProgram(program, xMin, xMax, SAMPLES, p)
      return {
        series: s,
        program,
        paramValues: p,
        points: pts.map(([x, y]) => `${toX(x).toFixed(2)},${toY(y).toFixed(2)}`).join(' '),
      }
    })
  }, [compiledPrograms, series, xMin, xMax, lo, hi, params, toX, toY])

  const xTickCount = Math.max(3, Math.min(5, Math.floor(plotW / 64)))
  const xTicks = useMemo(() => niceTicks(xMin, xMax, xTickCount), [xMin, xMax, xTickCount])
  const hasData = sampled.some(p => p.points.length > 1)
  const hasValidRange = Number.isFinite(xMin) && Number.isFinite(xMax) && xMax > xMin && Number.isFinite(hi) && Number.isFinite(lo) && hi > lo

  const hoverReadout = useMemo(() => {
    if (hoverX === null || !hasData || !hasValidRange || !Number.isFinite(hoverX)) return null
    const cx = toX(hoverX)
    if (cx < padL - 0.5 || cx > width - PAD_R + 0.5) return null
    const values = sampled.map(({ series: s, program, paramValues }, i) => {
      let paramsFinite = true
      for (const key in paramValues) {
        if (Object.hasOwn(paramValues, key) && !Number.isFinite(paramValues[key]!)) {
          paramsFinite = false
          break
        }
      }
      const y = program === null || !paramsFinite ? NaN : program.evaluateWithVars(paramValues, hoverX)
      const color = seriesColor(i, sampled.length, s.color) ?? 'var(--dsw-alias-state-business-primary, #4f8ef7)'
      const finite = Number.isFinite(y)
      const cy = finite ? toY(y) : NaN
      const inPlot = finite && cy >= PAD_T && cy <= HEIGHT - PAD_B
      return { label: s.label ?? s.expr, color, y, cy, finite, inPlot }
    })
    return { x: hoverX, cx, values }
  }, [hoverX, hasData, hasValidRange, sampled, toX, toY, padL, width])

  // v2.9 draw shapes: line (polyline), area (fill to the locked baseline),
  // scatter (dots only). Colors stay on the shared categorical palette.
  const renderSeries = (s: PlotSeries, i: number, points: string): ReactNode => {
    const color = seriesColor(i, sampled.length, s.color) ?? 'var(--dsw-alias-state-business-primary, #4f8ef7)'
    const kind = s.kind ?? 'line'
    if (kind === 'scatter') {
      const coords = points === '' ? [] : points.split(' ').map(pt => {
        const [x, y] = pt.split(',')
        return [Number(x), Number(y)] as const
      })
      return (
        <g key={i}>
          {coords.map(([cx, cy], k) => <circle key={k} cx={cx} cy={cy} r={2.6} className={css.scatterDot} style={{ fill: color }} />)}
        </g>
      )
    }
    if (kind === 'area') {
      if (points === '') return <Polyline key={i} points="" className={css.line} color={color} />
      const firstX = points.slice(0, points.indexOf(' ')).split(',')[0]!
      const lastX = points.slice(points.lastIndexOf(' ') + 1).split(',')[0]!
      const baseY = toY(lo)
      const poly = `${firstX},${baseY.toFixed(2)} ${points} ${lastX},${baseY.toFixed(2)}`
      return <polygon key={i} points={poly} className={css.area} style={{ fill: color }} />
    }
    return <Polyline key={i} points={points} className={css.line} color={color} />
  }

  // Drag-to-pan and wheel-to-zoom on the SVG surface. Pan/zoom move the x
  // window only; the y range stays locked so parameter changes stay visible.
  const onPointerDown = (e: React.PointerEvent): void => {
    dragRef.current = { startX: e.clientX, startY: e.clientY, xMin, xMax }
    setHoverX(null)
    ;(e.target as Element).setPointerCapture?.(e.pointerId)
  }
  const onPointerMove = (e: React.PointerEvent): void => {
    const d = dragRef.current
    const rect = e.currentTarget.getBoundingClientRect()
    if (!Number.isFinite(rect.width) || rect.width <= 0) return
    if (d === null) {
      const svgX = ((e.clientX - rect.left) / rect.width) * width
      if (svgX >= padL && svgX <= width - PAD_R) {
        setHoverX(fromX(svgX))
      } else {
        setHoverX(null)
      }
      return
    }
    // A few pixels of slack: a plain click or a text-selection drag must not
    // shift the domain.
    if (Math.abs(e.clientX - d.startX) < 4) return
    setHoverX(null)
    // Pointer coordinates are CSS pixels, while plotW is in SVG viewBox
    // units. Use the SVG surface (not the event's curve/tick target) so
    // responsive plots track the pointer at both wide and narrow widths.
    const span = d.xMax - d.xMin
    const dx = (((d.startX - e.clientX) * width / rect.width) / plotW) * span
    userMovedViewRef.current = true
    setView(prev => ({ xMin: d.xMin + dx, xMax: d.xMax + dx, yMin: prev.yMin, yMax: prev.yMax }))
  }
  const onPointerUp = (): void => { dragRef.current = null }
  const onPointerLeave = (): void => {
    dragRef.current = null
    setHoverX(null)
  }

  // Wheel-to-zoom must not scroll the enclosing dialog (#63): React attaches
  // onWheel as a passive listener, where preventDefault() is ignored and the
  // event bubbles up to the scroll container. Register natively with
  // { passive: false } instead — the same pattern as the 3D scene viewer.
  // Wheel zoom requires a modifier (Cmd/Ctrl). Without one the wheel is left
  // alone so the CONVERSATION scrolls: an unmodified wheel over the chart used
  // to be swallowed by the plot, so scrolling the page silently rescaled the
  // chart instead (a reader could end up looking at a domain nobody asked for,
  // with no way back). The #63 requirement still holds for the modified case —
  // a native non-passive listener keeps the event from reaching the host.
  const svgRef = useRef<SVGSVGElement | null>(null)
  useEffect(() => {
    const el = svgRef.current
    if (el === null) return
    const onWheel = (e: WheelEvent): void => {
      if (!e.metaKey && !e.ctrlKey) return
      e.preventDefault()
      const span = xMax - xMin
      const factor = e.deltaY > 0 ? 1.15 : 1 / 1.15
      const next = span * factor
      const rect = el.getBoundingClientRect()
      const cx = fromX(((e.clientX - rect.left) / rect.width) * width)
      const left = cx - ((cx - xMin) / span) * next
      userMovedViewRef.current = true
      setView(prev => ({ xMin: left, xMax: left + next, yMin: prev.yMin, yMax: prev.yMax }))
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [xMin, xMax, fromX, width])

  const hasParams = series.some(s => (s.params?.length ?? 0) > 0)

  // Zoom/pan move the x window; without a way back a reader who zoomed by
  // accident was stuck with a domain nobody asked for. The footer therefore
  // shows the CURRENT domain whenever it differs from the initial one and
  // offers a one-click return.
  const viewMoved = Math.abs(xMin - initialViewRef.current.xMin) > 1e-6 || Math.abs(xMax - initialViewRef.current.xMax) > 1e-6
  const resetView = (): void => {
    userMovedViewRef.current = false
    setView(initialViewRef.current)
  }
  const panBy = useCallback((direction: -1 | 1): void => {
    userMovedViewRef.current = true
    setView(prev => {
      const span = prev.xMax - prev.xMin
      const delta = direction * span * 0.15
      return { ...prev, xMin: prev.xMin + delta, xMax: prev.xMax + delta }
    })
  }, [])
  const zoomBy = useCallback((factor: number): void => {
    userMovedViewRef.current = true
    setView(prev => {
      const span = prev.xMax - prev.xMin
      const center = (prev.xMin + prev.xMax) / 2
      const nextHalf = (span * factor) / 2
      return { ...prev, xMin: center - nextHalf, xMax: center + nextHalf }
    })
  }, [])
  const onSurfaceKeyDown = useViewportKeyboard({
    onPanX: panBy,
    onZoomIn: () => zoomBy(1 / 1.15),
    onZoomOut: () => zoomBy(1.15),
    onReset: resetView,
  })
  const hintId = useId()
  const clipId = `${hintId}-series`
  const domainText = `x ∈ [${formatTick(xMin)}, ${formatTick(xMax)}]`

  return (
    <div ref={plotBoxRef} className={css.block} data-genui-plot>
      {title !== undefined && <div className={css.title}>{renderInline(title)}</div>}
      {hasData && hasValidRange ? (
        <svg
          width="100%"
          viewBox={`0 0 ${width} ${HEIGHT}`}
          role="img"
          tabIndex={0}
          aria-label={title ?? 'function plot'}
          aria-describedby={hintId}
          className={css.surface}
          ref={svgRef}
          onKeyDown={onSurfaceKeyDown}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerLeave}
          onPointerLeave={onPointerLeave}
        >
          {/* y grid */}
          {yTicks.map(t => (
            <g key={`y${t}`}>
              <line x1={padL} x2={width - PAD_R} y1={toY(t)} y2={toY(t)} className={css.gridLine} />
              <text x={padL - 6} y={toY(t) + 4} className={css.tick} textAnchor="end">{formatTick(t)}</text>
            </g>
          ))}
          {/* x grid */}
          {xTicks.map(t => (
            <g key={`x${t}`}>
              <line x1={toX(t)} x2={toX(t)} y1={PAD_T} y2={HEIGHT - PAD_B} className={css.gridLine} />
              <text x={toX(t)} y={HEIGHT - PAD_B + 14} className={css.tick} textAnchor="middle">{formatTick(t)}</text>
            </g>
          ))}
          {/* axes */}
          <line x1={padL} x2={width - PAD_R} y1={HEIGHT - PAD_B} y2={HEIGHT - PAD_B} className={css.axis} />
          <line x1={padL} x2={padL} y1={PAD_T} y2={HEIGHT - PAD_B} className={css.axis} />
          {/* Explicit y limits can put sampled points beyond the axes. */}
          <defs>
            <clipPath id={clipId}><rect x={padL} y={PAD_T} width={plotW} height={plotH} /></clipPath>
          </defs>
          <g clipPath={`url(#${clipId})`}>
            {sampled.map(({ series: s, points }, i) => renderSeries(s, i, points))}
          </g>
          {/* hover crosshair & highlight dots */}
          {hoverReadout !== null && (
            <g data-genui-plot-crosshair>
              <line
                x1={hoverReadout.cx}
                x2={hoverReadout.cx}
                y1={PAD_T}
                y2={HEIGHT - PAD_B}
                className={css.crosshair}
              />
              {hoverReadout.values.map((item, i) => (
                item.inPlot ? (
                  <circle
                    key={i}
                    cx={hoverReadout.cx}
                    cy={item.cy}
                    r={3.5}
                    className={css.hoverDot}
                    style={{ fill: item.color }}
                  />
                ) : null
              ))}
            </g>
          )}
        </svg>
      ) : (
        <div className={css.empty}>
          {series.map((s, i) => <div key={i} className={css.emptyRow}>{t('plot.cannotDraw', { expr: s.expr })}</div>)}
        </div>
      )}
      {hasData && hasValidRange && (
        <div className={css.footer} data-genui-plot-readout={hoverReadout ? '' : undefined}>
          {(series.length > 1 || hasParams) && (
            <div className={css.legend}>
              {series.map((s, i) => {
                const item = hoverReadout?.values[i]
                return (
                  <span key={i} className={css.legendItem}>
                    <span className={css.legendSwatch} style={{ background: seriesColor(i, series.length, s.color) ?? 'var(--dsl-g-accent)' }} />
                    <span>{s.label ?? s.expr}</span>
                    {series.length > 1 && (
                      <span className={css.value}>{item && `: ${item.finite ? formatTick(item.y) : '—'}`}</span>
                    )}
                  </span>
                )
              })}
            </div>
          )}
          <div className={css.plotTools}>
            <div className={css.plotInfo}>
              <span id={hintId} className={css.plotHint} style={{ visibility: hoverReadout ? 'hidden' : 'visible' }}>
                {viewMoved ? domainText : <>
                  <span className={css.mouseHint}>{t('plot.hint')}</span>
                  <span className={css.touchHint}>{t('plot.touchHint')}</span>
                </>}
              </span>
              {hoverReadout && (
                <span className={css.readout}>
                  x = {formatTick(hoverReadout.x)}
                  {series.length === 1 && <span>y = {hoverReadout.values[0]?.finite ? formatTick(hoverReadout.values[0].y) : '—'}</span>}
                </span>
              )}
            </div>
            {viewMoved && (
              <button type="button" className={css.plotReset} onClick={resetView}>
                {t('plot.resetView')}
              </button>
            )}
            <ViewportControls
              onPanLeft={() => panBy(-1)}
              onPanRight={() => panBy(1)}
              onZoomOut={() => zoomBy(1.15)}
              onZoomIn={() => zoomBy(1 / 1.15)}
              statusMessage={viewMoved ? domainText : undefined}
            />
          </div>
        </div>
      )}
      {hasParams && (
        <div className={css.sliders}>
          <div className={css.slidersHead}>
            <span className={css.slidersTitle}>{t('plot.params')}</span>
            <button
              type="button"
              className={css.resetBtn}
              onClick={() => {
                setPlaying(false)
                setParams({})
                onParamsReset?.()
                setAnimProgress(0)
              }}
            >
              {t('plot.reset')}
            </button>
          </div>
          {series.map((s, si) => (s.params ?? []).map(p => {
            if (p === null || p === undefined) return null
            const key = `${si}:${p.name}`
            const value = params[key] ?? p.value
            const seriesName = s.label ?? s.expr
            return (
              <label key={key} className={css.sliderRow}>
                <span className={css.sliderName} title={`${seriesName} · ${p.name}`}>
                  <span className={css.sliderSeries}>{seriesName}</span>
                  <span className={css.sliderSep} aria-hidden="true"> · </span>
                  <span className={css.sliderParam}>{p.name}</span>
                </span>
                <input
                  type="range"
                  className={css.slider}
                  min={p.min ?? 0}
                  max={p.max ?? 10}
                  step={p.step ?? 0.1}
                  value={value}
                  onChange={e => {
                    // Read the value synchronously: React 18 may null out
                    // currentTarget after the handler in concurrent renders.
                    const next = Number(e.currentTarget.value)
                    setParams(prev => ({ ...prev, [key]: next }))
                    onParamChange?.(si, p.name, next)
                  }}
                />
                <span className={css.sliderValue}>{Math.round(value * 100) / 100}</span>
              </label>
            )
          }))}
        </div>
      )}
      {animParam !== null && (
        <div className={css.animBar}>
          <button
            type="button"
            className={css.playBtn}
            onClick={() => {
              if (playing) { setPlaying(false) }
              else {
                // Reset to the declared start value before playing.
                setParams(prev => ({ ...prev, [`${animParam.si}:${animParam.param.name}`]: animParam.param.value }))
                setAnimProgress(0)
                setPlaying(true)
              }
            }}
          >
            {playing ? t('plot.pause') : t('plot.play')}
          </button>
          {playing && (
            <div className={css.animTrack}>
              <div className={css.animFill} style={{ width: `${animProgress * 100}%` }} />
            </div>
          )}
        </div>
      )}
    </div>
  )
})
