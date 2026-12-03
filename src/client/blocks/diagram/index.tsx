/**
 * Editorial diagram renderer: `diagram` node → inline SVG. The browser-side
 * port of the diagram-design editorial design system — semantic tokens,
 * dotted-paper ground, orthogonal connectors, 4px grid, complexity budget,
 * zone grouping, legend strip — as a white-listed dsh-genui component.
 *
 * Layout is resolved by `resolveLayout`, routing by `routeEdge`, and every
 * value is sanitized by the guard before this component ever sees it.
 * @module @changfenhuang/dsh-genui/client/blocks/diagram
 */
import { renderInline } from '../../inline.ts'
import { useEffect, useMemo, useState, type KeyboardEvent } from 'react'
import css from '../../GenuiBlock.module.css'
import type { GenuiDiagram } from '../../spec.ts'
import type { AnswersState } from '../state.ts'
import { GENUI_LIMITS } from '../../genui-runtime/index.ts'
import { resolveLayout } from './layout.ts'
import { routeEdge, labelGeometry, edgeLabelMetrics, type Box } from './geometry.ts'
import { resolvePalette, nodeTreatment, edgeStroke, inkAt } from './theme.ts'
import { t, type GenuiTextKey } from '../../i18n/index.ts'

const FONT_SANS = "'Geist', -apple-system, 'Segoe UI', sans-serif"
const FONT_MONO = "'Geist Mono', ui-monospace, 'SF Mono', monospace"

/** Editorial constants (diagram-design §5–7). */
// Node height is driven by layout.ts (76px for CJK two-line labels).
const LEGEND_COL_W = 150
const LEGEND_ROW_H = 22
/** Legend labels resolve per call from the active dictionary: a frozen label
 *  kept printing LEGEND / Focal / Backend in the middle of a Chinese answer. */
const LEGEND_ITEMS: Array<{ key: GenuiTextKey; type: string | undefined }> = [
  { key: 'dgm.legend.focal', type: 'focal' },
  { key: 'dgm.legend.backend', type: 'backend' },
  { key: 'dgm.legend.store', type: 'store' },
  { key: 'dgm.legend.external', type: 'external' },
  { key: 'dgm.legend.optional', type: 'optional' },
  { key: 'dgm.legend.security', type: 'security' },
]

/**
 * Compute a deterministic parent map for tree-like kinds: the first edge
 * into each node is its parent (a stable convention the model can rely on).
 */
function buildParentMap(edges: Array<{ from: string; to: string }>): (id: string) => string | undefined {
  const parents = new Map<string, string>()
  for (const e of edges) {
    if (!parents.has(e.to)) parents.set(e.to, e.from)
  }
  return id => parents.get(id)
}

/** Render one node box + its text content (tag / name / sublabel). */
function charWidthPx(ch: string, fontSize: number): number {
  const code = ch.codePointAt(0) ?? 0
  if (code >= 0x2e80 && code <= 0x9fff || code >= 0xf900 && code <= 0xfaff || code >= 0xff00 && code <= 0xffef) {
    return fontSize * 1.05
  }
  return ch === ' ' ? fontSize * 0.35 : fontSize * 0.6
}

function wrapSvgText(text: string, maxPx: number, fontSize: number, maxLines: number): string[] {
  const lines: string[] = []
  let current = ''
  let width = 0
  for (const ch of Array.from(text)) {
    const cw = charWidthPx(ch, fontSize)
    if (width + cw > maxPx && current.length > 0) {
      lines.push(current.trimEnd())
      if (lines.length === maxLines) {
        const last = lines[maxLines - 1]!
        lines[maxLines - 1] = last.length > 1 ? `${last.slice(0, -1)}…` : '…'
        return lines
      }
      current = ch === ' ' ? '' : ch
      width = ch === ' ' ? 0 : cw
    } else {
      current += ch
      width += cw
    }
  }
  if (current.trim() !== '') lines.push(current.trim())
  return lines.length > 0 ? lines : ['']
}

function renderNodeBox(
  box: Box,
  label: string,
  sub: string | undefined,
  type: string | undefined,
  tag: string | undefined,
  selected: boolean,
  palette: ReturnType<typeof resolvePalette>,
): React.ReactNode {
  const treatment = nodeTreatment(type, palette)
  const cx = box.x + box.w / 2
  const innerW = Math.max(60, box.w - 22)
  const labelFontSize = 13
  const labelLineH = 17
  const labelLines = wrapSvgText(label, innerW, labelFontSize, 2)
  const subLines = sub !== undefined ? wrapSvgText(sub, innerW, 10.5, 1) : []
  const totalTextH = labelLines.length * labelLineH + (subLines.length > 0 ? 15 : 0)
  const topOffset = tag !== undefined ? 8 : 0
  const startY = box.y + topOffset + Math.max(18, (box.h - topOffset - totalTextH) / 2 + 12)
  const subY = startY + labelLines.length * labelLineH + 2
  const tagW = Math.min(54, Math.max(24, (tag ?? '').length * 7 + 8))
  return (
    <g>
      {/* Opaque host-matched mask so jump arrows never bleed through translucent cards */}
      <rect
        x={box.x}
        y={box.y}
        width={box.w}
        height={box.h}
        rx={14}
        ry={14}
        fill="var(--dsw-alias-bg-base, #17181c)"
      />
      <rect
        x={box.x}
        y={box.y}
        width={box.w}
        height={box.h}
        rx={14}
        ry={14}
        fill={treatment.fill}
        stroke={selected ? palette.accent : treatment.stroke}
        strokeWidth={selected ? 2 : 1.2}
        strokeDasharray={treatment.dashed === true ? '4,3' : undefined}
      />
      {tag !== undefined && (
        <>
          <rect x={box.x + 10} y={box.y + 5} width={tagW} height={12} rx={4} fill="transparent" stroke={inkAt(treatment.stroke, 0.45)} strokeWidth={0.8} />
          <text x={box.x + 10 + tagW / 2} y={box.y + 13.5} fill={inkAt(treatment.stroke, 0.85)} fontSize={7.5} fontFamily={FONT_MONO} textAnchor="middle" letterSpacing={0.6}>{tag}</text>
        </>
      )}
      <text x={cx} y={startY} fill={palette.ink} fontSize={labelFontSize} fontWeight={600} fontFamily={FONT_SANS} textAnchor="middle">
        {labelLines.map((line, idx) => (
          <tspan key={idx} x={cx} dy={idx === 0 ? 0 : labelLineH}>{line}</tspan>
        ))}
      </text>
      {subLines.length > 0 && (
        <text x={cx} y={subY} fill={palette.soft} fontSize={10.5} fontFamily={FONT_SANS} textAnchor="middle">{subLines[0]}</text>
      )}
    </g>
  )
}

const PILL_H = 22

function rectOverlaps(a: Box, b: Box, pad = 4): boolean {
  return (
    a.x < b.x + b.w + pad
    && a.x + a.w + pad > b.x
    && a.y < b.y + b.h + pad
    && a.y + a.h + pad > b.y
  )
}

function resolvePillPlacement(
  cx: number,
  cy: number,
  w: number,
  nodeBoxes: readonly Box[],
  placedPills: readonly Box[],
  canvasW: number,
  canvasH: number,
): Box {
  const clamp = (x: number, y: number): Box => ({
    x: Math.max(4, Math.min(canvasW - w - 4, x)),
    y: Math.max(4, Math.min(canvasH - PILL_H - 4, y)),
    w,
    h: PILL_H,
  })
  const sideStep = Math.ceil(w / 2) + 112
  const offsets: Array<[number, number]> = [
    [0, 0],
    [0, -26],
    [0, 26],
    [40, 0],
    [-40, 0],
    [0, -52],
    [0, 52],
    [60, -26],
    [-60, 26],
    [sideStep, 0],
    [-sideStep, 0],
    [sideStep, -26],
    [sideStep, 26],
    [0, -78],
    [0, 78],
  ]
  for (const [dx, dy] of offsets) {
    const cand = clamp(cx + dx - w / 2, cy + dy - PILL_H / 2)
    const hitsNode = nodeBoxes.some(nb => rectOverlaps(cand, nb, 3))
    const hitsPill = placedPills.some(pb => rectOverlaps(cand, pb, 4))
    if (!hitsNode && !hitsPill) return cand
  }
  return clamp(cx - w / 2, cy - PILL_H / 2)
}

/** Render one routed edge path (drawn below nodes). */
function renderEdgePath(
  edge: { from: Box; to: Box; kind?: string | undefined; detourPath?: string | undefined },
  key: number,
  palette: ReturnType<typeof resolvePalette>,
  markerId: string,
): React.ReactNode {
  const d = edge.detourPath ?? routeEdge(edge.from, edge.to).d
  const stroke = edgeStroke(edge.kind, palette)
  const dashed = edge.kind === 'dashed'
  const width = edge.kind === 'accent' ? 1.4 : 1.2
  return (
    <path
      key={key}
      d={d}
      fill="none"
      stroke={stroke}
      strokeWidth={width}
      strokeDasharray={dashed ? '5,4' : undefined}
      markerEnd={`url(#${markerId})`}
    />
  )
}

/** Render one edge label pill (drawn above nodes with collision avoidance). */
function renderEdgeLabelPill(
  box: Box,
  label: string,
  key: number,
  palette: ReturnType<typeof resolvePalette>,
): React.ReactNode {
  return (
    <g key={key}>
      <rect
        x={box.x}
        y={box.y}
        width={box.w}
        height={box.h}
        rx={PILL_H / 2}
        ry={PILL_H / 2}
        fill="var(--dsw-alias-bg-base, #17181c)"
      />
      <rect
        x={box.x}
        y={box.y}
        width={box.w}
        height={box.h}
        rx={PILL_H / 2}
        ry={PILL_H / 2}
        fill={palette.accentTint}
        stroke={inkAt(palette.accent, 0.35)}
        strokeWidth={0.9}
      />
      <text
        x={box.x + box.w / 2}
        y={box.y + box.h / 2 + 3.5}
        fill={palette.ink}
        fontSize={10.5}
        fontWeight={600}
        fontFamily={FONT_SANS}
        textAnchor="middle"
      >{label}</text>
    </g>
  )
}

/** Arrow marker defs (default / accent / link), per-diagram unique ids. */
function renderMarkers(uid: string, palette: ReturnType<typeof resolvePalette>): React.ReactNode {
  return (
    <defs>
      <marker id={`${uid}-arrow`} markerWidth={8} markerHeight={6} refX={7} refY={3} orient="auto">
        <polygon points="0 0, 8 3, 0 6" fill={palette.muted} />
      </marker>
      <marker id={`${uid}-arrow-accent`} markerWidth={8} markerHeight={6} refX={7} refY={3} orient="auto">
        <polygon points="0 0, 8 3, 0 6" fill={palette.accent} />
      </marker>
      <marker id={`${uid}-arrow-link`} markerWidth={8} markerHeight={6} refX={7} refY={3} orient="auto">
        <polygon points="0 0, 8 3, 0 6" fill={palette.link} />
      </marker>
    </defs>
  )
}

/** Dotted-paper ground: the editorial backdrop behind every diagram. */
function renderGround(uid: string, palette: ReturnType<typeof resolvePalette>): React.ReactNode {
  return (
    <>
      <defs>
        <pattern id={`${uid}-dots`} width={22} height={22} patternUnits="userSpaceOnUse">
          <circle cx={1} cy={1} r={0.9} fill={inkAt(palette.ink, 0.10)} />
        </pattern>
      </defs>
      <rect width="100%" height="100%" fill={palette.paper} />
      <rect width="100%" height="100%" fill={`url(#${uid}-dots)`} opacity={0.55} />
    </>
  )
}

/** Zone container: hairline dashed rect + mono uppercase eyebrow label. */
function renderZone(z: { label: string; x: number; y: number; w: number; h: number }, palette: ReturnType<typeof resolvePalette>): React.ReactNode {
  const labelW = z.label.length * 7 + 12
  const cx = z.x + z.w / 2
  return (
    <g>
      <rect x={z.x} y={z.y} width={z.w} height={z.h} rx={8} fill={inkAt(palette.ink, 0.02)} stroke={inkAt(palette.ink, 0.10)} strokeWidth={0.8} />
      <rect x={cx - labelW / 2} y={z.y + 4} width={labelW} height={12} rx={2} fill={palette.paper} />
      <text x={cx} y={z.y + 13} fill={inkAt(palette.ink, 0.40)} fontSize={7} fontFamily={FONT_MONO} textAnchor="middle" letterSpacing={1.2}>{z.label}</text>
    </g>
  )
}

/** Legend strip at the bottom: hairline separator + treatment swatches. */
function renderLegend(palette: ReturnType<typeof resolvePalette>, items: ReadonlyArray<{ label: string; type: string | undefined }>, width: number, cols: number): React.ReactNode {
  return (
    <g>
      <line x1={40} y1={0} x2={Math.max(120, width - 40)} y2={0} stroke={inkAt(palette.ink, 0.10)} strokeWidth={0.8} />
      <text x={40} y={16} fill={palette.soft} fontSize={8} fontFamily={FONT_MONO} letterSpacing={1.6}>{t('dgm.legend')}</text>
      {items.map((item, i) => {
        const t = nodeTreatment(item.type, palette)
        const x = 40 + (i % cols) * LEGEND_COL_W
        const y = 32 + Math.floor(i / cols) * LEGEND_ROW_H
        return (
          <g key={item.label}>
            <rect x={x} y={y} width={14} height={10} rx={2} fill={t.fill} stroke={t.stroke} strokeWidth={1} strokeDasharray={t.dashed === true ? '3,2' : undefined} />
            <text x={x + 20} y={y + 9} fill={palette.soft} fontSize={8.5} fontFamily={FONT_SANS}>{item.label}</text>
          </g>
        )
      })}
    </g>
  )
}

function markerFor(kind: string | undefined, uid: string): string {
  if (kind === 'accent') return `${uid}-arrow-accent`
  if (kind === 'link') return `${uid}-arrow-link`
  return `${uid}-arrow`
}

/** Stable per-render uid (avoid id collisions across diagrams on one page). */
let uidCounter = 0
function nextUid(): string {
  uidCounter += 1
  return `genui-diagram-${uidCounter}`
}

/** 渲染可选择的图解，并通过共享字段保存所选节点。 */
export function DiagramNode({ node, answers }: { node: GenuiDiagram; answers?: AnswersState | undefined }) {
  const uid = useMemo(nextUid, [])
  const [localSelection, setLocalSelection] = useState<{ scope: string | undefined; id: string }>({ scope: node.id, id: '' })
  const storedSelection = node.id === undefined ? undefined : answers?.fields[node.id]
  const scopedSelection = localSelection.scope === node.id ? localSelection.id : ''
  const candidate = storedSelection ?? scopedSelection
  const selectableNodes = node.nodes.slice(0, GENUI_LIMITS.maxDiagramNodes)
  const selected = selectableNodes.some(item => item.id === candidate) ? candidate : ''
  const selectedNode = selectableNodes.find(item => item.id === selected)
  // CSS token references follow the surrounding theme without remounting SVG nodes.
  const palette = useMemo(() => resolvePalette(node.variant, node.theme), [node.variant, node.theme])
  const layout = useMemo(() => resolveLayout(node, buildParentMap(node.edges ?? [])), [node])

  const byId = useMemo(() => new Map(layout.nodes.map(l => [l.node.id, l.box])), [layout])
  // figcaption gets its own id so aria-labelledby can point at the SVG <title>
  // alone — sharing one id between the two renders duplicates ids in the DOM.
  const titleId = `${uid}-title`
  const captionId = `${uid}-caption`
  const descId = `${uid}-desc`

  // Complexity budget is enforced by the guard; belt-and-suspenders here.
  const nodes = layout.nodes.slice(0, GENUI_LIMITS.maxDiagramNodes)
  const edges = layout.edges.slice(0, GENUI_LIMITS.maxDiagramEdges)
  const zones = (node.zones ?? []).slice(0, GENUI_LIMITS.maxDiagramZones)

  useEffect(() => {
    if (node.id !== undefined && storedSelection === undefined && localSelection.scope === undefined && localSelection.id !== '') {
      answers?.setField(node.id, localSelection.id)
      setLocalSelection({ scope: node.id, id: localSelection.id })
      return
    }
    if (localSelection.scope !== node.id && localSelection.id !== '') {
      setLocalSelection({ scope: node.id, id: '' })
      return
    }
    if (selected === '' && scopedSelection !== '') {
      setLocalSelection({ scope: node.id, id: '' })
      return
    }
    if (candidate === selected) return
    setLocalSelection({ scope: node.id, id: '' })
    if (node.id !== undefined && candidate !== '') answers?.setField(node.id, '')
  }, [answers, candidate, localSelection, node.id, selected, storedSelection])

  /** 在本地保存节点选择，并通过稳定 ID 更新周边组件。 */
  function selectNode(id: string): void {
    setLocalSelection({ scope: node.id, id })
    if (node.id !== undefined) answers?.setField(node.id, id)
  }

  /** 使用原生按钮的键盘操作激活节点。 */
  function handleNodeKeyDown(event: KeyboardEvent<SVGGElement>, id: string): void {
    if (event.key !== 'Enter' && event.key !== ' ') return
    event.preventDefault()
    selectNode(id)
  }

  // Focal budget: accent on 1–2 nodes max; extra focal nodes downgrade to backend.
  let focalSeen = 0
  const focalBudget = GENUI_LIMITS.maxDiagramFocal

  // Canvas: content bounds + editorial chrome (bottom legend strip).
  const contentH = layout.height
  // Legend: only the types this diagram actually uses, wrapped to the canvas
  // width (the old fixed 170px pitch + hardcoded 1000px rule overflowed any
  // narrow canvas and printed "Extern…").
  const legendItems = LEGEND_ITEMS
    .filter(item => item.type !== undefined
      && nodes.some(n => (n.node.type ?? 'backend') === item.type))
    .map(item => ({ label: t(item.key), type: item.type }))
  const showLegend = legendItems.length >= 2 && node.kind !== 'flowchart'
  const legendCols = Math.max(1, Math.floor((layout.width - 32) / LEGEND_COL_W))
  const legendRows = showLegend ? Math.ceil(legendItems.length / legendCols) : 0
  const legendH = showLegend ? 20 + legendRows * LEGEND_ROW_H : 0
  const canvasH = contentH + legendH + (showLegend ? 8 : 0)

  return (
    <figure className="genui-diagram" data-genui-diagram>
      {node.title !== undefined && (
        <figcaption id={captionId} style={{ fontFamily: 'inherit', fontSize: 'var(--dsl-g-font-h3)', fontWeight: 600, lineHeight: 1.4, marginBottom: 8, color: palette.ink }}>
          {renderInline(node.title)}
        </figcaption>
      )}
      <svg
        role="group"
        aria-labelledby={titleId}
        aria-describedby={descId}
        width={layout.width}
        viewBox={`0 0 ${layout.width} ${canvasH}`}
        style={{
          width: `${layout.width}px`,
          maxWidth: '100%',
          height: 'auto',
          display: 'block',
          margin: '0 auto',
          background: 'transparent',
        }}
      >
        <title id={titleId}>{node.title ?? node.kind}</title>
        <desc id={descId}>{`${node.kind} diagram with ${nodes.length} nodes and ${edges.length} connectors`}</desc>
        {renderMarkers(uid, palette)}
        {void renderGround}
        {/* zones drawn before arrows and nodes */}
        <g>
          {zones.map((z, i) => (
            <g key={`zone-${i}`}>
              {renderZone({ label: z.label, x: z.x ?? 0, y: z.y ?? 0, w: z.w ?? 100, h: z.h ?? 100 }, palette)}
            </g>
          ))}
        </g>
        {/* edge paths below nodes */}
        <g>
          {edges.map((e, i) => {
            const from = byId.get(e.fromId)
            const to = byId.get(e.toId)
            if (from === undefined || to === undefined) return null
            return renderEdgePath({ from, to, kind: e.edge.kind, detourPath: e.detourPath }, i, palette, markerFor(e.edge.kind, uid))
          })}
        </g>
        {/* nodes above edge paths */}
        <g>
          {nodes.map(l => {
            const effectiveType = l.node.type === 'focal' && focalSeen >= focalBudget ? undefined : l.node.type
            if (l.node.type === 'focal') focalSeen += 1
            return (
              <g
                key={l.node.id}
                className={css.diagramNode}
                role="button"
                tabIndex={0}
                aria-label={l.node.label}
                aria-pressed={selected === l.node.id}
                data-selected={selected === l.node.id}
                onClick={() => selectNode(l.node.id)}
                onKeyDown={event => handleNodeKeyDown(event, l.node.id)}
              >
                {renderNodeBox(l.box, l.node.label, l.node.sub, effectiveType, l.node.tag, selected === l.node.id, palette)}
              </g>
            )
          })}
        </g>
        {/* edge label pills on top, collision-avoided against nodes and other pills */}
        <g>
          {(() => {
            const nodeBoxes = nodes.map(n => n.box)
            const placedPills: Box[] = []
            return edges.map((e, i) => {
              if (e.edge.label === undefined || e.edge.label.trim() === '') return null
              const from = byId.get(e.fromId)
              const to = byId.get(e.toId)
              if (from === undefined || to === undefined) return null
              const routed = routeEdge(from, to)
              const lg = labelGeometry(routed.a, routed.b)
              const metrics = edgeLabelMetrics(e.edge.label)
              const cx = e.labelCx ?? lg.cx
              const cy = e.labelCy ?? lg.cy
              const box = resolvePillPlacement(cx, cy, metrics.boxWidth, nodeBoxes, placedPills, layout.width, contentH)
              placedPills.push(box)
              return renderEdgeLabelPill(box, e.edge.label, i, palette)
            })
          })()}
        </g>
        {/* legend strip only when multiple semantic roles are used */}
        {showLegend && (
          <g transform={`translate(0, ${contentH + 4})`}>
            {renderLegend(palette, legendItems, layout.width, legendCols)}
          </g>
        )}
      </svg>
      {selectedNode !== undefined && (
        <section className={css.diagramDetails} aria-live="polite">
          <span className={css.diagramDetailsHeading}>{t('dgm.details')}</span>
          <strong>{selectedNode.label}</strong>
          {(selectedNode.description ?? selectedNode.sub) !== undefined && (
            <div>{renderInline(selectedNode.description ?? selectedNode.sub ?? '')}</div>
          )}
        </section>
      )}
    </figure>
  )
}
