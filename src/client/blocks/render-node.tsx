/**
 * The recursive render dispatcher: maps the white-listed GenuiNode union to
 * concrete components. Leaf cases render inline; compound families live in
 * the sibling block modules. Depth-guarded against pathological specs.
 * @module @changfenhuang/dsh-genui/client/blocks/render-node
 */
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState, type CSSProperties } from 'react'
import css from '../GenuiBlock.module.css'
import { GENUI_LIMITS } from '../genui-runtime/index.ts'
import { renderInline } from '../inline.ts'
import { evaluateWhen } from '../conditions.ts'
import { classifyLinkTarget } from '../file-link.ts'
import { FileLink } from '../file-link-context.tsx'
import { t } from '../i18n/index.ts'
import type { GenuiList, GenuiNode, GenuiTable } from '../spec.ts'
import type { AnswersState, GenuiBlockProps } from './state.ts'
import { AudioNode, avatarColor, ClickFeedbackButton, VideoNode } from './basic.tsx'
import { ChartNode, TableNode } from './charts.tsx'
import {
  InputNode, RadioNode, SelectNode, SliderNode, SubmitNode, SwitchNode, TextareaNode,
} from './forms.tsx'
import { CheckboxNode } from './checkbox.tsx'
import {
  AccordionNode, BreadcrumbNode, CalloutNode, CodeNode, CopyNode, DiffNode, FileTreeNode, JsonNode, KeyValueNode,
  MermaidNode, PlotNode, QuizNode, Scene3DNode, StepsNode, TabsNode, TimelineNode,
} from './advanced.tsx'
import { DiagramNode } from './diagram/index.tsx'
import { ImageNode } from './image.tsx'
import { QrcodeNode } from './qrcode.tsx'
import { CarouselNode } from './carousel.tsx'
import { ImageGroupNode } from './image-group.tsx'
import { CompareNode } from './compare.tsx'
import { ChoicesNode } from './choices.tsx'
import { SvgNode } from './svg.tsx'
import { VisualNode } from './visual.tsx'
import { IconNode } from './icon.tsx'
import { MapNode } from './map.tsx'
import { BlocksNode } from './blocks.tsx'
import { EditorNode } from './editor.tsx'
import { EntityCardNode } from './entity-card.tsx'
import { PopoverNode } from './popover.tsx'
import { LinkedInPostNode, XPostNode } from './social-post.tsx'
import { DatePickerNode } from './date-picker.tsx'
import { SegmentedControlNode } from './segmented-control.tsx'
import { ScheduleNode } from './schedule.tsx'
import { GanttNode } from './gantt.tsx'

import { EChartNode } from '../EChartNode.tsx'

function isListItemNode(item: GenuiList['items'][number]): item is GenuiNode {
  return typeof item === 'object' && item !== null && 'type' in item
}

/**
 * Split a stat value into its numeric core and unit suffix so the unit can
 * render at half size on the same baseline (`99.96%` → `99.96` + `%`,
 * `6.8 GB` → `6.8` + `GB`). Values that do not start with a number are left
 * whole.
 */
function splitStatValue(value: string): {
  num: string
  unit: string
  /** Parsed number when the numeric core is a plain decimal (for count-up). */
  numeric: number | undefined
  /** Decimal places to keep while animating. */
  decimals: number
} {
  const match = /^([+\-−]?[\d.,]+(?:[eE][+\-]?\d+)?)\s*(.*)$/.exec(value.trim())
  if (match === null || match[1] === undefined) return { num: value, unit: '', numeric: undefined, decimals: 0 }
  const raw = match[1]
  // A comma is a thousands separator only in the unambiguous grouped shape
  // (`1,234`, `1,632.80`). Anywhere else it is a decimal separator — ru/de/fr
  // write `1,6328` — and stripping it would silently multiply the metric by a
  // power of ten and drop the fraction. Such values are rendered verbatim
  // (numeric === undefined) instead of being reparsed and re-printed.
  const hasComma = /[,，]/.test(raw)
  const grouped = /^[+\-−]?\d{1,3}(?:[,，]\d{3})+(?:\.\d+)?$/.test(raw)
  const plain = grouped ? raw.replace(/[,，]/g, '') : raw
  const parsed = Number(plain)
  const numeric = (!hasComma || grouped) && Number.isFinite(parsed) && !/[eE]/.test(plain)
    ? parsed
    : undefined
  const decimals = plain.includes('.') ? (plain.split('.')[1] ?? '').length : 0
  return { num: raw, unit: match[2] ?? '', numeric, decimals: Math.min(decimals, 4) }
}

/**
 * Micro trend line for `stat.spark`: a 96×24 box stretched to the card width,
 * with an area wash under the line and a constant-size end dot (a zero-length
 * round-capped path with non-scaling stroke, so the stretched viewBox cannot
 * turn the dot into an ellipse).
 */
function Sparkline({ values }: { values: number[] }) {
  const W = 96
  const H = 24
  const pad = 2
  const min = Math.min(...values)
  const max = Math.max(...values)
  const span = max - min || 1
  const step = values.length <= 1 ? 0 : (W - pad * 2) / (values.length - 1)
  const coords = values.map((v, i) => [
    pad + i * step,
    H - pad - ((v - min) / span) * (H - pad * 2),
  ] as const)
  const points = coords.map(([px, py]) => `${px.toFixed(1)},${py.toFixed(1)}`).join(' ')
  const last = coords[coords.length - 1]!
  const area = `M ${pad},${H - pad} L ${points.split(' ').join(' L ')} L ${last[0].toFixed(1)},${H - pad} Z`
  return (
    <svg className={css.statSpark} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
      <path d={area} fill="var(--dsl-g-accent)" opacity="0.14" />
      <polyline
        points={points}
        fill="none"
        stroke="var(--dsl-g-accent)"
        strokeWidth="1.5"
        strokeLinejoin="round"
        strokeLinecap="round"
        vectorEffect="non-scaling-stroke"
      />
      <path
        d={`M ${last[0].toFixed(1)} ${last[1].toFixed(1)} L ${last[0].toFixed(1)} ${last[1].toFixed(1)}`}
        stroke="var(--dsl-g-accent)"
        strokeWidth={5}
        strokeLinecap="round"
        vectorEffect="non-scaling-stroke"
        fill="none"
      />
    </svg>
  )
}

/** Live value of a bound control (`node.filter` / `node.sortField`): the field id
 *  resolves against the block's shared field registry, so typing in an input
 *  re-renders every component bound to it. */
/**
 * Animate a metric from 0 to its target once on mount. Only used for values
 * that are pure numbers with an optional unit — counting up "v0.9.9" would be
 * nonsense, and prefers-reduced-motion turns it off entirely.
 */
function useCountUp(target: number, decimals: number, enabled: boolean): string {
  const [value, setValue] = useState(enabled ? 0 : target)
  useEffect(() => {
    if (!enabled) { setValue(target); return }
    const reduce = typeof window !== 'undefined'
      && typeof window.matchMedia === 'function'
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (reduce) { setValue(target); return }
    let raf = 0
    const start = performance.now()
    const duration = 720
    const tick = (now: number): void => {
      // Clamp both ends: performance.now() is monotonic in a browser, but a
      // suspended tab or a virtual clock can return a stamp before `start`, and
      // a negative t eased below zero (a metric briefly rendered -5.69%).
      const t = Math.min(1, Math.max(0, (now - start) / duration))
      const eased = 1 - Math.pow(1 - t, 3)
      setValue(target * eased)
      if (t < 1) raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [target, enabled])
  return value.toFixed(decimals)
}

/** Animated metric text: splits the value into number + unit and counts the
 *  number up once. A component (not a helper) so the hook has a stable owner —
 *  renderNode's switch must never call hooks conditionally. */
function AnimatedValue({ value, unitClass, animate = false }: {
  value: string
  unitClass?: string | undefined
  /** Only hero-scale numbers count up: a grid of eight stats all ticking at
   *  once reads as a gimmick, not as polish. */
  animate?: boolean | undefined
}) {
  const parts = splitStatValue(value)
  const target = parts.numeric
  const animated = useCountUp(target ?? 0, parts.decimals, animate && target !== undefined)
  return (
    <>
      {target === undefined ? renderInline(parts.num) : animated}
      {parts.unit !== '' && <span className={unitClass ?? css.statUnit}>{renderInline(parts.unit)}</span>}
    </>
  )
}

/** Plain text of a list item, for the local filter. */
function listItemText(item: GenuiList['items'][number]): string {
  if (typeof item === 'string') return item
  if (isListItemNode(item)) return ''
  return `${item.title} ${item.desc ?? ''}`
}

interface TableDetailContextValue {
  onAction: GenuiBlockProps['onAction'] | undefined
  answers: AnswersState | undefined
}

const TableDetailRenderContext = createContext<TableDetailContextValue>({
  onAction: undefined,
  answers: undefined,
})

function TableDetailContent({ items, detailIndex, depth, path }: {
  items: NonNullable<GenuiTable['details']>[number] & object[]
  detailIndex: number
  depth: number
  path: string
}) {
  const { onAction, answers } = useContext(TableDetailRenderContext)
  return (
    <>
      {items.map((child, i) => renderNode(child, i, onAction, depth + 1, answers, `${path}.details[${detailIndex}][${i}]`))}
    </>
  )
}

function TableWithDetails({ node, filterValue, sortValue, onAction, depth, answers, path }: {
  node: GenuiTable
  filterValue: string | undefined
  sortValue: string | undefined
  onAction: GenuiBlockProps['onAction'] | undefined
  depth: number
  answers: AnswersState | undefined
  path: string
}) {
  const renderDetail = useCallback(
    (items: NonNullable<GenuiTable['details']>[number] & object[], detailIndex: number) => (
      <TableDetailContent items={items} detailIndex={detailIndex} depth={depth} path={path} />
    ),
    [depth, path],
  )
  const ctxValue = useMemo(() => ({ onAction, answers }), [onAction, answers])
  return (
    <TableDetailRenderContext.Provider value={ctxValue}>
      <TableNode
        node={node}
        filterValue={filterValue}
        selection={boundField(answers, node.id)}
        setField={answers?.setField}
        setViewFocus={answers?.setViewFocus}
        sortValue={sortValue}
        renderDetail={renderDetail}
      />
    </TableDetailRenderContext.Provider>
  )
}

export function boundField(answers: AnswersState | undefined, id: string | undefined): string | undefined {
  if (id === undefined || answers === undefined) return undefined
  if (answers.hidden.has(id) || answers.secretFields.has(id)) return undefined
  if (!Object.hasOwn(answers.fields, id)) return undefined
  const value = answers.fields[id]
  return value === undefined || value === '' ? undefined : value
}

/** True when a container would paint a shell with no content in it. */
function showsNothing(node: GenuiNode): boolean {
  switch (node.type) {
    // `card` is NOT here: a childless card still has a title/eyebrow to render
    // (flat, without the shell) — see the card case below.
    case 'grid':
    case 'row':
    case 'col':
    case 'list':
      return node.items.length === 0
    case 'file-tree':
      return node.items.length === 0
    case 'table':
      return node.rows.length === 0
    case 'steps':
      return node.steps.length === 0
    case 'keyvalue':
      return node.pairs.length === 0
    case 'mermaid':
      return node.code.trim() === ''
    case 'diagram':
      return node.nodes.length === 0
    default:
      return false
  }
}

/**
 * Render a node, applying its layout gate first.
 *
 * `when` hides the node; `enableWhen` keeps it on screen but inert. The inert
 * wrapper covers the whole subtree with the HTML `inert` attribute plus
 * `pointer-events: none`, so every control inside it — including ones added
 * later — stops responding without each component having to know about the
 * gate. `disabledReason` says what unlocks it; a disabled control with no
 * explanation is a dead end.
 */
export function renderNode(
  node: GenuiNode,
  key: number,
  onAction: GenuiBlockProps['onAction'] | undefined,
  depth = 0,
  answers?: AnswersState,
  path = `items[${key}]`,
): ReactNode {
  const rendered = renderNodeBody(node, key, onAction, depth, answers, path)
  if (rendered === null || node.enableWhen === undefined) return rendered
  // Without block state the condition cannot be evaluated: stay enabled rather
  // than disable a control for a reason the renderer cannot see.
  if (answers === undefined || evaluateWhen(node.enableWhen, answers)) return rendered
  return (
    <div key={key} className={css.nodeGate} data-genui-gated="" aria-disabled="true" {...{ inert: '' }}>
      {rendered}
      <span className={css.nodeGateReason}>{renderInline(node.disabledReason ?? t('block.gateReason'), false)}</span>
    </div>
  )
}

/**
 * Render a node, applying its layout gate first.
 *
 * `when` hides the node; `enableWhen` keeps it on screen but inert. The inert
 * wrapper covers the whole subtree with the HTML `inert` attribute plus
 * `pointer-events: none`, so every control inside it — including ones added
 * later — stops responding without each component having to know about the
 * gate. `disabledReason` says what unlocks it; a disabled control with no
 * explanation is a dead end.
 */
function renderNodeBody(
  node: GenuiNode,
  key: number,
  onAction: GenuiBlockProps['onAction'] | undefined,
  depth = 0,
  answers?: AnswersState,
  // A structural occurrence, not node object identity: typed callers may reuse
  // one node (or container) in several positions. Match walkGenuiNodes paths.
  path = `items[${key}]`,
): ReactNode {
  // Empty containers are dropped whole. A `card` with no children used to
  // render its border + title with nothing inside, a table rendered a header row
  // over no body, and an empty `diagram`/`file-tree` drew a framed blank — all
  // of which read as "failed to load" rather than "nothing to show". The spec
  // still validates; only the paint is suppressed.
  if (showsNothing(node)) return null
  // Conditional visibility: a node carrying `when` renders only while the
  // condition holds. Without block state (export/panel) there is nothing to read,
  // so the node stays visible rather than silently dropping content.
  if (node.when !== undefined && answers !== undefined && !evaluateWhen(node.when, answers)) return null
  // Depth guard: a pathological spec must never recurse past the limit
  // (stack overflow / DOM explosion). The fence path already repairs specs
  // against the same limit; this also protects direct GenuiBlock use.
  if (depth > GENUI_LIMITS.maxDepth) return null

  switch (node.type) {
    case 'map': return <MapNode key={JSON.stringify([path, answers?.round ?? 0])} node={node} answers={answers} />
    case 'text': {
      const size = node.size ?? 'body'
      // `align` is canonical; legacy `center: true` maps to the center class.
      const alignClass = node.align === undefined ? (node.center ? ` ${css.center}` : '') : ` ${css[node.align] ?? ''}`
      return (
        <div
          key={key}
          className={`${css.text} ${css[size]}${alignClass}${node.mono === true ? ` ${css.textMono}` : ''}`}
          data-tone={node.tone}
        >
          {renderInline(node.content)}
        </div>
      )
    }
    case 'row': {
      return (
        <div
          key={key}
          className={css.row + (node.wrap ? ` ${css.wrap}` : '')
            + (node.justify === undefined || node.justify === 'start' ? '' : ` ${css[`justify${node.justify[0]!.toUpperCase()}${node.justify.slice(1)}`] ?? ''}`)}
        >
          {node.items.map((c, i) => renderNode(c, i, onAction, depth + 1, answers, `${path}.items[${i}]`))}
          {node.spacer && <div className={css.spacer} />}
        </div>
      )
    }
    case 'col': {
      return (
        <div
          key={key}
          className={css.col}
          style={{
            ...(node.gap !== undefined ? { gap: `${node.gap}px` } : {}),
            ...(node.width !== undefined ? { flex: `0 1 ${node.width}%`, width: `${node.width}%` } : {}),
          }}
        >
          {node.items.map((c, i) => renderNode(c, i, onAction, depth + 1, answers, `${path}.items[${i}]`))}
        </div>
      )
    }
    case 'grid': {
      const pairedStats = node.cols === 2 && node.items.every(item => item.type === 'stat' && (item.span ?? 1) === 1)
      return (
        <div
          key={key}
          className={css.grid}
          data-stat-pairs={pairedStats || undefined}
          style={{ gridTemplateColumns: `repeat(${Math.max(1, node.cols)}, minmax(0, 1fr))` }}
        >
          {/* `span` is the bento primitive: a child can occupy several columns,
              so one wide hero card can sit next to two narrow ones. */}
          {node.items.map((c, i) => {
            const child = renderNode(c, i, onAction, depth + 1, answers, `${path}.items[${i}]`)
            const span = typeof c === 'object' && c !== null && typeof (c as { span?: unknown }).span === 'number'
              ? Math.max(1, Math.min(12, (c as { span: number }).span))
              : 1
            return span > 1 ? <div key={i} className={css.gridSpan} style={{ gridColumn: `span ${span}` }}>{child}</div> : child
          })}
        </div>
      )
    }
    case 'card': {
      // No children: the shell is noise, but a title/eyebrow is real content (it
      // can carry inline math), so render the text flat instead of either boxing
      // it or dropping it.
      if (node.items.length === 0) {
        if (node.title === undefined && node.eyebrow === undefined) return null
        return (
          <div key={key} className={css.cardFlatText}>
            {node.eyebrow !== undefined && <div className={css.cardEyebrow}>{renderInline(node.eyebrow)}</div>}
            {node.title !== undefined && <div className={css.cardTitle}>{renderInline(node.title)}</div>}
          </div>
        )
      }
      const toneClass = node.tone === undefined ? '' : ` ${css[`card${node.tone[0]!.toUpperCase()}${node.tone.slice(1)}`] ?? ''}`
      // An explicit accent drives border + title + a very light wash; it is a
      // colour hint, not a layout change, so it composes with tone.
      // An accent card keeps its NEUTRAL surface: tinting the background with
      // 7% of a warm hue over a dark theme produced a muddy olive block that
      // read as a warning box. The hue now shows up only where it can stay
      // clean — a blended border and the title — which also keeps charts and
      // tables inside the card colour-neutral.
      const accentStyle = node.accent === undefined ? undefined : {
        borderColor: `color-mix(in srgb, ${node.accent} 18%, var(--dsl-g-border))`,
        '--dsl-card-accent': node.accent,
      } as CSSProperties
      return (
        <div
          key={key}
          className={`${css.card}${toneClass}${node.flat === true ? ` ${css.cardFlat}` : ''}`}
          data-genui-card=""
          style={accentStyle}
        >
          {node.eyebrow !== undefined && <div className={css.cardEyebrow}>{renderInline(node.eyebrow)}</div>}
          {node.title !== undefined && <div className={css.cardTitle}>{renderInline(node.title)}</div>}
          {node.items.map((c, i) => renderNode(c, i, onAction, depth + 1, answers, `${path}.items[${i}]`))}
        </div>
      )
    }
    case 'button': {
      const tone = node.tone ?? ''
      const cls = `${css.button} ${css[tone] || ''}` + (node.full ? ` ${css.full}` : '') + (node.small ? ` ${css.small}` : '')
      const action = node.action
      // A button without an action (or without an action provider) is a
      // display-only control: render it DISABLED so the affordance is honest
      // — clickable-looking dead buttons were the top complaint in the field.
      const interactive = action !== undefined && onAction !== undefined
      return (
        <ClickFeedbackButton
          key={key}
          className={cls}
          disabled={!interactive}
          onClick={interactive ? () => onAction(action, { type: 'button', label: node.label }) : undefined}
        >
          {node.icon !== undefined && <span aria-hidden>{node.icon} </span>}
          {renderInline(node.label, false)}
        </ClickFeedbackButton>
      )
    }
    case 'input': return <InputNode key={JSON.stringify([path, node.id, node.inputType ?? 'text'])} node={node} onAction={onAction} answers={answers} />
    case 'select': return <SelectNode key={JSON.stringify([path, node.id])} node={node} onAction={onAction} answers={answers} />
    case 'date-picker': return <DatePickerNode key={JSON.stringify([path, node.id, node.mode ?? 'single'])} node={node} answers={answers} />
    case 'segmented-control': return <SegmentedControlNode key={JSON.stringify([path, node.id])} node={node} onAction={onAction} answers={answers} />
    case 'checkbox': return <CheckboxNode key={key} node={node} onAction={onAction} answers={answers} />
    case 'link': {
      const target = classifyLinkTarget(node.href)
      if (target.type === 'external') {
        return <a key={key} className={css.link} href={target.href} target="_blank" rel="noopener noreferrer">{renderInline(node.label, false)}</a>
      }
      if (target.type === 'file') {
        return <FileLink key={key} path={target.file.path} label={node.label} {...(target.file.line === undefined ? {} : { line: target.file.line })}>{renderInline(node.label, false)}</FileLink>
      }
      return <span key={key} className={css.linkText}>{renderInline(node.label, false)}</span>
    }
    case 'carousel': return <CarouselNode key={key} node={node}>{
      node.items.slice(0, GENUI_LIMITS.maxCarouselItems).map((child, index) =>
        renderNode(child, index, onAction, depth + 1, answers, `${path}.items[${index}]`))
    }</CarouselNode>
    case 'image-group': return <ImageGroupNode key={key} node={node} />
    case 'editor': return <EditorNode key={JSON.stringify([path, node.id])} node={node} answers={answers} />
    case 'entity-card': return <EntityCardNode key={key} node={node} onAction={onAction} />
    case 'popover': return <PopoverNode key={key} node={node} />
    case 'x-post': return <XPostNode key={key} node={node} answers={answers} />
    case 'linkedin-post': return <LinkedInPostNode key={JSON.stringify([path, node.device ?? 'desktop'])} node={node} answers={answers} />
    case 'compare': return <CompareNode key={key} node={node} />
    case 'choices': return <ChoicesNode key={JSON.stringify([path, node.group, answers?.round ?? 0])} node={node} onAction={onAction} answers={answers} />
    case 'image': return <ImageNode key={`${key}:${node.src}`} node={node} />
    case 'qrcode': return <QrcodeNode key={`${key}:${node.content}:${node.scan?.message ?? ''}`} node={node} />
    case 'audio': return <AudioNode key={`${key}:${node.src}`} node={node} />
    case 'video': return <VideoNode key={`${key}:${node.src}`} node={node} />
    case 'badge': {
      const tone = node.tone ?? ''
      return (
        <span key={key} className={`${css.badge} ${css[tone] || ''}`}>
          {node.icon !== undefined && <span aria-hidden>{node.icon} </span>}
          <span className={css.badgeLabel}>{renderInline(node.label, false)}</span>
        </span>
      )
    }
    case 'hero': {
      const tone = node.tone ?? 'accent'
      const heroTone = css[`hero${tone[0]!.toUpperCase()}${tone.slice(1)}`] ?? ''
      const heroDown = node.delta !== undefined && node.delta.startsWith('-')
      return (
        <div key={key} className={`${css.hero} ${heroTone}`}>
          {node.label !== undefined && <span className={css.heroLabel}>{renderInline(node.label, false)}</span>}
          <div className={css.heroTop}>
            {node.value !== undefined && (
              <span className={css.heroValue}><AnimatedValue value={node.value} unitClass={css.heroUnit} animate /></span>
            )}
            {node.delta !== undefined && (
              <span className={`${css.statDelta} ${heroDown ? css.down : css.up}`}>{renderInline(node.delta)}</span>
            )}
            {node.spark !== undefined && <span className={css.heroSpark}><Sparkline values={node.spark} /></span>}
          </div>
          <span className={css.heroTitle}>{renderInline(node.title)}</span>
          {node.subtitle !== undefined && <span className={css.heroSubtitle}>{renderInline(node.subtitle)}</span>}
        </div>
      )
    }
    case 'stat': {
      const down = node.delta !== undefined && node.delta.startsWith('-')
      return (
        <div key={key} className={`${css.stat}${node.size === 'hero' ? ` ${css.statHero}` : ''}`}>
          <span className={css.statLabel}>{renderInline(node.label, false)}</span>
          <span className={css.statValue}>
            <AnimatedValue value={node.value} animate={node.size === 'hero'} />
          </span>
          {node.delta !== undefined && <span className={`${css.statDelta} ${down ? css.down : css.up}`}>{renderInline(node.delta)}</span>}
          {node.spark !== undefined && <Sparkline values={node.spark} />}
        </div>
      )
    }
    case 'progress': {
      const v = Math.max(0, Math.min(100, Number(node.value) || 0))
      if (node.variant === 'ring') {
        const R = 34
        const C = 2 * Math.PI * R
        const size = 92
        return (
          <div
            key={key}
            className={css.ring}
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={v}
            aria-label={node.label ?? node.valueLabel ?? undefined}
          >
            <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
              <circle cx={size / 2} cy={size / 2} r={R} fill="none" strokeWidth={9} className={css.ringTrack} />
              <circle
                cx={size / 2}
                cy={size / 2}
                r={R}
                fill="none"
                strokeWidth={9}
                strokeLinecap="round"
                className={css.ringFill}
                strokeDasharray={`${(v / 100) * C} ${C}`}
                transform={`rotate(-90 ${size / 2} ${size / 2})`}
              />
              <text x={size / 2} y={size / 2 + 5} textAnchor="middle" className={css.ringValue}>{v}%</text>
            </svg>
            {(node.label !== undefined || node.valueLabel !== undefined) && (
              <div className={css.ringMeta}>
                {node.label !== undefined && <span className={css.ringLabel}>{renderInline(node.label, false)}</span>}
                {node.valueLabel !== undefined && <span className={css.ringSub}>{renderInline(node.valueLabel)}</span>}
              </div>
            )}
          </div>
        )
      }
      return (
        <div
          key={key}
          className={css.progress}
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={v}
          aria-label={node.label ?? node.valueLabel ?? undefined}
        >
          {(node.label !== undefined || node.valueLabel !== undefined) && (
            <div className={css.progressRow}>
              <span>{renderInline(node.label ?? '')}</span>
              {node.valueLabel !== undefined && <span>{renderInline(node.valueLabel)}</span>}
            </div>
          )}
          <div className={css.track}>
            <div className={css.fill} style={{ width: `${v}%` }} />
            {node.target !== undefined && (
              <span className={css.targetMark} style={{ left: `${node.target}%` }} title={t('block.target', { value: node.target })} />
            )}
          </div>
        </div>
      )
    }
    case 'divider':
      // Labeled variant: a chapter break — hairline + meta label + hairline.
      if (node.label !== undefined && node.label !== '') {
        return (
          <div key={key} className={css.dividerLabeled}>
            <span className={css.dividerLabelText}>{renderInline(node.label)}</span>
          </div>
        )
      }
      return <hr key={key} className={css.divider} />
    case 'list': {
      const bound = boundField(answers, node.filter)?.toLowerCase()
      const all = node.items.slice(0, GENUI_LIMITS.maxListItems).map((item, index) => ({ item, index }))
      const items = bound === undefined
        ? all
        : all.filter(({ item }) => listItemText(item).toLowerCase().includes(bound))
      return (
        <div key={key} className={css.list}>
          {items.map(({ item, index }, i) => (
            <div key={i} className={css.li}>
              {isListItemNode(item)
                ? renderNode(item, i, onAction, depth + 1, answers, `${path}.items[${index}]`)
                : <><div className={css.liTitle}>{renderInline(typeof item === 'string' ? item : item.title)}</div>{typeof item !== 'string' && item.desc !== undefined && <div className={css.liDesc}>{renderInline(item.desc)}</div>}</>}
            </div>
          ))}
          {bound !== undefined && <span className={css.filterHint}>{t('block.filterMatch', { shown: items.length, total: all.length })}</span>}
        </div>
      )
    }
    case 'table': {
      const filterValue = boundField(answers, node.filter)
      const sortValue = boundField(answers, node.sortField)
      const hasDetails = node.details !== undefined
        && node.details.some(item => item !== null && item !== undefined && item.length > 0)
      if (!hasDetails) {
        return (
          <TableNode
            key={key}
            node={node}
            // Bound controls are resolved here: the table (and the chart below)
            // receive plain strings, so they stay presentational and the live
            // filtering never needs a model round trip.
            filterValue={filterValue}
            selection={boundField(answers, node.id)}
            setField={answers?.setField}
            setViewFocus={answers?.setViewFocus}
            sortValue={sortValue}
            renderDetail={undefined}
          />
        )
      }
      return (
        <TableWithDetails
          key={key}
          node={node}
          filterValue={filterValue}
          sortValue={sortValue}
          onAction={onAction}
          depth={depth}
          answers={answers}
          path={path}
        />
      )
    }
    case 'chart': return <ChartNode key={key} chart={node} filterValue={boundField(answers, node.filter)} answers={answers} />
    case 'tabs': return <TabsNode key={key} tabs={node} onAction={onAction} depth={depth + 1} answers={answers} path={path} />
    case 'avatar': {
      return (
        <div key={key} className={css.avatar} style={{ background: node.color ?? avatarColor(node.name) }}>
          {node.name.slice(0, 1).toUpperCase()}
        </div>
      )
    }
    case 'spacer': return <div key={key} className={css.spacer} />
    case 'icon': return <IconNode key={key} node={node} />
    case 'blocks': return <BlocksNode key={key} node={node} />
    case 'arrow': {
      const down = (node.dir ?? 'down') === 'down'
      const len = node.length ?? (down ? 26 : 32)
      return (
        <div
          key={key}
          className={css.arrow}
          data-dir={down ? 'down' : 'right'}
          data-genui-arrow
        >
          <svg
            width={down ? 14 : len}
            height={down ? len : 14}
            viewBox={down ? `0 0 14 ${len}` : `0 0 ${len} 14`}
            aria-hidden="true"
            focusable="false"
          >
            <path
              d={down
                ? `M7 1 V ${len - 7} M2.5 ${len - 8} L7 ${len - 2} L11.5 ${len - 8}`
                : `M1 7 H ${len - 7} M${len - 8} 2.5 L${len - 2} 7 L${len - 8} 11.5`}
              fill="none"
              stroke="currentColor"
              strokeWidth="1.4"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
          {node.label !== undefined && <span className={css.arrowLabel}>{renderInline(node.label)}</span>}
        </div>
      )
    }
    case 'plot': return <PlotNode key={key} plot={node} answers={answers} path={path} />
    case 'callout': return <CalloutNode key={key} node={node} />
    case 'steps': return <StepsNode key={key} steps={node} />
    case 'keyvalue': return <KeyValueNode key={key} node={node} />
    case 'diff': return <DiffNode key={key} node={node} />
    case 'json': return <JsonNode key={key} node={node} />
    case 'code': return <CodeNode key={key} node={node} />
    case 'radio': return <RadioNode key={JSON.stringify([path, node.group, answers?.round ?? 0])} node={node} onAction={onAction} answers={answers} />
    case 'submit': return <SubmitNode key={key} node={node} onAction={onAction} answers={answers} />
    case 'switch': return <SwitchNode key={node.id !== undefined ? JSON.stringify([path, node.id]) : key} node={node} onAction={onAction} answers={answers} />
    case 'slider': return <SliderNode key={JSON.stringify([path, node.id])} node={node} onAction={onAction} answers={answers} />
    case 'textarea': return <TextareaNode key={JSON.stringify([path, node.id])} node={node} onAction={onAction} answers={answers} />
    case 'accordion': return <AccordionNode key={key} node={node} onAction={onAction} depth={depth + 1} answers={answers} path={path} />
    case 'copy': return <CopyNode key={key} node={node} path={path} />
    case 'mermaid': return <MermaidNode key={key} node={node} />
    case 'svg': return <SvgNode key={key} node={node} />
    case 'visual': return <VisualNode key={key} node={node} onAction={onAction} answers={answers} />
    case 'scene3d': return <Scene3DNode key={key} node={node} />
    case 'timeline': return <TimelineNode key={key} node={node} />
    case 'schedule': return <ScheduleNode key={key} node={node} onAction={onAction} />
    case 'gantt': return <GanttNode key={key} node={node} onAction={onAction} />
    case 'file-tree': return <FileTreeNode key={key} node={node} />
    case 'breadcrumb': return <BreadcrumbNode key={key} node={node} />
    case 'quiz': return <QuizNode key={key} node={node} onAction={onAction} answers={answers} path={path} />
    case 'diagram': return <DiagramNode key={key} node={node} answers={answers} />

    case 'echart': return <EChartNode key={key} node={node} answers={answers} filterValue={boundField(answers, node.filter)} />
    default: return <div key={key} role="alert" data-genui-error>{t('err.unknownType', { type: String((node as { type: string }).type) })}</div>
  }
}

/* ---------------- v1.1 nodes ---------------- */
