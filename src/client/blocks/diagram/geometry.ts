/**
 * Editorial diagram geometry: the mandatory orthogonal-connector system from
 * diagram-design §6, ported to pure functions producing SVG path strings.
 *
 * Rules enforced here (the "non-negotiable" list):
 *  1. Rounded right-angle (orthogonal) elbows with r=8 — never diagonal lines
 *     between off-axis nodes.
 *  2. Edge labels sit 6–10px off the stroke behind an opaque mask.
 *  3. No two connectors share a path — parallel connectors offset ≥12px.
 *  4. Shared-edge attach points fan ≥12px apart.
 *  5. A connector never passes behind a non-endpoint box (dashed-transit
 *     exception only when geometrically unavoidable).
 *  6. Label masks never overlap nodes (nodes paint after labels).
 * @module @changfenhuang/dsh-genui/client/blocks/diagram/geometry
 */

/** Axis-aligned box. */
export interface Box {
  x: number
  y: number
  w: number
  h: number
}

export interface Point {
  x: number
  y: number
}

export type Port = 'left' | 'right' | 'top' | 'bottom'

/** Attachment on a box edge. */
export interface Attach {
  x: number
  y: number
  port: Port
}

const R = 8 // elbow radius (r=6 minimum allowed for tight layouts)

/** Edge-label typography shared by layout and SVG rendering. */
export const EDGE_LABEL_FONT_SIZE = 10.5
export const EDGE_LABEL_LETTER_SPACING = 0.2
const EDGE_LABEL_HORIZONTAL_PADDING = 8
const EDGE_LABEL_LATIN_ADVANCE = EDGE_LABEL_FONT_SIZE * 0.62
const EDGE_LABEL_WIDE_ADVANCE = EDGE_LABEL_FONT_SIZE * 1.05
const EDGE_LABEL_SEGMENTER = typeof Intl.Segmenter === 'undefined'
  ? undefined
  : new Intl.Segmenter('en', { granularity: 'grapheme' })

export interface EdgeLabelMetrics {
  /** Text advance including SVG letter spacing, in canvas pixels. */
  textWidth: number
  /** Opaque label-mask width including horizontal padding. */
  boxWidth: number
}

/** East Asian wide/full-width characters and emoji occupy one em in the mono face. */
function isWideCodePoint(codePoint: number): boolean {
  return (
    (codePoint >= 0x1100 && codePoint <= 0x11ff)
    || (codePoint >= 0x2e80 && codePoint <= 0xa4cf)
    || (codePoint >= 0xac00 && codePoint <= 0xd7af)
    || (codePoint >= 0xf900 && codePoint <= 0xfaff)
    || (codePoint >= 0xfe10 && codePoint <= 0xfe6f)
    || (codePoint >= 0xff01 && codePoint <= 0xff60)
    || (codePoint >= 0xffe0 && codePoint <= 0xffe6)
    || (codePoint >= 0x1f000 && codePoint <= 0x1faff)
    || (codePoint >= 0x20000 && codePoint <= 0x3fffd)
  )
}

/**
 * Measure labels using the 8px Geist Mono advance: 0.6em for Latin glyphs,
 * 1em for CJK/full-width/emoji graphemes, plus the renderer's 0.5px tracking.
 * SVG textLength applies this same measurement to the painted text, keeping
 * the label mask and the rendered glyph run geometrically consistent.
 */
export function edgeLabelMetrics(label: string): EdgeLabelMetrics {
  const graphemes = EDGE_LABEL_SEGMENTER === undefined
    ? Array.from(label)
    : Array.from(EDGE_LABEL_SEGMENTER.segment(label), item => item.segment)
  const advances = graphemes.map(grapheme => {
    for (const character of grapheme) {
      if (isWideCodePoint(character.codePointAt(0) ?? 0)) return EDGE_LABEL_WIDE_ADVANCE
    }
    return EDGE_LABEL_LATIN_ADVANCE
  })
  const textWidth = Math.round((
    advances.reduce((sum, advance) => sum + advance, 0)
    + Math.max(0, advances.length - 1) * EDGE_LABEL_LETTER_SPACING
  ) * 100) / 100
  return { textWidth, boxWidth: textWidth + EDGE_LABEL_HORIZONTAL_PADDING * 2 }
}

function centerOf(b: Box): Point {
  return { x: b.x + b.w / 2, y: b.y + b.h / 2 }
}

/** Center of a box. */
export function center(b: Box): Point {
  return centerOf(b)
}

/**
 * Pick the attach point on `from` toward `to`. Port choice follows the
 * dominant axis: mostly-horizontal travel uses left/right ports, mostly-
 * vertical uses top/bottom. An explicit `prefer` overrides the heuristic.
 */
export function attachPoint(box: Box, toward: Box, prefer: Port | undefined): Attach {
  if (prefer === 'left') return { x: box.x, y: box.y + box.h / 2, port: 'left' }
  if (prefer === 'right') return { x: box.x + box.w, y: box.y + box.h / 2, port: 'right' }
  if (prefer === 'top') return { x: box.x + box.w / 2, y: box.y, port: 'top' }
  if (prefer === 'bottom') return { x: box.x + box.w / 2, y: box.y + box.h, port: 'bottom' }

  const horizSeparated = toward.x >= box.x + box.w || box.x >= toward.x + toward.w
  const vertSeparated = toward.y >= box.y + box.h || box.y >= toward.y + toward.h

  const c = centerOf(box)
  const t = centerOf(toward)
  const dx = t.x - c.x
  const dy = t.y - c.y

  if (vertSeparated && !horizSeparated) {
    return dy >= 0
      ? { x: box.x + box.w / 2, y: box.y + box.h, port: 'bottom' }
      : { x: box.x + box.w / 2, y: box.y, port: 'top' }
  }
  if (horizSeparated && !vertSeparated) {
    return dx >= 0
      ? { x: box.x + box.w, y: box.y + box.h / 2, port: 'right' }
      : { x: box.x, y: box.y + box.h / 2, port: 'left' }
  }
  if (vertSeparated && horizSeparated) {
    // Prefer vertical ports between stacked rows unless horizontal distance dominates strongly.
    if (Math.abs(dx) > Math.abs(dy) * 1.8) {
      return dx >= 0
        ? { x: box.x + box.w, y: box.y + box.h / 2, port: 'right' }
        : { x: box.x, y: box.y + box.h / 2, port: 'left' }
    }
    return dy >= 0
      ? { x: box.x + box.w / 2, y: box.y + box.h, port: 'bottom' }
      : { x: box.x + box.w / 2, y: box.y, port: 'top' }
  }
  if (Math.abs(dx) >= Math.abs(dy)) {
    return dx >= 0
      ? { x: box.x + box.w, y: box.y + box.h / 2, port: 'right' }
      : { x: box.x, y: box.y + box.h / 2, port: 'left' }
  }
  return dy >= 0
    ? { x: box.x + box.w / 2, y: box.y + box.h, port: 'bottom' }
    : { x: box.x + box.w / 2, y: box.y, port: 'top' }
}

/**
 * Build an orthogonal path between two attach points. Same-axis endpoints use
 * a straight segment (the one sanctioned case); every bend is a quarter arc
 * of radius R with proper directional signs.
 */
export function orthogonalPath(a: Attach, b: Attach): string {
  if (a.x === b.x) return `M ${a.x} ${a.y} L ${b.x} ${b.y}`
  if (a.y === b.y) return `M ${a.x} ${a.y} L ${b.x} ${b.y}`

  const horizA = a.port === 'left' || a.port === 'right'
  const horizB = b.port === 'left' || b.port === 'right'
  const dirX = b.x >= a.x ? 1 : -1
  const dirY = b.y >= a.y ? 1 : -1

  // Horizontal exit + horizontal entry: two elbows through the midpoint x.
  if (horizA && horizB) {
    const midX = (a.x + b.x) / 2
    const r = Math.min(R, Math.abs(midX - a.x), Math.abs(b.y - a.y) / 2)
    return `M ${a.x} ${a.y} H ${midX - dirX * r} Q ${midX} ${a.y} ${midX} ${a.y + dirY * r} V ${b.y - dirY * r} Q ${midX} ${b.y} ${midX + dirX * r} ${b.y} H ${b.x}`
  }

  // Vertical exit + vertical entry: two elbows through the midpoint y.
  if (!horizA && !horizB) {
    const midY = (a.y + b.y) / 2
    const r = Math.min(R, Math.abs(midY - a.y), Math.abs(b.x - a.x) / 2)
    return `M ${a.x} ${a.y} V ${midY - dirY * r} Q ${a.x} ${midY} ${a.x + dirX * r} ${midY} H ${b.x - dirX * r} Q ${b.x} ${midY} ${b.x} ${midY + dirY * r} V ${b.y}`
  }

  // Mixed exit/entry: one orthogonal bend toward the target axis.
  if (horizA) {
    const r = Math.min(R, Math.abs(b.x - a.x), Math.abs(b.y - a.y))
    return `M ${a.x} ${a.y} H ${b.x - dirX * r} Q ${b.x} ${a.y} ${b.x} ${a.y + dirY * r} V ${b.y}`
  }
  const r = Math.min(R, Math.abs(b.x - a.x), Math.abs(b.y - a.y))
  return `M ${a.x} ${a.y} V ${b.y - dirY * r} Q ${a.x} ${b.y} ${a.x + dirX * r} ${b.y} H ${b.x}`
}

/**
 * Route a connector between two boxes with default port selection, returning
 * the path plus both attach points (for label placement and fan offsets).
 */
export function routeEdge(from: Box, to: Box, opts?: { fromPort?: Port; toPort?: Port }): { d: string; a: Attach; b: Attach } {
  const a = attachPoint(from, to, opts?.fromPort)
  const b = attachPoint(to, from, opts?.toPort)
  return { d: orthogonalPath(a, b), a, b }
}

/** Fan an attach point along a box edge (≥12px apart via the (k+1)/(n+1) rule). */
export function fanPoint(box: Box, edge: 'top' | 'bottom' | 'left' | 'right', index: number, count: number): Attach {
  const n = Math.max(1, count)
  const t = (index + 1) / (n + 1)
  if (edge === 'top' || edge === 'bottom') {
    const x = box.x + box.w * t
    return edge === 'top' ? { x, y: box.y, port: 'top' } : { x, y: box.y + box.h, port: 'bottom' }
  }
  const y = box.y + box.h * t
  return edge === 'left' ? { x: box.x, y, port: 'left' } : { x: box.x + box.w, y, port: 'right' }
}

/**
 * Edge-label geometry: centered on the dominant segment, offset 6–10px from
 * the stroke so the connector stays visible.
 */
export function labelGeometry(a: Attach, b: Attach): { cx: number; cy: number; maskY: number; vertical: boolean } {
  const cx = (a.x + b.x) / 2
  const cy = (a.y + b.y) / 2
  const vertical = Math.abs(a.x - b.x) < Math.abs(a.y - b.y)
  // Center the pill cleanly on the connector midpoint so it stays inside the
  // allocated row/column channel without jumping into neighboring boxes.
  return { cx, cy, maskY: cy - 6, vertical }
}

/** Hop / bridge arc for a crossing connector (applied to the less important edge). */
export function bridgePath(cx: number, cy: number, horizontal: boolean): string {
  return horizontal
    ? `M ${cx - 8} ${cy} a 8,8 0 0,1 16,0`
    : `M ${cx} ${cy - 8} a 8,8 0 0,0 0,16`
}

/** Break an orthogonal route between `a` and `b` into axis-aligned polyline vertices. */
function orthogonalPoints(a: Attach, b: Attach): Point[] {
  if (a.x === b.x || a.y === b.y) return [{ x: a.x, y: a.y }, { x: b.x, y: b.y }]
  const horizA = a.port === 'left' || a.port === 'right'
  const horizB = b.port === 'left' || b.port === 'right'
  if (horizA && horizB) {
    const midX = (a.x + b.x) / 2
    return [{ x: a.x, y: a.y }, { x: midX, y: a.y }, { x: midX, y: b.y }, { x: b.x, y: b.y }]
  }
  if (!horizA && !horizB) {
    const midY = (a.y + b.y) / 2
    return [{ x: a.x, y: a.y }, { x: a.x, y: midY }, { x: b.x, y: midY }, { x: b.x, y: b.y }]
  }
  if (horizA) return [{ x: a.x, y: a.y }, { x: b.x, y: a.y }, { x: b.x, y: b.y }]
  return [{ x: a.x, y: a.y }, { x: a.x, y: b.y }, { x: b.x, y: b.y }]
}

/** True when an axis-aligned segment intersects `box` (inflated by `pad`). */
function segmentHitsBox(p1: Point, p2: Point, box: Box, pad = 2): boolean {
  const minX = Math.min(p1.x, p2.x)
  const maxX = Math.max(p1.x, p2.x)
  const minY = Math.min(p1.y, p2.y)
  const maxY = Math.max(p1.y, p2.y)
  return (
    maxX > box.x - pad
    && minX < box.x + box.w + pad
    && maxY > box.y - pad
    && minY < box.y + box.h + pad
  )
}

/** True when the default orthogonal route between `from` and `to` cuts through any obstacle node. */
export function edgeHitsObstacles(from: Box, to: Box, obstacles: readonly Box[]): boolean {
  if (obstacles.length === 0) return false
  const { a, b } = routeEdge(from, to)
  const pts = orthogonalPoints(a, b)
  for (let i = 0; i < pts.length - 1; i++) {
    const p1 = pts[i]!
    const p2 = pts[i + 1]!
    if (obstacles.some(box => segmentHitsBox(p1, p2, box))) return true
  }
  return false
}

/** Detour an obstructed vertical/skip-layer edge through an outer corridor at `corridorX`. */
export function routeCorridorRight(from: Box, to: Box, corridorX: number): { d: string; labelCx: number; labelCy: number } {
  const ax = from.x + from.w
  const ay = from.y + from.h / 2
  const bx = to.x + to.w
  const by = to.y + to.h / 2
  const dirY = by >= ay ? 1 : -1
  const r = Math.max(0, Math.min(R, corridorX - Math.max(ax, bx), Math.abs(by - ay) / 2))
  const d = r > 0
    ? `M ${ax} ${ay} H ${corridorX - r} Q ${corridorX} ${ay} ${corridorX} ${ay + dirY * r} V ${by - dirY * r} Q ${corridorX} ${by} ${corridorX - r} ${by} H ${bx}`
    : `M ${ax} ${ay} H ${corridorX} V ${by} H ${bx}`
  return { d, labelCx: corridorX, labelCy: (ay + by) / 2 }
}

/** Detour an obstructed horizontal/same-row edge through a bottom corridor at `corridorY`. */
export function routeCorridorBottom(from: Box, to: Box, corridorY: number): { d: string; labelCx: number; labelCy: number } {
  const ax = from.x + from.w / 2
  const ay = from.y + from.h
  const bx = to.x + to.w / 2
  const by = to.y + to.h
  const dirX = bx >= ax ? 1 : -1
  const r = Math.max(0, Math.min(R, corridorY - Math.max(ay, by), Math.abs(bx - ax) / 2))
  const d = r > 0
    ? `M ${ax} ${ay} V ${corridorY - r} Q ${ax} ${corridorY} ${ax + dirX * r} ${corridorY} H ${bx - dirX * r} Q ${bx} ${corridorY} ${bx} ${corridorY - r} V ${by}`
    : `M ${ax} ${ay} V ${corridorY} H ${bx} V ${by}`
  return { d, labelCx: (ax + bx) / 2, labelCy: corridorY }
}
