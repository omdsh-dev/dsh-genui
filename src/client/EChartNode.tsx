/**
 * ECharts node: renders a full ECharts chart from a declarative option
 * object. The echarts engine is lazy-loaded (lib/assets/echarts.js) only when
 * an `echart` node appears — the main client bundle never carries the engine.
 *
 * The `option` field accepts a standard ECharts `EChartsCoreOption`. For
 * simple use cases the `preset` + `data` shorthand builds the option
 * automatically: `preset: 'bar' | 'line' | 'pie' | 'scatter' | 'area'` maps
 * to a themed option template that reads the same `data`/`series` shape as
 * the `chart` node, so a model can upgrade a `chart` to ECharts by changing
 * `type` to `echart` and adding `preset`.
 * @module @changfenhuang/dsh-genui/client/EChartNode
 */
import { renderInline } from './inline.ts'
import { memo, useCallback, useEffect, useRef, useState } from 'react'
import css from './GenuiBlock.module.css'
import { ErrorNotice } from './ErrorNotice.tsx'
import { ChartZoomButton, MermaidZoomDialog } from './blocks/mermaid-zoom.tsx'
import { downloadDataUrl, resolveChartBackground } from './blocks/chart-export.ts'
import { useCardResult } from './card-result.ts'
import { createChart as lazyCreateChart, type EChartsInstance } from './echarts-lazy.ts'
import { echartEngineFor } from './echarts-engine.ts'
import { obj } from './genui-runtime/value-utils.ts'
import { CHART_COLORS } from './blocks/charts.tsx'
import type { AnswersState } from './blocks/state.ts'
import type { GenuiEChart } from './spec.ts'
import { useT } from './i18n/index.ts'
import { StatusAnnouncer } from './a11y/index.ts'

/**
 * Categorical fallback palette. The host defines its `--dsw-static-*` tokens on
 * `body`, not on `:root`, and ECharts renders to CANVAS (so a `var(--x)` string
 * is meaningless to it — every colour must be resolved to a literal first).
 * Reading only `document.documentElement` therefore returned '' for every
 * series colour and collapsed multi-series charts to one accent hue; these
 * fixed hues keep series distinguishable on any host.
 */
export const SERIES_FALLBACK = [
  '#679efe', '#4ed17e', '#f5b83d', '#f2707a', '#8b7ff0', '#3fc7d4', '#b7c8fe', '#9aa3b2',
] as const

/**
 * Read a host theme token, resolved from the ELEMENT first (custom properties
 * inherit, so any node inside `body` sees the host sheet) and falling back to
 * body/root for detached renders.
 */
function readToken(name: string, fallback: string, el?: HTMLElement | null): string {
  const hosts: Array<Element | null> = [el ?? null, typeof document === 'undefined' ? null : document.body, typeof document === 'undefined' ? null : document.documentElement]
  for (const host of hosts) {
    if (host === null) continue
    const value = getComputedStyle(host).getPropertyValue(name).trim()
    if (value !== '') return value
  }
  return fallback
}

/** 通过实际计算后的 font-size 获取字号，供 ECharts 的数字字号字段使用。 */
function readFontSize(name: string, fallback: number, el?: HTMLElement | null): number {
  if (el === undefined || el === null) return fallback
  const probe = document.createElement('span')
  probe.style.fontSize = `var(${name})`
  el.appendChild(probe)
  const parsed = Number.parseFloat(getComputedStyle(probe).fontSize)
  probe.remove()
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback
}

interface CachedFontSizes {
  fontData: number
  fontMeta: number
  fontDisplay: number
}

const fontSizeCache = new WeakMap<HTMLElement, CachedFontSizes>()

function readCachedFontSizes(el?: HTMLElement | null): CachedFontSizes {
  if (el === undefined || el === null) {
    return { fontData: 12, fontMeta: 12.5, fontDisplay: 28 }
  }
  const cached = fontSizeCache.get(el)
  if (cached !== undefined) return cached
  const measured: CachedFontSizes = {
    fontData: readFontSize('--dsl-g-font-data', 12, el),
    fontMeta: readFontSize('--dsl-g-font-meta', 12.5, el),
    fontDisplay: readFontSize('--dsl-g-font-display', 28, el),
  }
  fontSizeCache.set(el, measured)
  return measured
}

/** Detect dark theme from host attribute, computed color-scheme, or OS preference. */
function isDarkTheme(): boolean {
  if (typeof document !== 'undefined' && document.body !== null) {
    if (document.body.hasAttribute('data-ds-dark-theme')) return true
    const scheme = getComputedStyle(document.body).colorScheme
    if (scheme === 'dark') return true
    if (scheme === 'light') return false
  }
  return typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-color-scheme: dark)').matches
}

/** SSR-safe reduced-motion preference check. */
function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

/** Resolve the host accent and label colors for ECharts theming. */
function themeColors(el?: HTMLElement | null): {
  accent: string
  labelPrimary: string
  labelSecondary: string
  labelTertiary: string
  border: string
  track: string
  bgLayer1: string
  fontData: number
  fontMeta: number
  fontDisplay: number
} {
  const fonts = readCachedFontSizes(el)
  const dark = isDarkTheme()
  return {
    accent: readToken('--dsw-alias-state-business-primary', dark ? '#7aaaff' : '#4f8ef7', el),
    labelPrimary: readToken('--dsw-alias-label-primary', dark ? '#e6e6e6' : '#1f2329', el),
    labelSecondary: readToken('--dsw-alias-label-secondary', dark ? '#a0a0a0' : '#505766', el),
    labelTertiary: readToken('--dsw-alias-label-tertiary', dark ? '#6b6b6b' : '#737b8a', el),
    border: readToken('--dsw-alias-border-l1', dark ? 'rgba(255,255,255,0.14)' : 'rgba(15,17,21,0.12)', el),
    track: readToken('--dsw-alias-border-l2', dark ? 'rgba(255,255,255,0.22)' : 'rgba(15,17,21,0.16)', el),
    bgLayer1: readToken('--dsw-alias-bg-layer-1', dark ? '#1a1a1e' : '#ffffff', el),
    // The --dsl-g-* scale is declared on the .block/.panel roots; the chart
    // container inherits it. Detached renders fall back to these literals.
    fontData: fonts.fontData,
    fontMeta: fonts.fontMeta,
    fontDisplay: fonts.fontDisplay,
  }
}

/** Keep preset categories matching `filterValue` (case-insensitive substring). */
function applyEChartFilter(node: GenuiEChart, filterValue: string | undefined): GenuiEChart {
  if (node.option !== undefined) return node
  const needle = filterValue?.trim().toLowerCase()
  if (needle === undefined || needle === '') return node
  const keep = (datum: { label: string }): boolean => datum.label.toLowerCase().includes(needle)
  const data = node.data?.filter(keep)
  const series = node.series?.map(entry => ({ ...entry, data: entry.data.filter(keep) }))
  return {
    ...node,
    ...(data !== undefined ? { data } : {}),
    ...(series !== undefined ? { series } : {}),
  }
}

function selectedDatum(
  d: { label: string; value: unknown },
  selected: string | undefined,
  borderColor: string,
  extra?: Record<string, unknown>,
): unknown {
  if (selected === undefined || selected === '') return d.value
  const isSelected = d.label === selected
  return {
    value: d.value,
    itemStyle: isSelected
      ? { opacity: 1, borderColor, borderWidth: 1.5 }
      : { opacity: 0.35 },
    ...(isSelected && extra !== undefined ? extra : {}),
  }
}

/** 根据预设和数据生成完整的 ECharts option，并从图表容器读取宿主主题颜色。 */
export function presetOption(node: GenuiEChart, el?: HTMLElement | null, selected?: string): Record<string, unknown> {
  const t = themeColors(el)
  // Each palette slot carries its own fallback hue: if the host lacks the
  // static tokens, series must still be distinguishable (the old code fell
  // back to the accent for every slot, so every chart came out one colour).
  const colors = node.palette !== undefined && node.palette.length > 0
    ? [...node.palette]
    : CHART_COLORS.map((c, i) =>
      readToken(c.replace('var(', '').replace(')', ''), SERIES_FALLBACK[i % SERIES_FALLBACK.length]!, el))
  // 坐标轴预设保留空位置；独立图形省略缺失值，同时保留真实零值。
  const independentMarks = ['wordCloud', 'pie', 'gauge', 'funnel', 'treemap'].includes(node.preset ?? '')
  const data = (node.data ?? []).filter(d => !independentMarks || typeof d.value === 'number' && Number.isFinite(d.value))
  const series = node.series

  // Shared tooltip base: renderMode 'richText' prevents ECharts from writing
  // tooltip content via innerHTML — labels/formatters are model output and
  // must never reach the HTML parser.
  const tt = (extra: Record<string, unknown> = {}): Record<string, unknown> => ({
    renderMode: 'richText',
    backgroundColor: t.bgLayer1,
    borderColor: t.border,
    textStyle: { color: t.labelPrimary, fontSize: t.fontData * 14 / 12 },
    ...extra,
  })

  const reducedMotion = prefersReducedMotion()
  const scrollLegend = (bottom = 0): Record<string, unknown> => ({
    type: 'scroll',
    bottom,
    textStyle: { color: t.labelTertiary, fontSize: t.fontData },
    pageTextStyle: { color: t.labelTertiary, fontSize: t.fontData },
    pageIconColor: t.labelSecondary,
    pageIconInactiveColor: t.border,
  })
  const base = {
    color: colors,
    textStyle: { color: t.labelSecondary, fontFamily: 'inherit', fontSize: t.fontData },
    backgroundColor: 'transparent',
    grid: { left: 12, right: 16, top: 24, bottom: series !== undefined ? 36 : 16, containLabel: true },
    tooltip: tt({ trigger: 'item' }),
    ...(reducedMotion ? { animation: false } : {}),
  }

  switch (node.preset) {
    case 'wordCloud': {
      return {
        ...base,
        series: [{
          type: 'wordCloud',
          sizeRange: [t.fontData * 16 / 12, t.fontData * 64 / 12],
          rotationRange: [0, 0],
          gridSize: 8,
          textStyle: { fontFamily: 'sans-serif' },
          data: data.map((d, i) => ({ name: d.label, value: d.value, textStyle: { color: colors[i % colors.length] } })),
        }],
      }
    }
    case 'pie': {
      return {
        ...base,
        tooltip: tt({ trigger: 'item', formatter: '{b}: {c} ({d}%)' }),
        legend: scrollLegend(0),
        series: [{
          type: 'pie',
          radius: ['40%', '70%'],
          avoidLabelOverlap: true,
          itemStyle: { borderRadius: 6, borderColor: t.bgLayer1, borderWidth: 2 },
          label: { color: t.labelSecondary, fontSize: t.fontData },
          data: data.map(d => {
            if (selected === undefined || selected === '') return { name: d.label, value: d.value }
            const isSelected = d.label === selected
            return {
              name: d.label,
              value: d.value,
              itemStyle: isSelected
                ? { opacity: 1, borderColor: t.labelPrimary, borderWidth: 2 }
                : { opacity: 0.35 },
            }
          }),
        }],
      }
    }
    case 'scatter': {
      // xAxis is 'category' so string labels (e.g. 「一月」) render correctly;
      // the previous `type: 'value'` xAxis could not plot non-numeric labels.
      return {
        ...base,
        tooltip: tt({ trigger: 'item' }),
        xAxis: { type: 'category', data: data.map(d => d.label), axisLine: { lineStyle: { color: t.border } }, axisLabel: { color: t.labelTertiary, fontSize: t.fontData }, splitLine: { lineStyle: { color: t.border } } },
        yAxis: { type: 'value', axisLine: { lineStyle: { color: t.border } }, axisLabel: { color: t.labelTertiary, fontSize: t.fontData }, splitLine: { lineStyle: { color: t.border } } },
        series: [{
          type: 'scatter',
          symbolSize: 10,
          data: data.map(d => d.value),
        }],
      }
    }
    case 'area': {
      return {
        ...base,
        tooltip: tt({ trigger: 'axis' }),
        xAxis: { type: 'category', data: data.map(d => d.label), axisLine: { lineStyle: { color: t.border } }, axisLabel: { color: t.labelTertiary, fontSize: t.fontData } },
        yAxis: { type: 'value', axisLine: { lineStyle: { color: t.border } }, axisLabel: { color: t.labelTertiary, fontSize: t.fontData }, splitLine: { lineStyle: { color: t.border } } },
        series: (series ?? [{ label: '', data }]).map((s, i) => ({
          name: s.label,
          type: 'line',
          smooth: true,
          areaStyle: { opacity: 0.15 },
          data: s.data.map(d => d.value),
          ...optItemStyleColor(s.color, i, series),
        })),
        legend: series !== undefined ? scrollLegend(0) : undefined,
      }
    }
    case 'line': {
      return {
        ...base,
        tooltip: tt({ trigger: 'axis' }),
        xAxis: { type: 'category', data: data.map(d => d.label), axisLine: { lineStyle: { color: t.border } }, axisLabel: { color: t.labelTertiary, fontSize: t.fontData } },
        yAxis: { type: 'value', axisLine: { lineStyle: { color: t.border } }, axisLabel: { color: t.labelTertiary, fontSize: t.fontData }, splitLine: { lineStyle: { color: t.border } } },
        series: (series ?? [{ label: '', data }]).map((s, i) => ({
          name: s.label,
          type: 'line',
          smooth: true,
          showSymbol: true,
          symbolSize: 6,
          data: s.data.map(d => d.value),
          ...optItemStyleColor(s.color, i, series),
        })),
        legend: series !== undefined ? scrollLegend(0) : undefined,
      }
    }
    case 'radar': {
      // Indicators come from the first series' labels; each series is one
      // polygon. `data` alone is treated as a single unnamed series.
      const entries = series ?? [{ label: '', data }]
      const indicators = (entries[0]?.data ?? []).map(d => ({ name: d.label, max: undefined as number | undefined }))
      const completeEntries = entries.flatMap((entry, index) => {
        const values = entry.data.map(d => typeof d.value === 'number' && Number.isFinite(d.value) ? d.value : null)
        // 雷达图需要完整坐标；缺失数据不能在原点显示为真实零值。
        return values.some(value => value === null) ? [] : [{ entry, index, values: values as number[] }]
      })
      const max = Math.max(...completeEntries.flatMap(({ values }) => values), 1)
      return {
        ...base,
        tooltip: tt({ trigger: 'item' }),
        legend: scrollLegend(0),
        radar: {
          indicator: indicators.map(i => ({ name: i.name, max: Math.ceil(max * 1.1) })),
          splitLine: { lineStyle: { color: t.border } },
          splitArea: { show: false },
          axisLine: { lineStyle: { color: t.border } },
          axisName: { color: t.labelTertiary, fontSize: t.fontData },
        },
        series: [{
          type: 'radar',
          symbolSize: 5,
          areaStyle: { opacity: 0.12 },
          data: completeEntries.map(({ entry, index, values }) => ({
            name: entry.label,
            value: values,
            ...optItemStyleColor(entry.color, index, series),
          })),
        }],
      }
    }
    case 'gauge': {
      // One gauge per datum (usually a single KPI).
      return {
        ...base,
        tooltip: tt({ trigger: 'item' }),
        series: data.slice(0, 4).map((d, i) => ({
          type: 'gauge',
          startAngle: 210,
          endAngle: -30,
          min: 0,
          max: Math.max(Number(d.value) || 0, 100),
          center: data.length > 1 ? [`${(i + 0.5) * (100 / Math.min(data.length, 4))}%`, '58%'] : ['50%', '58%'],
          radius: data.length > 1 ? '62%' : '82%',
          progress: { show: true, width: 12 },
          axisLine: { lineStyle: { width: 12, color: [[1, t.track]] } },
          axisTick: { show: false },
          splitLine: { show: false },
          axisLabel: { show: false },
          pointer: { show: false },
          title: { offsetCenter: [0, '32%'], color: t.labelTertiary, fontSize: t.fontData },
          detail: { valueAnimation: !reducedMotion, fontSize: t.fontDisplay, offsetCenter: [0, '2%'], formatter: '{value}', color: t.labelPrimary },
          data: [{ value: Number(d.value) || 0, name: d.label }],
        })),
      }
    }
    case 'funnel': {
      return {
        ...base,
        tooltip: tt({ trigger: 'item', formatter: '{b}: {c}' }),
        legend: scrollLegend(0),
        series: [{
          type: 'funnel',
          left: '8%',
          width: '84%',
          top: 16,
          bottom: 40,
          gap: 2,
          label: { position: 'inside', color: '#fff', fontSize: t.fontData, formatter: '{b} {c}' },
          itemStyle: { borderWidth: 0 },
          data: data.map(d => ({ name: d.label, value: Number(d.value) || 0 })),
        }],
      }
    }
    case 'treemap': {
      return {
        ...base,
        tooltip: tt({ trigger: 'item', formatter: '{b}: {c}' }),
        series: [{
          type: 'treemap',
          roam: false,
          nodeClick: false,
          breadcrumb: { show: false },
          upperLabel: { show: false },
          label: { color: t.labelPrimary, fontSize: t.fontData },
          itemStyle: { borderColor: t.bgLayer1, borderWidth: 2, gapWidth: 2 },
          data: data.map(d => ({ name: d.label, value: Number(d.value) || 0 })),
        }],
      }
    }
    case 'sankey': {
      const links = node.links ?? []
      const names = data.length > 0
        ? data.map(d => d.label)
        : [...new Set(links.flatMap(l => [l.from, l.to]))]
      return {
        ...base,
        tooltip: tt({ trigger: 'item' }),
        series: [{
          type: 'sankey',
          left: 8,
          right: 8,
          top: 12,
          bottom: 12,
          nodeGap: 12,
          lineStyle: { color: 'gradient', curveness: 0.5, opacity: 0.32 },
          label: { color: t.labelSecondary, fontSize: t.fontData },
          emphasis: { focus: 'adjacency' },
          data: names.map(name => ({ name })),
          links: links.map(l => ({ source: l.from, target: l.to, value: l.value ?? 1 })),
        }],
      }
    }
    case 'graph': {
      const links = node.links ?? []
      const names = data.length > 0
        ? data.map(d => d.label)
        : [...new Set(links.flatMap(l => [l.from, l.to]))]
      // Node size follows its degree, so hubs read as hubs without extra data.
      const degree = new Map<string, number>()
      for (const l of links) {
        degree.set(l.from, (degree.get(l.from) ?? 0) + 1)
        degree.set(l.to, (degree.get(l.to) ?? 0) + 1)
      }
      return {
        ...base,
        tooltip: tt({ trigger: 'item' }),
        series: [{
          type: 'graph',
          layout: 'force',
          roam: true,
          label: { show: true, color: t.labelSecondary, fontSize: t.fontMeta },
          force: { repulsion: 200, edgeLength: 80 },
          lineStyle: { color: t.border, curveness: 0.1 },
          emphasis: { focus: 'adjacency' },
          data: names.map(name => ({ name, symbolSize: 16 + (degree.get(name) ?? 0) * 5 })),
          links: links.map(l => ({ source: l.from, target: l.to })),
        }],
      }
    }
    case 'heatmap': {
      // Rows come from `series` (one row per entry), columns from the first
      // row's labels — the same shape the other presets use.
      const rows = series ?? [{ label: '', data }]
      const cols = (rows[0]?.data ?? []).map(d => d.label)
      const values = rows.flatMap((row, y) => row.data.flatMap((d, x) =>
        typeof d.value === 'number' && Number.isFinite(d.value) ? [[x, y, d.value]] : []))
      const max = Math.max(...values.map(v => v[2] as number), 1)
      return {
        ...base,
        tooltip: tt({ trigger: 'item', position: 'top' }),
        grid: { left: 12, right: 16, top: 16, bottom: 48, containLabel: true },
        xAxis: { type: 'category', data: cols, splitArea: { show: false }, axisLabel: { color: t.labelTertiary, fontSize: t.fontData }, axisLine: { lineStyle: { color: t.border } } },
        yAxis: { type: 'category', data: rows.map(r => r.label), splitArea: { show: false }, axisLabel: { color: t.labelTertiary, fontSize: t.fontData }, axisLine: { lineStyle: { color: t.border } } },
        visualMap: { min: 0, max, calculable: true, orient: 'horizontal', left: 'center', bottom: 0, textStyle: { color: t.labelTertiary, fontSize: t.fontData } },
        series: [{ type: 'heatmap', data: values, label: { show: values.length <= 60, color: t.labelPrimary, fontSize: t.fontData }, itemStyle: { borderColor: t.bgLayer1, borderWidth: 2 } }],
      }
    }
    case 'bigline': {
      // Long series: symbols off, area wash, inside + slider zoom.
      return {
        ...base,
        tooltip: tt({ trigger: 'axis' }),
        grid: { left: 12, right: 20, top: 24, bottom: series !== undefined ? 64 : 56, containLabel: true },
        dataZoom: [
          { type: 'inside', start: 0, end: 45 },
          { type: 'slider', height: 16, bottom: 8, borderColor: t.border, textStyle: { color: t.labelTertiary, fontSize: t.fontData } },
        ],
        xAxis: { type: 'category', boundaryGap: false, data: data.map(d => d.label), axisLabel: { color: t.labelTertiary, fontSize: t.fontData }, axisLine: { lineStyle: { color: t.border } } },
        yAxis: { type: 'value', axisLabel: { color: t.labelTertiary, fontSize: t.fontData }, splitLine: { lineStyle: { color: t.border } } },
        series: (series ?? [{ label: '', data }]).map((s2, i) => ({
          name: s2.label,
          type: 'line',
          smooth: true,
          showSymbol: false,
          areaStyle: { opacity: 0.12 },
          data: s2.data.map(d => d.value),
          ...optItemStyleColor(s2.color, i, series),
        })),
        legend: series !== undefined ? scrollLegend(26) : undefined,
      }
    }
    default: {
      // 'bar' or unspecified
      return {
        ...base,
        tooltip: tt({ trigger: 'axis', axisPointer: { type: 'shadow' } }),
        xAxis: { type: 'category', data: data.map(d => d.label), axisLine: { lineStyle: { color: t.border } }, axisLabel: { color: t.labelTertiary, fontSize: t.fontData } },
        yAxis: { type: 'value', axisLine: { lineStyle: { color: t.border } }, axisLabel: { color: t.labelTertiary, fontSize: t.fontData }, splitLine: { lineStyle: { color: t.border } } },
        series: (series ?? [{ label: '', data }]).map(s => ({
          name: s.label,
          type: 'bar',
          barMaxWidth: 40,
          itemStyle: { borderRadius: [4, 4, 2, 2], ...(s.color !== undefined ? { color: s.color } : {}) },
          data: s.data.map(d => selectedDatum(d, selected, t.labelPrimary)),
        })),
        legend: series !== undefined ? scrollLegend(0) : undefined,
      }
    }
  }
}

/** Per-series itemStyle.color override when the preset series declares one
 * (aligns with the `chart` node which respects `series[].color`). */
function optItemStyleColor(color: string | undefined, _i: number, _series: unknown): Record<string, unknown> {
  return color !== undefined ? { itemStyle: { color } } : {}
}

/** ECharts merges component arrays by index. A style update must leave data,
 * zoom ranges and legend selections in the live instance. */
function presetAppearance(option: Record<string, unknown>, colors: boolean): Record<string, unknown> {
  const result: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(option)) {
    if (key === 'data' || key === 'links') continue
    if (key === 'fontSize' || key === 'sizeRange' ||
        (colors && (key === 'color' || key === 'borderColor' || key === 'backgroundColor'))) {
      result[key] = value
    } else if (Array.isArray(value)) {
      const children = value.map(item => item !== null && typeof item === 'object'
        ? presetAppearance(item as Record<string, unknown>, colors) : {})
      // ECharts merges component arrays by index. Keep empty entries so a
      // slider's text style cannot be applied to the preceding inside zoom.
      if (children.some(child => Object.keys(child).length > 0)) result[key] = children
    } else if (value !== null && typeof value === 'object') {
      const child = presetAppearance(value as Record<string, unknown>, colors)
      if (Object.keys(child).length > 0) result[key] = child
    }
  }
  return result
}

/** Only walk known theme defaults. Explicit chart styles win, including on
 * individual axes and legends in an array. A theme switch sends only defaults. */
function withThemeDefaults(option: Record<string, unknown>, defaults: Record<string, unknown>, patchOnly: boolean): Record<string, unknown> {
  const result: Record<string, unknown> = patchOnly ? {} : { ...option }
  for (const [key, fallback] of Object.entries(defaults)) {
    const current = option[key]
    if (current === undefined) {
      result[key] = fallback
      continue
    }
    const nested = obj(fallback)
    if (!nested) continue
    const record = obj(current)
    if (record) result[key] = withThemeDefaults(record, nested, patchOnly)
    else if (Array.isArray(current)) {
      result[key] = current.map(item => {
        const entry = obj(item)
        return entry ? withThemeDefaults(entry, nested, patchOnly) : item
      })
    }
  }
  return result
}

function themeAwareOption(node: GenuiEChart, el: HTMLElement | null, change?: 'font' | 'theme' | 'motion', selected?: string): Record<string, unknown> {
  const reducedMotion = prefersReducedMotion()
  if (change === 'motion') {
    if (node.option !== undefined) {
      return reducedMotion ? { animation: false } : { animation: node.option.animation ?? true }
    }
    if (node.preset === 'gauge') {
      const count = (node.data ?? []).filter(d => typeof d.value === 'number' && Number.isFinite(d.value)).slice(0, 4).length
      return {
        animation: !reducedMotion,
        series: Array.from({ length: count }, () => ({ detail: { valueAnimation: !reducedMotion } })),
      }
    }
    return { animation: !reducedMotion }
  }
  if (node.option === undefined) {
    const preset = presetOption(node, el, selected)
    return change ? presetAppearance(preset, change === 'theme') : preset
  }
  const t = themeColors(el)
  const raw = node.option
  const axis = {
    axisLabel: { color: t.labelSecondary },
    axisLine: { lineStyle: { color: t.border } },
    splitLine: { lineStyle: { color: t.border } },
  }
  const merged = withThemeDefaults(raw, {
    textStyle: { color: t.labelPrimary },
    ...(raw.xAxis !== undefined ? { xAxis: axis } : {}),
    ...(raw.yAxis !== undefined ? { yAxis: axis } : {}),
    ...(raw.legend !== undefined ? { legend: { textStyle: { color: t.labelSecondary } } } : {}),
  }, change !== undefined)
  if (change === undefined && reducedMotion) {
    return { ...merged, animation: false }
  }
  return merged
}

interface ChartStructure {
  mode: 'preset' | 'option'
  preset: string
  topLevelKeys: string[]
  coordKeys: string[]
  axisTypes: string
  seriesKeys: string[]
  hasLegend: boolean
  dataZoomShape: string
  legendSelectedRaw: string
}

const COORD_KEYS = ['xAxis', 'yAxis', 'radar', 'polar', 'geo', 'calendar', 'parallel', 'singleAxis', 'grid'] as const

function axisTypeList(axis: unknown): string[] {
  if (Array.isArray(axis)) return axis.map(item => String(obj(item)?.type ?? ''))
  const record = obj(axis)
  return record ? [String(record.type ?? '')] : []
}

function seriesKeyList(series: unknown): string[] {
  const items = Array.isArray(series) ? series : (obj(series) ? [series] : [])
  return items.map(item => {
    const record = obj(item)
    return `${String(record?.type ?? '')}:${String(record?.name ?? '')}`
  })
}

function dataZoomShapeOf(dataZoom: unknown): string {
  if (dataZoom === undefined) return 'none'
  const items = Array.isArray(dataZoom) ? dataZoom : [dataZoom]
  // Preserve user interaction only when the author-supplied zoom is unchanged.
  return JSON.stringify(items)
}

function legendSelectedOf(legend: unknown): string {
  if (legend === undefined) return 'none'
  if (Array.isArray(legend)) return JSON.stringify(legend.map(item => obj(item)?.selected ?? null))
  return JSON.stringify(obj(legend)?.selected ?? null)
}

function extractStructure(node: GenuiEChart, option: Record<string, unknown>): ChartStructure {
  return {
    mode: node.option !== undefined ? 'option' : 'preset',
    preset: node.preset ?? 'bar',
    topLevelKeys: Object.keys(option).filter(k => option[k] !== undefined).sort(),
    coordKeys: COORD_KEYS.filter(k => option[k] !== undefined),
    axisTypes: JSON.stringify([axisTypeList(option.xAxis), axisTypeList(option.yAxis)]),
    seriesKeys: seriesKeyList(option.series),
    hasLegend: option.legend !== undefined,
    dataZoomShape: dataZoomShapeOf(option.dataZoom),
    legendSelectedRaw: legendSelectedOf(option.legend),
  }
}

function canIncrementalMerge(prev: ChartStructure, next: ChartStructure): boolean {
  if (prev.mode !== next.mode) return false
  if (prev.mode === 'preset' && prev.preset !== next.preset) return false
  if (prev.coordKeys.join(',') !== next.coordKeys.join(',')) return false
  if (prev.axisTypes !== next.axisTypes) return false
  if (prev.dataZoomShape !== next.dataZoomShape) return false
  if (prev.hasLegend && !next.hasLegend) return false
  if (prev.seriesKeys.length > next.seriesKeys.length) return false
  for (let i = 0; i < prev.seriesKeys.length; i++) {
    if (prev.seriesKeys[i] !== next.seriesKeys[i]) return false
  }
  if (prev.mode === 'option') {
    for (const key of prev.topLevelKeys) {
      if (!next.topLevelKeys.includes(key)) return false
    }
  }
  return true
}

function stripPreservedInteractiveState(
  option: Record<string, unknown>,
  prev: ChartStructure,
  next: ChartStructure,
): Record<string, unknown> {
  const patch: Record<string, unknown> = { ...option }
  if (patch.dataZoom !== undefined && prev.dataZoomShape === next.dataZoomShape) {
    delete patch.dataZoom
  }
  if (patch.legend !== undefined && prev.legendSelectedRaw === next.legendSelectedRaw) {
    if (Array.isArray(patch.legend)) {
      patch.legend = patch.legend.map(item => {
        const record = obj(item)
        if (!record || !Object.hasOwn(record, 'selected')) return item
        const { selected: _selected, ...rest } = record
        return rest
      })
    } else {
      const record = obj(patch.legend)
      if (record && Object.hasOwn(record, 'selected')) {
        const { selected: _selected, ...rest } = record
        patch.legend = rest
      }
    }
  }
  return patch
}

function echartNodeEquivalent(a: GenuiEChart, b: GenuiEChart): boolean {
  if (a === b) return true
  return JSON.stringify(a) === JSON.stringify(b)
}

export const EChartNode = memo(function EChartNode({ node, answers, filterValue }: {
  node: GenuiEChart
  answers?: AnswersState | undefined
  filterValue?: string | undefined
}) {
  const t = useT()
  const outcome = useCardResult()
  const ref = useRef<HTMLDivElement | null>(null)
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [zoomed, setZoomed] = useState(false)
  const [zoomImage, setZoomImage] = useState<string | null>(null)
  const [localSelected, setLocalSelected] = useState('')
  const instanceRef = useRef<EChartsInstance | null>(null)
  const prevStructureRef = useRef<ChartStructure | null>(null)
  const filteredNode = applyEChartFilter(node, filterValue)
  const selected = node.id !== undefined ? (answers?.fields[node.id] ?? '') : localSelected
  const nodeRef = useRef(filteredNode)
  nodeRef.current = filteredNode
  const selectedRef = useRef(selected)
  selectedRef.current = selected
  const answersRef = useRef(answers)
  answersRef.current = answers

  // One-way engine upgrade: core -> full only. Once upgraded to full, never
  // downgrade back to core so streaming chunks never tear down a full chart.
  const requiredEngine: 'core' | 'full' = echartEngineFor(node) === 'echarts-full' ? 'full' : 'core'
  const [engine, setEngine] = useState<'core' | 'full'>(requiredEngine)
  if (requiredEngine === 'full' && engine === 'core') {
    setEngine('full')
  }

  const capturePng = useCallback((): string | null => {
    const bg = resolveChartBackground(ref.current)
    const fromInstance = instanceRef.current?.getDataURL?.({ type: 'png', pixelRatio: 2, backgroundColor: bg })
    if (typeof fromInstance === 'string' && fromInstance.startsWith('data:')) return fromInstance
    const canvas = ref.current?.querySelector('canvas')
    if (canvas !== null && canvas !== undefined) {
      try {
        return canvas.toDataURL('image/png')
      } catch {
        return null
      }
    }
    return null
  }, [])

  const exportPng = useCallback(() => {
    const dataUrl = capturePng()
    const ok = dataUrl !== null && downloadDataUrl(dataUrl, node.title ?? node.preset ?? 'echart', 'png')
    if (ok) outcome('export')
  }, [capturePng, node.title, node.preset, outcome])

  const openZoom = useCallback(() => {
    const dataUrl = capturePng()
    if (dataUrl === null) return
    setZoomImage(dataUrl)
    setZoomed(true)
  }, [capturePng])

  const [retryCount, setRetryCount] = useState(0)
  const bypassCooldownRef = useRef(false)
  const handleRetry = useCallback(() => {
    bypassCooldownRef.current = true
    setStatus('loading')
    setRetryCount(c => c + 1)
  }, [])

  useEffect(() => {
    let alive = true
    const el = ref.current
    if (el === null) return

    const bypassCooldown = bypassCooldownRef.current
    bypassCooldownRef.current = false
    setStatus('loading')
    prevStructureRef.current = null
    const current = nodeRef.current
    const option = themeAwareOption(current, el, undefined, selectedRef.current)

    void lazyCreateChart(
      el,
      option,
      { height: current.height ?? 300, ...(bypassCooldown ? { bypassCooldown: true } : {}) },
      engine,
    ).then((inst) => {
      if (!alive) {
        inst.dispose()
        return
      }
      instanceRef.current = inst
      setStatus('ready')
    }).catch(() => {
      if (alive) setStatus('error')
    })

    return () => {
      alive = false
      prevStructureRef.current = null
      instanceRef.current?.dispose()
      instanceRef.current = null
      fontSizeCache.delete(el)
    }
  }, [engine, retryCount])

  // Resize observer: keep the chart responsive.
  useEffect(() => {
    if (status !== 'ready') return
    const el = ref.current
    if (el === null) return
    const ro = new ResizeObserver(() => {
      instanceRef.current?.resize()
    })
    ro.observe(el)
    return () => { ro.disconnect() }
  }, [status])

  // Observe host theme & content font size changes independently of streaming
  // node updates, invalidating the container font-size cache only when needed.
  useEffect(() => {
    if (status !== 'ready' || instanceRef.current === null) return
    let lastDark = document.body.hasAttribute('data-ds-dark-theme')
    let contentFontSize = getComputedStyle(document.body).getPropertyValue('--dsh-content-font-size').trim()
    const observer = new MutationObserver(() => {
      const nextDark = document.body.hasAttribute('data-ds-dark-theme')
      const nextContentFontSize = getComputedStyle(document.body).getPropertyValue('--dsh-content-font-size').trim()
      const themeChanged = nextDark !== lastDark
      const current = nodeRef.current
      if (!themeChanged && (current.option !== undefined || nextContentFontSize === contentFontSize)) return
      lastDark = nextDark
      contentFontSize = nextContentFontSize
      if (ref.current !== null) fontSizeCache.delete(ref.current)
      instanceRef.current?.setOption(themeAwareOption(current, ref.current, themeChanged ? 'theme' : 'font'))
    })
    observer.observe(document.body, { attributes: true, attributeFilter: ['style', 'data-ds-dark-theme'] })
    const mql = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)')
      : null
    const onMotionChange = (): void => {
      instanceRef.current?.setOption(themeAwareOption(nodeRef.current, ref.current, 'motion'))
    }
    if (mql !== null) {
      if (typeof mql.addEventListener === 'function') mql.addEventListener('change', onMotionChange)
      else if (typeof mql.addListener === 'function') mql.addListener(onMotionChange)
    }
    return () => {
      observer.disconnect()
      if (mql !== null) {
        if (typeof mql.removeEventListener === 'function') mql.removeEventListener('change', onMotionChange)
        else if (typeof mql.removeListener === 'function') mql.removeListener(onMotionChange)
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps

  }, [status])

  // Click-to-select cross-linking & silent viewFocus sync.
  useEffect(() => {
    if (status !== 'ready') return
    const inst = instanceRef.current
    if (inst === null || typeof inst.on !== 'function') return
    const handleClick = (params: Record<string, unknown>): void => {
      const name = typeof params.name === 'string' ? params.name.trim() : ''
      if (name === '') return
      const next = selectedRef.current === name ? '' : name
      const rawValue = params.value
      const valueStr = typeof rawValue === 'number' && Number.isFinite(rawValue)
        ? String(rawValue)
        : typeof rawValue === 'string' && rawValue.trim() !== ''
          ? rawValue.trim()
          : undefined
      const currentNode = nodeRef.current
      if (currentNode.id !== undefined) {
        answersRef.current?.setField(currentNode.id, next)
      } else {
        setLocalSelected(next)
      }
      answersRef.current?.setViewFocus?.(next === '' ? null : {
        ...(currentNode.id !== undefined ? { nodeId: currentNode.id } : {}),
        nodeType: 'echart',
        label: name,
        ...(valueStr !== undefined ? { value: valueStr } : {}),
      })
    }
    inst.on('click', handleClick)
    return () => {
      inst.off?.('click', handleClick)
    }
  }, [status])

  // Update option when the node, filterValue, or selection changes. `status` is in
  // deps so that when the engine finishes loading (status: 'loading' →
  // 'ready'), this effect re-runs and applies the LATEST option — without
  // it, a spec update that arrived during engine load would be lost forever.
  useEffect(() => {
    if (status !== 'ready' || instanceRef.current === null) return
    const nextOption = themeAwareOption(filteredNode, ref.current, undefined, selected)
    const nextStructure = extractStructure(filteredNode, nextOption)
    const prevStructure = prevStructureRef.current
    if (prevStructure !== null && canIncrementalMerge(prevStructure, nextStructure)) {
      instanceRef.current.setOption(stripPreservedInteractiveState(nextOption, prevStructure, nextStructure), false)
    } else {
      instanceRef.current.setOption(nextOption, true)
    }
    prevStructureRef.current = nextStructure
  }, [filteredNode, selected, status])

  return (
    <div className={status === 'error' ? css.echartFallback : css.echartWrap} data-genui-echart data-selected={selected || undefined}>
      {node.title !== undefined && (
        <div className={css.echartTitle}>
          <span>{renderInline(node.title)}</span>
          {status === 'ready' && <ChartZoomButton onClick={openZoom} />}
        </div>
      )}
      {status !== 'error' && (
        <div
          ref={ref}
          className={css.echartCanvas}
          style={{ height: `${node.height ?? 300}px` }}
          role="img"
          aria-label={node.title ?? 'ECharts chart'}
        />
      )}
      <StatusAnnouncer
        message={status === 'loading' ? t('echart.loading') : ''}
        politeness="polite"
        visuallyHidden={status !== 'loading'}
        className={status === 'loading' ? css.echartHint : undefined}
      />
      {status === 'error' && <ErrorNotice message={t('echart.failed')} retry={handleRetry} />}
      {status === 'ready' && node.title === undefined && <ChartZoomButton onClick={openZoom} />}
      <MermaidZoomDialog
        title={node.title ?? t('block.chartZoomTitle')}
        open={zoomed}
        onClose={() => setZoomed(false)}
        onExportPng={exportPng}
      >
        {zoomImage !== null ? <img src={zoomImage} alt={node.title ?? 'ECharts chart'} /> : null}
      </MermaidZoomDialog>
    </div>
  )
}, (prev, next) => echartNodeEquivalent(prev.node, next.node)
  && prev.filterValue === next.filterValue
  && (prev.node.id === undefined || next.node.id === undefined
    ? prev.node.id === next.node.id
    : prev.answers?.fields[prev.node.id] === next.answers?.fields[next.node.id]))
