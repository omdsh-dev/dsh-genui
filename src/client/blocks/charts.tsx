/**
 * Chart family: categorical palette, the sortable table, and the bars / line
 * / donut renderers. All local-first; no model round trips.
 *
 * Design system v3: the native charts draw in REAL CSS pixels — the plot width
 * is measured from the container and the SVG viewBox matches it 1:1 — instead
 * of a fixed 460×150 viewBox whose axis text scaled with the container (wide
 * screens got oversized labels, narrow ones got unreadable ones). Every chart
 * gets a y-axis with nice 1/2/5 ticks, and single-series bars render against a
 * true zero line so negative values are drawn, not clamped away.
 * @module @changfenhuang/dsh-genui/client/blocks/charts
 */
import { Fragment, memo, useCallback, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent, MouseEvent as ReactMouseEvent, ReactNode, RefObject } from 'react'
import { useCardResult } from '../card-result.ts'
import type { AnswersState } from './state.ts'
import { ChartZoomButton, MermaidZoomDialog } from './mermaid-zoom.tsx'
import zoomCss from './mermaid-zoom.module.css'
import { exportSvgElementAsPng, exportSvgElementAsSvg } from './chart-export.ts'
import { writeClipboard } from '../primitive-adapter.ts'
import { renderInline } from '../inline.ts'
// Aliased: `t` is already used throughout this module as a tick-value
// local (ticks.map(t => …)), so the translator rides a distinct name.
import { t as tr, useT } from '../i18n/index.ts'
import css from '../GenuiBlock.module.css'
import { GENUI_LIMITS } from '../genui-runtime/index.ts'
import { GENUI_COMPUTED_CELL } from '../spec.ts'
import type { GenuiChart, GenuiComputedCell, GenuiTable } from '../spec.ts'
import { isTableGroupHeaderRow, tableRowsForDetails } from '../table-details.ts'
import { tableCellText, tableToCsv, tableToMarkdown } from '../table-export.ts'
import { ChartDataSummary, StatusAnnouncer, useLiveStatus, useRovingTabIndex } from '../a11y/index.ts'

type TableCell = GenuiTable['rows'][number][number]

export const CHART_COLORS = [
  'var(--dsw-static-deepseek-400)',
  'var(--dsw-static-green-400)',
  'var(--dsw-static-amber-400)',
  'var(--dsw-static-red-400)',
  'var(--dsw-static-blue-450)',
  'var(--dsw-static-deepseek-450)',
  'var(--dsw-static-neutral-bluish-400)',
  'var(--dsw-static-deepseek-300)',
]

/** Series color: explicit color wins; then an explicit `palette` from the
 *  spec; then the host categorical tokens. */
const seriesColor = (i: number, n: number, c?: string, palette?: readonly string[]): string | undefined =>
  c ?? (palette !== undefined && palette.length > 0
    ? palette[i % palette.length]
    : n > 1 ? CHART_COLORS[i % CHART_COLORS.length] : undefined)

/**
 * Sortable numeric value of a cell. Human-written table cells are rarely
 * plain numbers, so the sort accepts the usual decorations:
 * `1,234` / `1，234`（千分位）、`1.2k`/`3M`/`5b`、`3.5万`/`2亿`、`0.3%`、
 * `¥99`/`$12`。A cell that cannot be read as a number returns NaN and the
 * row falls back to the text comparison — mixed columns sort deterministically
 * (numbers first, then text).
 */
export function parseSortableNumber(v: unknown): number {
  if (v !== null && typeof v === 'object' && Object.hasOwn(v, GENUI_COMPUTED_CELL)) {
    const value = (v as GenuiComputedCell).value
    return Number.isFinite(value) ? value : NaN
  }
  if (typeof v === 'number') return Number.isFinite(v) ? v : NaN
  if (typeof v !== 'string') return NaN
  let s = v.trim()
  if (s === '') return NaN
  s = s.replace(/^[¥$€£]/, '')
  const pct = s.endsWith('%')
  if (pct) s = s.slice(0, -1)
  // 中文单位在前：3.5万 → 35000、2亿 → 200000000；再是 k/m/b 后缀。
  let mult = 1
  if (s.endsWith('万')) { mult = 10_000; s = s.slice(0, -1) }
  else if (s.endsWith('亿')) { mult = 100_000_000; s = s.slice(0, -1) }
  else if (/[kmb]$/i.test(s)) {
    const unit = s.slice(-1).toLowerCase()
    mult = unit === 'k' ? 1e3 : unit === 'm' ? 1e6 : 1e9
    s = s.slice(0, -1)
  }
  s = s.replace(/[,，\s]/g, '')
  const n = Number(s)
  if (!Number.isFinite(n)) return NaN
  return n * mult
}

/** A column is numeric when every non-empty cell parses to a finite number —
 * those columns right-align with tabular numerals (the table's data voice). */
function numericColumns(rows: GenuiTable['rows'], nCols: number): boolean[] {
  return Array.from({ length: nCols }, (_, j) => {
    let any = false
    for (const row of rows) {
      const cell = row[j]
      if (cell === undefined || cell === null || cell === '') continue
      if (!Number.isFinite(parseSortableNumber(cell))) return false
      any = true
    }
    return any
  })
}

/**
 * Does this cell carry real line breaks? Table cells default to `nowrap` (the
 * data voice), which also collapses the leading whitespace of a pasted code
 * block — indentation is lost and the snippet no longer runs. Cells that do
 * contain a line break get `pre-line` (see `.tdMultiline`), so the line
 * structure survives and the text still copies back as multiple lines.
 */
function hasLineBreak(value: TableCell): boolean {
  return typeof value === 'string' && /[\n\r]/.test(value)
}

/**
 * Is this cell code rather than prose? Only then is leading indentation
 * significant (`pre-wrap`), while a prose line break stays `pre-line` so its
 * surrounding spaces collapse exactly like the rest of the UI.
 */
function isCodeCell(value: TableCell): boolean {
  if (typeof value !== 'string') return false
  return /(^|\n)[ \t]/.test(value) || value.includes('```')
}

/** The whitespace class a multi-line cell needs, or undefined for single-line. */
function cellWrapClass(value: TableCell): string | undefined {
  if (!hasLineBreak(value)) return undefined
  return isCodeCell(value) ? css.tdCode : css.tdMultiline
}

/** Signed cell text (`+12.4%`, `-3`, `−2.1k`) reads as a delta without any
 *  new spec field — the renderer classifies the string. */
function deltaTone(value: unknown): 'up' | 'down' | null {
  if (typeof value !== 'string') return null
  const s = value.trim()
  if (!/^[+][\s]*[\d.]/.test(s) && !/^[-−][\s]*[\d.]/.test(s)) return null
  return s.startsWith('+') ? 'up' : 'down'
}

/** `types: ["badge"]` cell tone: the pill used to render in the accent colour
 *  for EVERY value, so a 状态 column showed 正常 / 偏高 / 失败 in one colour and
 *  stopped encoding status. Standalone `badge` nodes already carry a tone; the
 *  table cell just never resolved one. Unknown labels keep the accent pill, so
 *  arbitrary words are safe. Negatives are tested first: 不正常 contains 正常. */
const BADGE_TONE_WORDS: ReadonlyArray<['success' | 'warn' | 'danger', RegExp]> = [
  ['danger', /(偏高|异常|失败|错误|故障|离线|拒绝|超限|危险|失效|超时|fail|error|down|critical|offline|blocked)/i],
  ['warn', /(关注|警告|波动|部分|降级|观察|待定|degraded|partial|pending|warn|slow)/i],
  ['success', /(正常|健康|通过|成功|完成|在线|稳定|有效|命中|启用|healthy|active|done|ready|pass|ok)/i],
]

function badgeTone(value: unknown): 'success' | 'warn' | 'danger' | null {
  if (typeof value !== 'string') return null
  const s = value.trim()
  if (s === '') return null
  for (const [tone, pattern] of BADGE_TONE_WORDS) {
    if (pattern.test(s)) return tone
  }
  return null
}

/** `types: ["spark"]` cell: comma/space separated numbers drawn as a micro
 *  trend line (area wash + end dot, same geometry as stat.spark). */
function CellSpark({ cell }: { cell: TableCell }) {
  useT()
  const display = tableCellText(cell)
  const values = display.split(/[\s,;]+/).map(Number).filter(Number.isFinite)
  if (values.length < 2) return <>{renderInline(display, false)}</>
  const W = 88
  const H = 22
  const pad = 2
  const min = Math.min(...values)
  const max = Math.max(...values)
  const span = max - min || 1
  const step = (W - pad * 2) / (values.length - 1)
  const coords = values.map((v, i) => [pad + i * step, H - pad - ((v - min) / span) * (H - pad * 2)] as const)
  const points = coords.map(([px, py]) => `${px.toFixed(1)},${py.toFixed(1)}`).join(' ')
  const last = coords[coords.length - 1]!
  const area = `M ${pad},${H - pad} L ${points.split(' ').join(' L ')} L ${last[0].toFixed(1)},${H - pad} Z`
  const summary = tr('block.table.sparkSummary', {
    count: values.length,
    first: formatTick(values[0]!),
    last: formatTick(values[values.length - 1]!),
    min: formatTick(min),
    max: formatTick(max),
  })
  return (
    <span className={css.cellSparkWrap}>
      <svg className={css.cellSpark} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
        <path d={area} fill="var(--dsl-g-accent)" opacity="0.14" />
        <polyline points={points} fill="none" stroke="var(--dsl-g-accent)" strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
        <path d={`M ${last[0].toFixed(1)} ${last[1].toFixed(1)} L ${last[0].toFixed(1)} ${last[1].toFixed(1)}`} stroke="var(--dsl-g-accent)" strokeWidth={4} strokeLinecap="round" vectorEffect="non-scaling-stroke" fill="none" />
      </svg>
      <span className={css.visuallyHidden}>{summary}</span>
    </span>
  )
}

/** `types: ["ring"]` cell: a 28px ring gauge read as 0-100. */
function CellRing({ cell }: { cell: TableCell }) {
  const n = parseSortableNumber(cell)
  const pct = Number.isFinite(n) ? Math.max(0, Math.min(100, n)) : 0
  const R = 11
  const C = 2 * Math.PI * R
  return (
    <span className={css.cellRing}>
      <svg width={28} height={28} viewBox="0 0 28 28" aria-hidden="true">
        <circle cx={14} cy={14} r={R} fill="none" strokeWidth={4} className={css.ringTrack} />
        <circle
          cx={14} cy={14} r={R} fill="none" strokeWidth={4} strokeLinecap="round" className={css.ringFill}
          strokeDasharray={`${(pct / 100) * C} ${C}`} transform="rotate(-90 14 14)"
        />
      </svg>
      <span className={css.cellRingText}>{renderInline(tableCellText(cell), false)}</span>
    </span>
  )
}

/** Copy chips above a table (`table.export`). Local clipboard only — no action,
 *  no round trip; the label confirms for a moment and then resets. */
function TableExportChips({ columns, rows }: { columns: string[]; rows: Array<Array<TableCell>> }) {
  useT()
  const [copied, setCopied] = useState<'md' | 'csv' | null>(null)
  const live = useLiveStatus()
  const outcome = useCardResult()
  const copy = (kind: 'md' | 'csv'): void => {
    const text = kind === 'md' ? tableToMarkdown(columns, rows) : tableToCsv(rows)
    void writeClipboard(text).then(ok => {
      outcome(ok ? 'table_copy' : 'copy_failed')
      if (!ok) {
        live.announce(tr('a11y.copyFailed'))
        return
      }
      setCopied(kind)
      live.announce(tr('a11y.copiedToClipboard'))
      window.setTimeout(() => setCopied(null), 1200)
    })
  }
  return (
    <div className={css.tableTools}>
      <button type="button" className={css.tableTool} onClick={() => copy('md')}>
        {copied === 'md' ? tr('label.copiedDone') : tr('block.copyMarkdown')}
      </button>
      <button type="button" className={css.tableTool} onClick={() => copy('csv')}>
        {copied === 'csv' ? tr('label.copiedDone') : tr('block.copyCsv')}
      </button>
      <StatusAnnouncer message={live.message} politeness="polite" />
    </div>
  )
}

/** `types: ["bar"]` cell: an inline 0-100 track with a separated tabular value. */
function CellBar({ cell }: { cell: TableCell }) {
  const n = parseSortableNumber(cell)
  const pct = Number.isFinite(n) ? Math.max(0, Math.min(100, n)) : 0
  return (
    <span className={css.cellBar}>
      <span className={css.cellBarTrack} aria-hidden="true">
        <span className={css.cellBarFill} style={{ width: `${pct}%` }} />
      </span>
      <span className={css.cellBarText}>{renderInline(tableCellText(cell), false)}</span>
    </span>
  )
}

const EMPTY_TABLE_TYPES: NonNullable<GenuiTable['types']> = []

function compareTableRows(a: GenuiTable['rows'][number], b: GenuiTable['rows'][number], col: number, dir: 1 | -1): number {
  const an = parseSortableNumber(a[col])
  const bn = parseSortableNumber(b[col])
  if (Number.isFinite(an) && Number.isFinite(bn) && an !== bn) return (an - bn) * dir
  if (Number.isFinite(an) !== Number.isFinite(bn)) return Number.isFinite(an) ? -dir : dir
  const as = tableCellText(a[col])
  const bs = tableCellText(b[col])
  return (as < bs ? -1 : as > bs ? 1 : 0) * dir
}

export const TableNode = memo(function TableNode({ node, renderDetail, filterValue, sortValue, selection, setField, setViewFocus }: {
  node: GenuiTable
  /** Live value of `node.filter`: substring-match rows locally. */
  filterValue?: string | undefined
  /** Live value of `node.sortField`: a column header to sort by. */
  sortValue?: string | undefined
  /** Keep unrelated form edits out of this memoized table. */
  selection?: string | undefined
  setField?: AnswersState['setField'] | undefined
  setViewFocus?: AnswersState['setViewFocus']
  /** Renders a row's detail nodes. Supplied by render-node so the table never
   *  has to import the renderer back (import cycle). The details lookup index
   *  identifies the occurrence even when rows are sorted or arrays are reused. */
  renderDetail?: ((items: NonNullable<GenuiTable['details']>[number] & object[], detailIndex: number) => ReactNode) | undefined
}) {
  useT()
  const columns = useMemo(() => node.columns.slice(0, GENUI_LIMITS.maxTableCols), [node.columns])
  const rows = useMemo(() => tableRowsForDetails<GenuiTable['rows'][number]>(node), [node])
  const types = node.types ?? EMPTY_TABLE_TYPES
  const [sort, setSort] = useState<{ col: number; dir: 1 | -1 } | null>(null)
  const [collapsed, setCollapsed] = useState<ReadonlySet<number>>(() => new Set())
  const [expanded, setExpanded] = useState<ReadonlySet<number>>(() => new Set())
  const [localSelectedRow, setLocalSelectedRow] = useState('')
  const wrapRef = useRef<HTMLDivElement | null>(null)
  const [overflow, setOverflow] = useState<{ left: boolean; right: boolean }>({ left: false, right: false })
  const shouldWrap = node.wrap !== false
  const selectCol = node.selectColumn ?? 0
  const selectedRowValue = node.id !== undefined ? (selection ?? '') : localSelectedRow
  const canSelectRow = node.id !== undefined || setViewFocus !== undefined
  const toggleRowSelection = useCallback((row: GenuiTable['rows'][number]) => {
    if (!canSelectRow) return
    const cellValue = tableCellText(row[selectCol] ?? row[0]).trim()
    if (cellValue === '') return
    const next = selectedRowValue === cellValue ? '' : cellValue
    if (node.id !== undefined) {
      setField?.(node.id, next)
    } else {
      setLocalSelectedRow(next)
    }
    setViewFocus?.(next === '' ? null : {
      ...(node.id !== undefined ? { nodeId: node.id } : {}),
      nodeType: 'table',
      label: cellValue,
    })
  }, [setField, setViewFocus, canSelectRow, node.id, selectCol, selectedRowValue])

  const syncOverflow = useCallback(() => {
    const el = wrapRef.current
    if (el === null) return
    const left = el.scrollLeft > 1
    const right = el.scrollWidth - el.clientWidth - el.scrollLeft > 1
    setOverflow(prev => (prev.left === left && prev.right === right ? prev : { left, right }))
  }, [])

  useLayoutEffect(() => {
    const el = wrapRef.current
    if (el === null) return
    syncOverflow()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(syncOverflow)
    ro.observe(el)
    const tableEl = el.querySelector('table')
    if (tableEl !== null) ro.observe(tableEl)
    return () => ro.disconnect()
  }, [syncOverflow, columns.length, rows.length, shouldWrap])

  // Local filtering (bound control): the model ships the full data set once and
  // the reader narrows it live — no round trip, no re-generation.
  const needle = filterValue?.trim().toLowerCase()
  const { filtered, visibleRows, hiddenCount } = useMemo(() => {
    const matched = needle === undefined || needle === ''
      ? rows.map((row, index) => ({ row, index }))
      : rows.map((row, index) => ({ row, index })).filter(({ row }) => {
        const cells = node.filterColumn === undefined
          ? row
          : [row[node.filterColumn]]
        return cells.some(cell => tableCellText(cell).toLowerCase().includes(needle))
      })
    const visible = matched.map(entry => entry.row)
    return { filtered: matched, visibleRows: visible, hiddenCount: rows.length - visible.length }
  }, [rows, needle, node.filterColumn])

  interface Section { header: { row: GenuiTable['rows'][number]; index: number } | null; children: Array<{ row: GenuiTable['rows'][number]; index: number; visibleIndex: number }> }
  // Group header rows: with `types[0] === 'group'`, a row whose first cell is
  // filled and every other cell empty opens a section. Data rows after it are
  // its CHILDREN — indented, counted, and collapsible — so the relationship is
  // unmistakable instead of "one more row at the same level".
  // Details and local state belong to the original row, not its filtered
  // position. Keep the latter separately for the displayed index column.
  const sections = useMemo(() => {
    const next: Section[] = []
    filtered.forEach(({ row, index }, visibleIndex) => {
      if (isTableGroupHeaderRow(row, types)) { next.push({ header: { row, index }, children: [] }); return }
      if (next.length === 0 || next[next.length - 1]!.header === null) {
        if (next.length === 0) next.push({ header: null, children: [] })
      }
      next[next.length - 1]!.children.push({ row, index, visibleIndex })
    })
    return next
  }, [filtered, types])

  // Sorting keeps sections intact: each section's children sort among
  // themselves, so a grouped table can never scramble its own structure.
  // `sortField` is a select whose value is a column header: apply it as the
  // active sort (a click on the header still overrides it).
  const boundSortCol = sortValue === undefined ? -1 : columns.indexOf(sortValue)
  const effectiveSortCol = sort !== null ? sort.col : (boundSortCol >= 0 ? boundSortCol : null)
  const effectiveSortDir = sort !== null ? sort.dir : (boundSortCol >= 0 ? (1 as const) : null)

  const sortedSections = useMemo(() => sections.map(section => ({
    header: section.header,
    children: effectiveSortCol === null || effectiveSortDir === null
      ? section.children
      : [...section.children].sort((a, b) => compareTableRows(a.row, b.row, effectiveSortCol, effectiveSortDir)),
  })), [sections, effectiveSortCol, effectiveSortDir])

  const numeric = useMemo(() => numericColumns(visibleRows, columns.length), [visibleRows, columns.length])
  const toggleSection = (index: number): void => {
    setCollapsed(prev => {
      const next = new Set(prev)
      if (next.has(index)) next.delete(index)
      else next.add(index)
      return next
    })
  }
  const toggleDetail = (index: number): void => {
    setExpanded(prev => {
      const next = new Set(prev)
      if (next.has(index)) next.delete(index)
      else next.add(index)
      return next
    })
  }
  const clickHeader = (i: number): void => {
    setSort(prev => prev !== null && prev.col === i
      ? prev.dir === 1 ? { col: i, dir: -1 } : null
      : { col: i, dir: 1 })
  }
  // Optional 合计 footer: sums every numeric column (section headers excluded).
  const totals = useMemo(() => {
    if (node.total !== true) return null
    return columns.map((_c, j) => {
      if (!numeric[j]) return null
      let sum = 0
      for (const row of visibleRows) {
        if (isTableGroupHeaderRow(row, types)) continue
        const n = parseSortableNumber(row[j])
        if (Number.isFinite(n)) sum += n
      }
      return sum
    })
  }, [node.total, columns, numeric, visibleRows, types])
  const hasTotals = totals !== null && totals.some(t => t !== null)
  const formatTotal = (n: number): string =>
    Number.isInteger(n) ? n.toLocaleString('en-US') : String(Math.round(n * 100) / 100)

  const renderCell = (cell: TableCell, j: number, rowIndex: number): ReactNode => {
    const type = types[j]
    const wrap = cellWrapClass(cell)
    const isIndex = type === 'index'
    const isNumeric = numeric[j] || type === 'num'
    const isDate = typeof cell === 'string' && /^\d{4}-\d{2}-\d{2}$/u.test(cell)
    const isCompactTyped = isIndex || type === 'badge' || type === 'delta' || type === 'bar' || type === 'spark' || type === 'ring'
    const keepTogether = shouldWrap && !wrap && (isNumeric || isDate || isCompactTyped)
    const tone = type === 'delta'
      ? (tableCellText(cell).trim().startsWith('-') ? 'down' : 'up')
      : deltaTone(tableCellText(cell))
    // Badge cells resolve a state keyword to the same tone classes the
    // standalone `badge` node uses (css.success / css.warn / css.danger).
    const pillTone = type === 'badge' ? badgeTone(tableCellText(cell)) : null
    return (
      <td
        key={j}
        className={[
          isNumeric ? css.tdNum : undefined,
          isIndex ? css.tdIndex : undefined,
          keepTogether ? css.tdNumNowrap : undefined,
          wrap,
        ]
          .filter(part => part !== undefined)
          .join(' ') || undefined}
      >
        {type === 'badge'
          ? (
            <span className={[css.cellBadge, pillTone === null ? undefined : css[pillTone]]
              .filter(part => part !== undefined)
              .join(' ')}
            >
              {pillTone === 'success' && <span className={css.cellBadgeDot} aria-hidden="true" />}
              {pillTone === 'warn' && <span className={css.cellBadgeIcon} aria-hidden="true">▲</span>}
              {pillTone === 'danger' && <span className={css.cellBadgeIcon} aria-hidden="true">✕</span>}
              <span>{renderInline(tableCellText(cell), true)}</span>
            </span>
          )
          : type === 'bar'
            ? <CellBar cell={cell} />
            : type === 'spark'
              ? <CellSpark cell={cell} />
              : type === 'ring'
                ? <CellRing cell={cell} />
                : type === 'index'
                  ? <span className={css.cellIndex}>{rowIndex + 1}</span>
                  : tone === null
                    // Format displayed text without changing sorting or exported data.
                    ? renderInline(tableCellText(cell), true)
                    : <span className={`${css.tdDelta} ${tone === 'up' ? css.tdDeltaUp : css.tdDeltaDown}`}>{renderInline(tableCellText(cell), true)}</span>}
      </td>
    )
  }

  return (
    <div
      className={css.tableFrame}
      data-overflow-left={overflow.left ? 'true' : undefined}
      data-overflow-right={overflow.right ? 'true' : undefined}
    >
      <div
        ref={wrapRef}
        className={`${css.tableWrap}${shouldWrap ? ` ${css.tableWrapProse}` : ''}`}
        onScroll={syncOverflow}
      >
        {node.export === true && <TableExportChips columns={columns} rows={rows} />}
        <table className={css.table}>
          <thead>
            <tr>
              {columns.map((c, i) => (
                <th
                  key={i}
                  className={[
                    numeric[i] || types[i] === 'num' ? css.thNum : undefined,
                    types[i] === 'index' ? css.thIndex : undefined,
                    cellWrapClass(c),
                  ]
                    .filter(part => part !== undefined)
                    .join(' ') || undefined}
                  aria-sort={sort !== null && sort.col === i ? (sort.dir === 1 ? 'ascending' : 'descending') : 'none'}
                >
                  <button type="button" className={css.thSort} onClick={() => clickHeader(i)}>
                    <span className={css.thSortLabel}>{renderInline(c, false)}</span>
                    {sort !== null && sort.col === i
                      ? <span className={css.thSortMark} aria-hidden="true">{sort.dir === 1 ? '▲' : '▼'}</span>
                      : (
                        <svg className={css.thSortIdle} width="8" height="10" viewBox="0 0 8 10" aria-hidden="true" focusable="false">
                          <path d="M4 1L7 4H1L4 1Z" fill="currentColor" />
                          <path d="M4 9L1 6H7L4 9Z" fill="currentColor" />
                        </svg>
                      )}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
        <tbody>
          {sortedSections.map((section, si) => {
            const headerIndex = section.header?.index ?? si
            const groupLabel = section.header === null ? '' : tableCellText(section.header.row[0])
            const isCollapsed = collapsed.has(headerIndex)
            return (
              <Fragment key={section.header === null ? `s-${si}` : `g-${section.header.index}`}>
                {section.header !== null && (
                  <tr className={css.groupRow}>
                    <td colSpan={columns.length} className={cellWrapClass(groupLabel)}>
                      <button
                        type="button"
                        className={css.groupToggle}
                        aria-label={tr(isCollapsed ? 'block.table.expandGroup' : 'block.table.collapseGroup', {
                            label: groupLabel.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1'),
                        })}
                        aria-expanded={!isCollapsed}
                        onClick={() => toggleSection(headerIndex)}
                      >
                        <span className={css.groupChevron} aria-hidden>{isCollapsed ? '▸' : '▾'}</span>
                      </button>
                      <span className={css.groupLabel} onClick={event => {
                        if (event.target instanceof Element && event.target.closest('a, button')) return
                        toggleSection(headerIndex)
                      }}>
                        {renderInline(groupLabel, true)}
                        <span className={css.groupCount}>{section.children.length}</span>
                      </span>
                    </td>
                  </tr>
                )}
                {!isCollapsed && section.children.map(child => {
                  const rawDetail = node.details?.[child.index] ?? null
                  const detail = rawDetail !== null && rawDetail.length > 0 ? rawDetail : null
                  const open = expanded.has(child.index)
                  const rowKeyValue = tableCellText(child.row[selectCol] ?? child.row[0]).trim()
                  const isRowSelected = canSelectRow && rowKeyValue !== '' && selectedRowValue === rowKeyValue
                  const rowClassName = [
                    section.header === null ? undefined : css.groupChild,
                    node.id !== undefined ? css.tableRowSelectable : undefined,
                    isRowSelected ? css.tableRowSelected : undefined,
                  ].filter(Boolean).join(' ') || undefined
                  const onRowClick = canSelectRow
                    ? (event: ReactMouseEvent<HTMLTableRowElement>) => {
                      if (event.target instanceof Element && event.target.closest('a, button, input, select, textarea')) return
                      toggleRowSelection(child.row)
                    }
                    : undefined
                  const onRowKeyDown = node.id !== undefined
                    ? (event: ReactKeyboardEvent<HTMLTableRowElement>) => {
                      if (event.target !== event.currentTarget) return
                      if (event.key !== 'Enter' && event.key !== ' ') return
                      event.preventDefault()
                      toggleRowSelection(child.row)
                    }
                    : undefined
                  return (
                    <Fragment key={child.index}>
                      <tr
                        className={rowClassName}
                        tabIndex={node.id !== undefined ? 0 : undefined}
                        aria-selected={node.id !== undefined ? isRowSelected : (isRowSelected ? true : undefined)}
                        data-genui-row-selected={isRowSelected ? 'true' : undefined}
                        onClick={onRowClick}
                        onKeyDown={onRowKeyDown}
                      >
                        {child.row.slice(0, columns.length).map((cell, j) => (
                          j === 0 && detail !== null
                            ? (
                              <td key={j} className={css.detailCell}>
                                <button
                                  type="button"
                                  className={css.detailToggle}
                                  aria-label={tr(open ? 'block.table.collapseDetails' : 'block.table.expandDetails', {
                                    label: tableCellText(cell).replace(/\[([^\]]+)\]\([^)]+\)/g, '$1'),
                                  })}
                                  aria-expanded={open}
                                  onClick={event => { event.stopPropagation(); toggleDetail(child.index) }}
                                >
                                  <span className={css.detailChevron} data-open={open} aria-hidden>▸</span>
                                </button>
                                <span className={css.detailContent} onClick={event => {
                                  if (event.target instanceof Element && event.target.closest('a, button')) return
                                  event.stopPropagation()
                                  toggleDetail(child.index)
                                }}>
                                  {renderInline(tableCellText(cell), true)}
                                </span>
                              </td>
                            )
                            : renderCell(cell, j, child.visibleIndex)
                        ))}
                      </tr>
                      {open && detail !== null && (
                        <tr className={css.detailRow}>
                          <td colSpan={columns.length}>
                            <div className={css.detailBody}>
                              {renderDetail === undefined ? null : renderDetail(detail, child.index)}
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  )
                })}
              </Fragment>
            )
          })}
        </tbody>
        {hiddenCount > 0 && (
          <tfoot>
            <tr className={css.filterRow}>
              <td colSpan={columns.length}>{tr('block.filteredRows', { visible: visibleRows.length, total: rows.length })}</td>
            </tr>
          </tfoot>
        )}
        {hasTotals && (
          <tfoot>
            <tr>
              {columns.map((_c, j) => (
                <td key={j} className={numeric[j] ? css.tdNum : undefined}>
                  {j === 0 ? tr('block.total') : totals[j] === null ? '' : formatTotal(totals[j]!)}
                </td>
              ))}
            </tr>
          </tfoot>
        )}
        </table>
      </div>
    </div>
  )
})

/** One tooltip line: label on the left, value on the right. */
type TipRow = [string, string]

interface TipState { x: number; y: number; rows: TipRow[] }

/**
 * Instant, self-drawn hover readout. The browser's native `title` takes about
 * a second to appear and cannot show a stacked breakdown, which is exactly
 * what a stacked bar needs ("hover 上去要会显示各自部分的具体数值").
 */
function useChartTip(): {
  tip: TipState | null
  show: (event: ReactMouseEvent<Element>, rows: TipRow[]) => void
  showForElement: (target: Element, rows: TipRow[]) => void
  hide: () => void
} {
  const [tip, setTip] = useState<TipState | null>(null)
  const showForElement = useCallback((target: Element, rows: TipRow[]) => {
    const host = target.closest('[data-genui-chart], [data-genui-line], [data-genui-donut]')
    if (host === null) return
    const hostRect = host.getBoundingClientRect()
    const rect = target.getBoundingClientRect()
    setTip({
      x: rect.left - hostRect.left + rect.width / 2,
      y: rect.top - hostRect.top,
      rows,
    })
  }, [])
  const show = useCallback((event: ReactMouseEvent<Element>, rows: TipRow[]) => {
    const target = event.currentTarget
    const host = target.closest('[data-genui-line]')
    if (host && event.clientY !== 0) {
      const rect = host.getBoundingClientRect()
      setTip({ x: event.clientX - rect.left, y: event.clientY - rect.top, rows })
      return
    }
    showForElement(target, rows)
  }, [showForElement])
  const hide = useCallback(() => setTip(null), [])
  return { tip, show, showForElement, hide }
}

function ChartTip({ tip }: { tip: TipState | null }) {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = ref.current
    const parent = el?.offsetParent
    if (!el || !tip || !parent) return
    const half = el.offsetWidth / 2
    el.style.left = `${Math.max(half, Math.min(tip.x, parent.clientWidth - half))}px`
    el.style.top = `${tip.y < el.offsetHeight + 10 ? tip.y + el.offsetHeight + 20 : tip.y}px`
  }, [tip])
  if (tip === null) return null
  return (
    <div ref={ref} className={css.chartTip} style={{ left: `${tip.x}px`, top: `${tip.y}px` }} role="tooltip">
      {tip.rows.map(([label, value], i) => (
        <span key={`${label}-${i}`} className={css.chartTipRow}>
          <span>{renderInline(label)}</span>
          <span className={css.chartTipValue}>{renderInline(String(value))}</span>
        </span>
      ))}
    </div>
  )
}

/** Measured plot width. Charts draw in CSS pixels: 1 SVG unit = 1px, so axis
 *  text keeps its designed size at every container width. */
function useMeasuredWidth(): [RefObject<HTMLDivElement>, number] {
  const ref = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(560)
  useLayoutEffect(() => {
    const el = ref.current
    if (el === null) return
    const measure = (): void => {
      const next = el.clientWidth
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

/** Axis ticks on 1/2/5×10^n steps covering [min, max] inclusively. */
function niceTicks(min: number, max: number, target = 4): number[] {
  const lo = Math.min(min, 0)
  const hi = Math.max(max, 0)
  if (lo === hi) return [0, 1]
  const raw = (hi - lo) / Math.max(target, 1)
  const magnitude = Math.pow(10, Math.floor(Math.log10(Math.max(raw, Number.MIN_VALUE))))
  const normalized = raw / magnitude
  const step = (normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 5 ? 5 : 10) * magnitude
  const start = Math.floor(lo / step) * step
  const end = Math.ceil(hi / step) * step
  const ticks: number[] = []
  for (let t = start; t <= end + step / 2; t += step) ticks.push(Math.abs(t) < step / 1e6 ? 0 : t)
  return ticks
}

/** Compact tick text: 1200 → 1.2k, 0.5 → 0.5, integers bare. */
function formatTick(t: number): string {
  const abs = Math.abs(t)
  if (abs >= 1e9) return `${(t / 1e9).toFixed(abs % 1e9 === 0 ? 0 : 1)}b`
  if (abs >= 1e6) return `${(t / 1e6).toFixed(abs % 1e6 === 0 ? 0 : 1)}m`
  if (abs >= 1000) return `${(t / 1000).toFixed(abs % 1000 === 0 ? 0 : 1)}k`
  if (Number.isInteger(t)) return String(t)
  return String(Math.round(t * 100) / 100)
}

/** 计算数字用普通或指数形式表示时所需的小数位数。 */
export function fractionDigits(value: number): number {
  if (!Number.isFinite(value)) return 0
  const [coefficient, exponentText] = String(value).toLowerCase().split('e')
  const decimalDigits = coefficient!.split('.')[1]?.length ?? 0
  const exponent = exponentText === undefined ? 0 : Number(exponentText)
  return Math.max(decimalDigits - exponent, 0)
}

/** 按参与计算的原始数值精度格式化图表合计。 */
export function formatChartValue(value: number, maxFractionDigits: number): string {
  if (!Number.isFinite(value)) return String(value)
  if (Math.abs(value) >= 1e21 || maxFractionDigits > 100) return String(value)
  const formatted = value.toFixed(maxFractionDigits)
  return formatted.includes('.') ? formatted.replace(/\.?0+$/, '') : formatted
}

/** Shared y-axis gutter: ticks positioned against the same percentage scale
 *  the plot uses, so labels line up with the gridlines. */
function YAxis({ ticks, lo, span }: { ticks: number[]; lo: number; span: number }) {
  return (
    <div className={css.chartYAxis} style={{ height: 160 }}>
      {ticks.map(t => (
        <span key={t} className={css.chartYTick} style={{ bottom: `${((t - lo) / span) * 100}%` }}>
          {formatTick(t)}
        </span>
      ))}
    </div>
  )
}

/** Chart: bars (default), line (trend), or donut (share); multi-series bars via `series`. */
export const ChartNode = memo(function ChartNode({ chart, filterValue, answers }: {
  chart: GenuiChart
  /** Live value of the control bound via `chart.filter`; keeps matching
   *  categories only (label substring), so a chart is explorable locally. */
  filterValue?: string | undefined
  /** Optional block answers for category click cross-linking and silent viewFocus. */
  answers?: AnswersState | undefined
}) {
  const t = useT()
  const outcome = useCardResult()
  const boxRef = useRef<HTMLDivElement | null>(null)
  const [zoomed, setZoomed] = useState(false)
  const [localSelected, setLocalSelected] = useState('')
  const filtered = useMemo(() => applyChartFilter(chart, filterValue), [chart, filterValue])
  const kind = filtered.kind ?? 'bars'
  const isSvgKind = kind === 'line' || kind === 'donut'
  const selected = chart.id !== undefined ? (answers?.fields[chart.id] ?? '') : localSelected
  const selectable = chart.id !== undefined || answers?.setViewFocus !== undefined
  const onToggleItem = useCallback((label: string, value?: string) => {
    if (!selectable) return
    const trimmed = label.trim()
    if (trimmed === '') return
    const next = selected === trimmed ? '' : trimmed
    if (chart.id !== undefined) {
      answers?.setField(chart.id, next)
    } else {
      setLocalSelected(next)
    }
    answers?.setViewFocus?.(next === '' ? null : {
      ...(chart.id !== undefined ? { nodeId: chart.id } : {}),
      nodeType: 'chart',
      label: trimmed,
      ...(value !== undefined && value !== '' ? { value } : {}),
    })
  }, [answers, chart.id, selectable, selected])

  const openZoom = (): void => setZoomed(true)

  const exportSvg = useCallback(() => {
    const svg = boxRef.current?.querySelector<SVGSVGElement>('[data-genui-chart] svg')
    const ok = svg !== null && svg !== undefined && exportSvgElementAsSvg(svg, `chart-${kind}`)
    if (ok) outcome('export')
  }, [kind, outcome])

  const exportPng = useCallback(async () => {
    const svg = boxRef.current?.querySelector<SVGSVGElement>('[data-genui-chart] svg')
    const ok = svg !== null && svg !== undefined && await exportSvgElementAsPng(svg, `chart-${kind}`)
    if (ok) outcome('export')
  }, [kind, outcome])

  const content = kind === 'donut'
    ? <DonutNode chart={filtered} selected={selected} selectable={selectable} onToggleItem={onToggleItem} />
    : kind === 'line'
      ? <LineChartNode chart={filtered} selected={selected} selectable={selectable} onToggleItem={onToggleItem} />
      : <BarsNode chart={filtered} selected={selected} selectable={selectable} onToggleItem={onToggleItem} />

  return (
    <div ref={boxRef} className={zoomCss.chartBox}>
      {content}
      <div className={zoomCss.chartActions}>
        <ChartZoomButton onClick={openZoom} />
      </div>
      <MermaidZoomDialog
        title={t('block.chartZoomTitle')}
        open={zoomed}
        onClose={() => setZoomed(false)}
        onExportSvg={isSvgKind ? exportSvg : undefined}
        onExportPng={isSvgKind ? exportPng : undefined}
      >
        {content}
      </MermaidZoomDialog>
    </div>
  )
})

/** Keep the categories whose label matches the bound filter (case-insensitive).
 *  Bars/donut filter `data`, line filters each series' points. */
function applyChartFilter(chart: GenuiChart, filterValue: string | undefined): GenuiChart {
  const needle = filterValue?.trim().toLowerCase()
  if (needle === undefined || needle === '') return chart
  const keep = (datum: { label: string }): boolean => datum.label.toLowerCase().includes(needle)
  const data = chart.data.filter(keep)
  if (chart.series === undefined) return data.length === chart.data.length ? chart : { ...chart, data }
  const series = chart.series.map(entry => ({ ...entry, data: entry.data.filter(keep) }))
  return { ...chart, data, series }
}

/** 按类别名称和同名类别出现次数合并多条系列，保留每条系列独有的数据点。 */
function alignChartSeries(series: Array<{ data: GenuiChart['data'] }>): { labels: string[]; values: Array<Array<number | null>> } {
  const maxCategories = Math.min(series.length, GENUI_LIMITS.maxPlotSeries) * GENUI_LIMITS.maxChartPoints
  const categoryKeys: string[] = []
  const labelsByKey = new Map<string, string>()
  const keysBySeries: string[][] = []
  const valuesBySeries = series.map(entry => {
    const occurrences = new Map<string, number>()
    const values = new Map<string, number | null>()
    const keys: string[] = []
    for (const datum of entry.data.slice(0, GENUI_LIMITS.maxChartPoints)) {
      const occurrence = occurrences.get(datum.label) ?? 0
      occurrences.set(datum.label, occurrence + 1)
      const key = `${datum.label}\u0000${occurrence}`
      labelsByKey.set(key, datum.label)
      keys.push(key)
      values.set(key, typeof datum.value === 'number' ? datum.value : null)
    }
    keysBySeries.push(keys)
    return values
  })
  for (const keys of keysBySeries) {
    for (let index = 0; index < keys.length; index++) {
      const key = keys[index]!
      if (categoryKeys.includes(key) || categoryKeys.length >= maxCategories) continue
      const nextIndex = keys.slice(index + 1).map(nextKey => categoryKeys.indexOf(nextKey)).find(position => position >= 0)
      if (nextIndex !== undefined) {
        categoryKeys.splice(nextIndex, 0, key)
        continue
      }
      const previousKeys = keys.slice(0, index).reverse()
      const previousIndex = previousKeys.map(previousKey => categoryKeys.indexOf(previousKey)).find(position => position >= 0)
      categoryKeys.splice(previousIndex === undefined ? categoryKeys.length : previousIndex + 1, 0, key)
    }
  }
  return {
    labels: categoryKeys.map(key => labelsByKey.get(key)!),
    values: valuesBySeries.map(values => categoryKeys.map(key => values.get(key) ?? null)),
  }
}

/** Bars: one column per datum (grouped bars when `series` is present).
 *  Single-series bars render against a true zero line, so negative values
 *  draw downward instead of clamping to zero height. */
export const BarsNode = memo(function BarsNode({ chart, selected = '', selectable = false, onToggleItem }: {
  chart: GenuiChart
  selected?: string | undefined
  selectable?: boolean | undefined
  onToggleItem?: ((label: string, value?: string) => void) | undefined
}) {
  const itemSelectionClass = (base: string | undefined, label: string): string => {
    const isSel = selected !== '' && selected === label
    const isDim = selected !== '' && selected !== label
    return [base, selectable ? css.chartItemSelectable : undefined, isSel ? css.chartItemSelected : undefined, isDim ? css.chartItemDimmed : undefined].filter(Boolean).join(' ')
  }
  const handleSelectKey = (event: ReactKeyboardEvent<Element>, label: string, valueStr?: string): boolean => {
    if (!selectable || onToggleItem === undefined) return false
    if (event.key !== 'Enter' && event.key !== ' ') return false
    event.preventDefault()
    onToggleItem(label, valueStr)
    return true
  }
  useT()
  const { tip, show, showForElement, hide } = useChartTip()
  const grouped = chart.series !== undefined ? chart.series.slice(0, GENUI_LIMITS.maxPlotSeries) : undefined
  const isGrouped = grouped !== undefined && grouped.length > 0
  const data = chart.data.slice(0, GENUI_LIMITS.maxChartPoints)
  const aligned = isGrouped ? alignChartSeries(grouped) : undefined
  const labels = aligned?.labels ?? data.map(d => d.label)
  const seriesValues = isGrouped
    ? aligned!.values
    : [data.map(d => Number(d.value) || 0)]
  const colors = seriesValues.map((_values, si) =>
    seriesColor(si, seriesValues.length, isGrouped ? grouped[si]?.color : undefined, chart.palette) ?? 'var(--dsw-alias-state-business-primary, #4f8ef7)')
  const flat = seriesValues.flatMap(values => values.filter((value): value is number => value !== null))
  const showValues = labels.length <= 12
  const stacked = chart.stacked === true && isGrouped
  const categoryTotals = labels.map((_l, i) => seriesValues.reduce((sum, values) => sum + Math.max(0, values[i] ?? 0), 0))
  const categoryFractionDigits = labels.map((_label, i) => Math.max(...seriesValues.map(values => fractionDigits(values[i] ?? 0)), 0))
  const positiveMax = stacked ? Math.max(...categoryTotals, 0) : Math.max(...flat, 0)

  const chartUid = useId().replace(/:/g, '')
  const summaryId = `genui-bars-summary-${chartUid}`
  const focusableCount = isGrouped
    ? labels.reduce((acc, _l, i) => acc + seriesValues.reduce((s, values) => s + (values[i] === null || values[i] === undefined ? 0 : 1), 0), 0)
    : labels.length
  const [activeIdx, setActiveIdx] = useState(0)
  const itemId = useCallback((idx: number) => `genui-bars-item-${chartUid}-${idx}`, [chartUid])
  const roving = useRovingTabIndex({
    count: focusableCount,
    activeIndex: activeIdx,
    onSelect: setActiveIdx,
    orientation: 'both',
    getItemId: itemId,
  })
  const summaryItems = useMemo(() => labels.map((label, i) => ({
    label,
    value: isGrouped
      ? grouped.map((g, si) => `${g.label}: ${seriesValues[si]?.[i] ?? '—'}`).join(', ')
      : String(data[i]?.value ?? ''),
  })), [labels, isGrouped, grouped, seriesValues, data])
  let itemIdx = 0

  // Horizontal: label column + one track per series. The axis is always
  // 0..max (a horizontal track has no zero line to cross).
  if (chart.horizontal === true) {
    const scale = Math.max(positiveMax, 1)
    const hSummary = tr('block.chart.barsAria', { count: labels.length })
    const legend = isGrouped
      ? (
        <div className={css.chartLegend}>
          {grouped.map((entry, si) => (
            <span key={si} className={css.legendItem}>
              <span className={css.legendSwatch} style={{ background: colors[si] }} />
              {renderInline(entry.label)}
            </span>
          ))}
        </div>
      )
      : null
    return (
      <div className={css.chart} data-genui-chart="bars" role="group" aria-label={hSummary} aria-describedby={summaryId} onMouseLeave={hide}>
        <div className={css.hbars}>
          {labels.map((label, i) => (
            <div key={i} className={css.hbarRow}>
              <span className={css.hbarLabel} title={label}>{renderInline(label)}</span>
              <div className={css.hbarTracks}>
                {stacked
                  ? (
                    <div className={css.hbarTrack} title={`${label}: ${formatChartValue(categoryTotals[i] ?? 0, categoryFractionDigits[i] ?? 0)}`}>
                      {seriesValues.map((values, si) => {
                        if (values[i] === null) return null
                        const idx = itemIdx++
                        const v = Math.max(0, values[i] ?? 0)
                        const total = categoryTotals[i] ?? 0
                        const width = total === 0 ? 0 : (v / total) * Math.max(0, Math.min(100, (total / scale) * 100))
                        const rows: TipRow[] = [[grouped[si]!.label, String(v)], [tr('block.total'), formatChartValue(total, categoryFractionDigits[i] ?? 0)]]
                        return (
                          <div
                            key={si}
                            id={itemId(idx)}
                            role="graphics-symbol img"
                            tabIndex={roving.getTabIndex(idx)}
                            className={itemSelectionClass(css.hbarSeg, label)}
                            data-genui-chart-item=""
                            data-selected={selected === label ? 'true' : undefined}
                            aria-pressed={selectable ? selected === label : undefined}
                            aria-label={`${label}, ${grouped[si]!.label}: ${v}`}
                            style={{ width: `${width}%`, background: colors[si] }}
                            onClick={selectable ? () => onToggleItem?.(label, String(v)) : undefined}
                            onMouseEnter={event => show(event, rows)}
                            onMouseMove={event => show(event, rows)}
                            onFocus={event => { setActiveIdx(idx); showForElement(event.currentTarget, rows) }}
                            onBlur={hide}
                            onKeyDown={event => { if (event.key === 'Escape') { hide(); return } if (handleSelectKey(event, label, String(v))) return; roving.onKeyDown(event) }}
                          />
                        )
                      })}
                    </div>
                  )
                  : seriesValues.map((values, si) => {
                    if (values[i] === null) return <div key={si} className={css.hbarTrack} />
                    const idx = itemIdx++
                    const v = values[i] ?? 0
                    const width = Math.max(0, Math.min(100, (Math.max(0, v) / scale) * 100))
                    const rows: TipRow[] = isGrouped ? [[grouped[si]!.label, String(v)], [tr('block.total'), formatChartValue(categoryTotals[i] ?? 0, categoryFractionDigits[i] ?? 0)]] : [[label, String(v)]]
                    return (
                      <div key={si} className={css.hbarTrack}>
                        <div
                          id={itemId(idx)}
                          role="graphics-symbol img"
                          tabIndex={roving.getTabIndex(idx)}
                          className={itemSelectionClass(css.hbarFill, label)}
                          data-genui-chart-item=""
                          data-selected={selected === label ? 'true' : undefined}
                          aria-pressed={selectable ? selected === label : undefined}
                          aria-label={isGrouped ? `${label}, ${grouped[si]!.label}: ${v}` : `${label}: ${v}`}
                          style={{ width: `${width}%`, background: colors[si] }}
                          onClick={selectable ? () => onToggleItem?.(label, String(v)) : undefined}
                          onMouseEnter={event => show(event, rows)}
                          onMouseMove={event => show(event, rows)}
                          onFocus={event => { setActiveIdx(idx); showForElement(event.currentTarget, rows) }}
                          onBlur={hide}
                          onKeyDown={event => { if (event.key === 'Escape') { hide(); return } if (handleSelectKey(event, label, String(v))) return; roving.onKeyDown(event) }}
                        />
                      </div>
                    )
                  })}
              </div>
              {showValues && (
                <span className={css.hbarValue}>
                  {isGrouped ? formatChartValue(categoryTotals[i] ?? 0, categoryFractionDigits[i] ?? 0) : String(data[i]?.value ?? '')}
                </span>
              )}
            </div>
          ))}
        </div>
        {legend}
        <ChartTip tip={tip} />
        <ChartDataSummary id={summaryId} items={summaryItems} />
      </div>
    )
  }

  // Vertical: grouped bars clamp negatives (the flex layout stacks upward), so
  // the axis starts at zero for that shape; single-series bars render against
  // a true zero line and draw negatives downward.
  const ticks = niceTicks(isGrouped ? 0 : Math.min(...flat, 0), positiveMax, 4)
  const lo = ticks[0]!
  const hi = ticks[ticks.length - 1]!
  const span = hi - lo || 1
  const pct = (v: number): number => ((v - lo) / span) * 100
  const zero = pct(0)
  const summary = tr('block.chart.barsSummary', { count: labels.length, max: formatTick(Math.max(...flat, 0)) })
  return (
    <div className={css.chart} data-genui-chart="bars" role="group" aria-label={summary} aria-describedby={summaryId} onMouseLeave={hide}>
      <ChartTip tip={tip} />
      <div className={css.chartBody}>
        <YAxis ticks={ticks} lo={lo} span={span} />
        <div className={css.chartPlot}>
          {ticks.map(t => (
            <span key={t} className={t === 0 ? css.baseline : css.gridline} style={{ bottom: `${pct(t)}%` }} />
          ))}
          {labels.map((label, i) => (
            <div key={i} className={css.barCol}>
              {stacked
                ? (
                  <>
                    {showValues && (
                      <span className={css.barValue} style={{ bottom: `calc(${pct(categoryTotals[i] ?? 0)}% + 4px)` }}>
                        {formatChartValue(categoryTotals[i] ?? 0, categoryFractionDigits[i] ?? 0)}
                      </span>
                    )}
                    <div className={css.stack} style={{ height: `${Math.max(0, pct(categoryTotals[i] ?? 0))}%` }}>
                      {grouped.map((entry, si) => {
                        const raw = seriesValues[si]?.[i]
                        if (raw === null || raw === undefined) return null
                        const idx = itemIdx++
                        const v = Math.max(0, raw)
                        const total = categoryTotals[i] ?? 0
                        const segHeight = total === 0 ? 0 : (v / total) * pct(total)
                        const rows: TipRow[] = [[entry.label, String(raw)], [tr('block.total'), formatChartValue(total, categoryFractionDigits[i] ?? 0)]]
                        return (
                          <div
                            key={si}
                            id={itemId(idx)}
                            role="graphics-symbol img"
                            tabIndex={roving.getTabIndex(idx)}
                            className={itemSelectionClass(css.stackSeg, label)}
                            data-genui-chart-item=""
                            data-selected={selected === label ? 'true' : undefined}
                            aria-pressed={selectable ? selected === label : undefined}
                            aria-label={`${label}, ${entry.label}: ${raw}`}
                            style={{ height: total === 0 ? '0%' : `${(v / total) * 100}%`, background: colors[si] }}
                            onClick={selectable ? () => onToggleItem?.(label, String(raw)) : undefined}
                            onMouseEnter={event => show(event, rows)}
                            onMouseMove={event => show(event, rows)}
                            onFocus={event => { setActiveIdx(idx); showForElement(event.currentTarget, rows) }}
                            onBlur={hide}
                            onKeyDown={event => { if (event.key === 'Escape') { hide(); return } if (handleSelectKey(event, label, String(raw))) return; roving.onKeyDown(event) }}
                          >
                            {segHeight >= 11 && <span className={css.stackValue}>{raw}</span>}
                          </div>
                        )
                      })}
                    </div>
                  </>
                )
                : isGrouped
                ? (
                  <div className={css.groupedBars}>
                    {grouped.map((entry, si) => {
                      const value = seriesValues[si]?.[i]
                      if (value === null || value === undefined) return <div key={si} className={css.groupedBar} />
                      const idx = itemIdx++
                      const v = value
                      const rows: TipRow[] = [[entry.label, String(value)], [tr('block.total'), formatChartValue(categoryTotals[i] ?? 0, categoryFractionDigits[i] ?? 0)]]
                      return (
                        <div key={si} className={css.groupedBar}>
                          {showValues && <span className={css.groupValue}>{String(value)}</span>}
                          <div
                            id={itemId(idx)}
                            role="graphics-symbol img"
                            tabIndex={roving.getTabIndex(idx)}
                            className={itemSelectionClass(css.groupedFill, label)}
                            data-genui-chart-item=""
                            data-selected={selected === label ? 'true' : undefined}
                            aria-pressed={selectable ? selected === label : undefined}
                            aria-label={`${label}, ${entry.label}: ${value}`}
                            style={{
                              height: `${Math.max(0, pct(Math.max(0, v)))}%`,
                              background: colors[si],
                            }}
                            onClick={selectable ? () => onToggleItem?.(label, String(value)) : undefined}
                            onMouseEnter={event => show(event, rows)}
                            onMouseMove={event => show(event, rows)}
                            onFocus={event => { setActiveIdx(idx); showForElement(event.currentTarget, rows) }}
                            onBlur={hide}
                            onKeyDown={event => { if (event.key === 'Escape') { hide(); return } if (handleSelectKey(event, label, String(value))) return; roving.onKeyDown(event) }}
                          />
                        </div>
                      )
                    })}
                  </div>
                )
                : (() => {
                  const idx = itemIdx++
                  const v = seriesValues[0]![i] ?? 0
                  const top = Math.max(pct(v), zero)
                  const bottom = Math.min(pct(v), zero)
                  const valStr = String(data[i]?.value ?? '')
                  const rows: TipRow[] = [[label, valStr]]
                  return (
                    <>
                      {showValues && (
                        <span className={css.barValue} style={{ bottom: `calc(${top}% + 4px)` }}>{valStr}</span>
                      )}
                      <div
                        id={itemId(idx)}
                        role="graphics-symbol img"
                        tabIndex={roving.getTabIndex(idx)}
                        className={itemSelectionClass(css.barFill, label)}
                        data-genui-chart-item=""
                        data-selected={selected === label ? 'true' : undefined}
                        aria-pressed={selectable ? selected === label : undefined}
                        aria-label={`${label}: ${valStr}`}
                        style={{
                          bottom: `${bottom}%`,
                          height: `${Math.max(top - bottom, 0.6)}%`,
                          ...(v < 0 ? { borderRadius: '0 0 5px 5px' } : {}),
                          ...(data[i]?.color !== undefined ? { background: data[i]!.color } : {}),
                        }}
                        onClick={selectable ? () => onToggleItem?.(label, valStr) : undefined}
                        onMouseEnter={event => show(event, rows)}
                        onMouseMove={event => show(event, rows)}
                        onFocus={event => { setActiveIdx(idx); showForElement(event.currentTarget, rows) }}
                        onBlur={hide}
                        onKeyDown={event => { if (event.key === 'Escape') { hide(); return } if (handleSelectKey(event, label, valStr)) return; roving.onKeyDown(event) }}
                      />
                    </>
                  )
                })()}
            </div>
          ))}
        </div>
      </div>
      <div className={css.chartLabels}>
        {labels.map((label, i) => <span key={`${label}-${i}`} className={css.barLabel}>{renderInline(label)}</span>)}
      </div>
      {isGrouped && (
        <div className={css.chartLegend}>
          {grouped.map((entry, si) => (
            <span key={si} className={css.legendItem}>
              <span className={css.legendSwatch} style={{ background: colors[si] }} />
              {renderInline(entry.label)}
            </span>
          ))}
        </div>
      )}
      <ChartDataSummary id={summaryId} items={summaryItems} />
    </div>
  )
})

/** Line: responsive polyline with an area wash, nice y ticks and sampled x
 *  labels drawn in SVG at their real size. */
export const LineChartNode = memo(function LineChartNode({ chart, selected = '', selectable = false, onToggleItem }: {
  chart: GenuiChart
  selected?: string | undefined
  selectable?: boolean | undefined
  onToggleItem?: ((label: string, value?: string) => void) | undefined
}) {
  useT()
  const [ref, measured] = useMeasuredWidth()
  const { tip, show, showForElement, hide } = useChartTip()
  const [activeCol, setActiveCol] = useState<number | null>(null)
  const gradientId = `genui-line-${useId().replace(/:/g, '')}`
  const grouped = chart.series !== undefined && chart.series.length > 0
    ? chart.series.slice(0, GENUI_LIMITS.maxPlotSeries)
    : undefined
  const data = chart.data.slice(0, GENUI_LIMITS.maxChartPoints)
  const aligned = grouped !== undefined ? alignChartSeries(grouped) : undefined
  const labels = aligned?.labels ?? data.map(d => d.label)
  const seriesValues = grouped !== undefined
    ? aligned!.values
    : [data.map(d => Number(d.value) || 0)]
  const colors = seriesValues.map((_values, si) =>
    seriesColor(si, seriesValues.length, grouped !== undefined ? grouped[si]?.color : undefined, chart.palette) ?? 'var(--dsl-g-accent)')
  const multi = seriesValues.length > 1
  const flat = seriesValues.flatMap(values => values.filter((value): value is number => value !== null))
  const pointCount = Math.max(...seriesValues.map(values => values.length), 0)
  const W = Math.max(measured, 260)
  const H = 176
  const padL = 44
  const padR = 12
  const padT = 14
  const padB = 26
  const ticks = niceTicks(Math.min(...flat, 0), Math.max(...flat, 0), 4)
  const lo = ticks[0]!
  const hi = ticks[ticks.length - 1]!
  const span = hi - lo || 1
  const innerW = W - padL - padR
  const innerH = H - padT - padB
  const x = (i: number): number => padL + (pointCount <= 1 ? innerW / 2 : (i / (pointCount - 1)) * innerW)
  const y = (v: number): number => padT + (1 - (v - lo) / span) * innerH
  const paths = seriesValues.map(values => {
    let path = ''
    let connected = false
    values.forEach((value, index) => {
      if (value === null) {
        connected = false
        return
      }
      path += `${connected ? ' L' : 'M'} ${x(index).toFixed(1)} ${y(value).toFixed(1)}`
      connected = true
    })
    return path
  })
  const area = !multi && pointCount > 1 && seriesValues[0]!.every(value => value !== null)
    ? `${paths[0]} L ${x(pointCount - 1).toFixed(1)} ${y(lo).toFixed(1)} L ${x(0).toFixed(1)} ${y(lo).toFixed(1)} Z`
    : null
  // Keep x labels readable: at most one per ~64px of plot width.
  const labelStep = Math.max(1, Math.ceil(pointCount / Math.max(1, Math.floor(innerW / 64))))
  const summary = tr(multi ? 'block.chart.lineSeries' : 'block.chart.linePoints', {
    count: multi ? seriesValues.length : pointCount,
    min: formatTick(Math.min(...flat, 0)),
    max: formatTick(Math.max(...flat, 0)),
  })
  const columnRows = (i: number): TipRow[] => {
    if (!multi) {
      const v = seriesValues[0]?.[i]
      return v === null || v === undefined ? [] : [[labels[i] ?? '', String(v)]]
    }
    const entries: TipRow[] = []
    for (let si = 0; si < seriesValues.length; si++) {
      const v = seriesValues[si]?.[i]
      if (v !== null && v !== undefined) entries.push([grouped![si]!.label, String(v)])
    }
    if (entries.length > 0) entries.push([tr('block.chart.node'), labels[i] ?? ''])
    return entries
  }
  const handleLeave = (): void => {
    setActiveCol(null)
    hide()
  }
  const summaryId = `${gradientId}-summary`
  const dotCount = seriesValues.reduce((acc, values) => acc + values.filter(v => v !== null).length, 0)
  const [activeDot, setActiveDot] = useState(0)
  const dotId = useCallback((idx: number) => `${gradientId}-dot-${idx}`, [gradientId])
  const roving = useRovingTabIndex({
    count: dotCount,
    activeIndex: activeDot,
    onSelect: setActiveDot,
    orientation: 'both',
    getItemId: dotId,
  })
  const summaryItems = useMemo(() => labels.map((label, i) => ({
    label,
    value: multi
      ? grouped!.map((g, si) => `${g.label}: ${seriesValues[si]?.[i] ?? '—'}`).join(', ')
      : String(seriesValues[0]?.[i] ?? ''),
  })), [labels, multi, grouped, seriesValues])
  let dotIdx = 0
  return (
    <div className={css.lineChart} data-genui-chart="line" data-genui-line ref={ref} role="group" aria-label={summary} aria-describedby={summaryId} onMouseLeave={handleLeave}>
      <ChartTip tip={tip} />
      <svg width="100%" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none">
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--dsl-g-accent)" stopOpacity="0.22" />
            <stop offset="100%" stopColor="var(--dsl-g-accent)" stopOpacity="0.02" />
          </linearGradient>
        </defs>
        {ticks.map((t, i) => {
          const ty = y(t)
          return (
            <g key={t}>
              <line x1={padL} x2={W - padR} y1={ty} y2={ty} className={i === 0 ? css.lineGridAxis : css.lineGrid} />
              <text x={padL - 8} y={ty + 4} textAnchor="end" className={css.lineTick}>{formatTick(t)}</text>
            </g>
          )
        })}
        {area !== null && <path d={area} fill={`url(#${gradientId})`} />}
        {activeCol !== null && (
          <line x1={x(activeCol)} x2={x(activeCol)} y1={padT} y2={H - padB} className={css.lineGuide} />
        )}
        {paths.map((d, si) => <path key={si} d={d} className={css.linePath} style={{ stroke: colors[si] }} />)}
        {Array.from({ length: pointCount }, (_unused, i) => {
          const rows = columnRows(i)
          if (rows.length === 0) return null
          const leftX = pointCount <= 1 ? padL : i === 0 ? padL : (x(i - 1) + x(i)) / 2
          const rightX = pointCount <= 1 ? W - padR : i === pointCount - 1 ? W - padR : (x(i) + x(i + 1)) / 2
          return (
            <rect
              key={`hit-${i}`}
              x={leftX}
              y={padT}
              width={Math.max(1, rightX - leftX)}
              height={innerH}
              fill="transparent"
              data-genui-line-hit={i}
              onMouseEnter={event => { setActiveCol(i); show(event, rows) }}
              onMouseMove={event => { setActiveCol(i); show(event, rows) }}
            />
          )
        })}
        {seriesValues.map((values, si) => values.map((v, i) => {
          if (v === null) return null
          const idx = dotIdx++
          const rows = columnRows(i)
          const label = labels[i] ?? ''
          const isSel = selected !== '' && selected === label
          const isDim = selected !== '' && selected !== label
          const isActive = activeCol === i || isSel
          return (
            <circle
              key={`${si}-${i}`}
              id={dotId(idx)}
              role="graphics-symbol img"
              tabIndex={roving.getTabIndex(idx)}
              cx={x(i)}
              cy={y(v)}
              r={isActive ? (multi ? 4.5 : 5) : (multi ? 3 : 3.5)}
              className={[css.lineDot, selectable ? css.chartItemSelectable : undefined, isSel ? css.chartItemSelected : undefined, isDim ? css.chartItemDimmed : undefined].filter(Boolean).join(' ')}
              data-genui-chart-item=""
              data-selected={isSel ? 'true' : undefined}
              aria-pressed={selectable ? isSel : undefined}
              aria-label={multi ? `${grouped![si]!.label}, ${label}: ${v}` : `${label}: ${v}`}
              style={{ fill: colors[si] }}
              onClick={selectable ? () => onToggleItem?.(label, String(v)) : undefined}
              onMouseEnter={event => { setActiveCol(i); show(event, rows) }}
              onMouseMove={event => { setActiveCol(i); show(event, rows) }}
              onFocus={event => { setActiveDot(idx); setActiveCol(i); showForElement(event.currentTarget, rows) }}
              onBlur={handleLeave}
              onKeyDown={event => {
                if (event.key === 'Escape') { hide(); return }
                if (selectable && (event.key === 'Enter' || event.key === ' ')) {
                  event.preventDefault()
                  onToggleItem?.(label, String(v))
                  return
                }
                roving.onKeyDown(event)
              }}
            />
          )
        }))}
        {labels.map((label, i) => (
          i % labelStep === 0
            ? <text key={`l-${i}`} x={x(i)} y={H - 8} textAnchor="middle" className={css.lineLabel}>{label}</text>
            : null
        ))}
      </svg>
      {multi && (
        <div className={css.chartLegend}>
          {grouped!.map((entry, si) => (
            <span key={si} className={css.legendItem}>
              <span className={css.legendSwatch} style={{ background: colors[si] }} />
              {renderInline(entry.label)}
            </span>
          ))}
        </div>
      )}
      <ChartDataSummary id={summaryId} items={summaryItems} />
    </div>
  )
})

/** Donut: share of total with a center total and a legend that shows each
 *  slice's value AND percentage (the old legend was unstyled text). */
export const DonutNode = memo(function DonutNode({ chart, selected = '', selectable = false, onToggleItem }: {
  chart: GenuiChart
  selected?: string | undefined
  selectable?: boolean | undefined
  onToggleItem?: ((label: string, value?: string) => void) | undefined
}) {
  useT()
  const { tip, show, showForElement, hide } = useChartTip()
  const data = chart.data.slice(0, GENUI_LIMITS.maxChartPoints)
  const clamped = data.map(d => ({ ...d, v: Math.max(0, Number(d.value) || 0) }))
  const total = clamped.reduce((s, d) => s + d.v, 0) || 1
  // Center total: 1 decimal for fractional sums — a share-of-total figure
  // like 3.3/9.9 used to print the raw float as 6.6000000000000005.
  const totalText = total >= 1000
    ? `${Math.round(total / 100) / 10}k`
    : Number.isInteger(total) ? String(total) : total.toFixed(1)
  const R = 62
  const STROKE = 18
  const SIZE = 160
  const C = 2 * Math.PI * R
  let offset = 0
  const donutUid = useId().replace(/:/g, '')
  const summaryId = `genui-donut-summary-${donutUid}`
  const summary = tr('block.chart.donutSummary', { count: clamped.length, total: totalText })
  const [activeSlice, setActiveSlice] = useState(0)
  const sliceId = useCallback((idx: number) => `genui-donut-slice-${donutUid}-${idx}`, [donutUid])
  const roving = useRovingTabIndex({
    count: clamped.length,
    activeIndex: activeSlice,
    onSelect: setActiveSlice,
    orientation: 'both',
    getItemId: sliceId,
  })
  const summaryItems = useMemo(() => clamped.map(d => ({
    label: d.label,
    value: `${String(d.value)} (${(d.v / total * 100).toFixed(1)}%)`,
  })), [clamped, total])
  return (
    <div className={css.donut} data-genui-chart="donut" data-genui-donut role="group" aria-label={summary} aria-describedby={summaryId} onMouseLeave={hide}>
      <ChartTip tip={tip} />
      <svg width={SIZE} height={SIZE} viewBox={`0 0 ${SIZE} ${SIZE}`}>
        <circle cx={SIZE / 2} cy={SIZE / 2} r={R} fill="none" strokeWidth={STROKE} className={css.donutTrack} />
        {clamped.map((d, i) => {
          const frac = d.v / total
          const len = frac * C
          const isSel = selected !== '' && selected === d.label
          const isDim = selected !== '' && selected !== d.label
          const rows: TipRow[] = [[d.label, `${String(d.value)} · ${(frac * 100).toFixed(1)}%`]]
          const el = (
            <circle
              key={i}
              id={sliceId(i)}
              role="graphics-symbol img"
              tabIndex={roving.getTabIndex(i)}
              cx={SIZE / 2}
              cy={SIZE / 2}
              r={R}
              fill="none"
              strokeWidth={isSel ? STROKE + 2 : STROKE}
              className={[css.donutSeg, selectable ? css.chartItemSelectable : undefined, isDim ? css.chartItemDimmed : undefined].filter(Boolean).join(' ')}
              data-genui-chart-item=""
              data-selected={isSel ? 'true' : undefined}
              aria-pressed={selectable ? isSel : undefined}
              aria-label={`${d.label}: ${String(d.value)} (${(frac * 100).toFixed(1)}%)`}
              style={{ stroke: seriesColor(i, data.length, d.color, chart.palette) ?? 'var(--dsw-alias-state-business-primary, #4f8ef7)' }}
              strokeDasharray={`${len} ${C - len}`}
              strokeDashoffset={-offset}
              transform={`rotate(-90 ${SIZE / 2} ${SIZE / 2})`}
              onClick={selectable ? () => onToggleItem?.(d.label, String(d.value)) : undefined}
              onMouseEnter={event => show(event, rows)}
              onMouseMove={event => show(event, rows)}
              onFocus={event => { setActiveSlice(i); showForElement(event.currentTarget, rows) }}
              onBlur={hide}
              onKeyDown={event => {
                if (event.key === 'Escape') { hide(); return }
                if (selectable && (event.key === 'Enter' || event.key === ' ')) {
                  event.preventDefault()
                  onToggleItem?.(d.label, String(d.value))
                  return
                }
                roving.onKeyDown(event)
              }}
            />
          )
          offset += len
          return el
        })}
        <text x={SIZE / 2} y={SIZE / 2 - 2} textAnchor="middle" className={css.donutTotal}>{totalText}</text>
        <text x={SIZE / 2} y={SIZE / 2 + 16} textAnchor="middle" className={css.donutTotalLabel}>{tr('block.total')}</text>
      </svg>
      <div className={css.donutLegend}>
        {clamped.map((d, i) => (
          <span key={i} className={css.legendItem}>
            <span className={css.legendSwatch} style={{ background: seriesColor(i, data.length, d.color, chart.palette) ?? 'var(--dsw-alias-state-business-primary, #4f8ef7)' }} />
            <span>{renderInline(d.label)}</span>
            <span className={css.donutPct}>{String(d.value)} · {(d.v / total * 100).toFixed(1)}%</span>
          </span>
        ))}
      </div>
      <ChartDataSummary id={summaryId} items={summaryItems} />
    </div>
  )
})
