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
export const EDGE_LABEL_FONT_SIZE = 8
export const EDGE_LABEL_LETTER_SPACING = 0.5
const EDGE_LABEL_HORIZONTAL_PADDING = 4
const EDGE_LABEL_LATIN_ADVANCE = EDGE_LABEL_FONT_SIZE * 0.6
const EDGE_LABEL_WIDE_ADVANCE = EDGE_LABEL_FONT_SIZE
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

function graphemes(text: string): string[] {
  return EDGE_LABEL_SEGMENTER === undefined
    ? Array.from(text)
    : Array.from(EDGE_LABEL_SEGMENTER.segment(text), item => item.segment)
}

function isWide(grapheme: string): boolean {
  return Array.from(grapheme).some(character => isWideCodePoint(character.codePointAt(0) ?? 0))
}

/** Fit title and metadata lines to the node while keeping whole text visible to assistive technology. */
export function wrapNodeText(text: string, width: number, fontSize: number, maxLines: number): Array<{ text: string; width: number }> {
  const lines: Array<{ text: string; width: number }> = []
  const line: string[] = []
  let advance = 0
  const measure = (g: string) => isWide(g) ? fontSize : fontSize * 0.6
  for (const g of graphemes(text)) {
    const size = measure(g)
    if (line.length && advance + size > width) {
      if (lines.length + 1 === maxLines) {
        while (line.length && advance + fontSize > width) advance -= measure(line.pop()!)
        lines.push({ text: line.join('') + '…', width: advance + fontSize })
        return lines
      }
      lines.push({ text: line.join(''), width: advance })
      line.length = 0
      advance = 0
    }
    line.push(g)
    advance += size
  }
  if (line.length) lines.push({ text: line.join(''), width: advance })
  return lines
}

/**
 * Measure labels using the 8px Geist Mono advance: 0.6em for Latin glyphs,
 * 1em for CJK/full-width/emoji graphemes, plus the renderer's 0.5px tracking.
 * SVG textLength applies this same measurement to the painted text, keeping
 * the label mask and the rendered glyph run geometrically consistent.
 */
export function edgeLabelMetrics(label: string): EdgeLabelMetrics {
  const advances = graphemes(label).map(g => isWide(g) ? EDGE_LABEL_WIDE_ADVANCE : EDGE_LABEL_LATIN_ADVANCE)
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
  return roundedPath(orthogonalPoints(a, b))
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
  if (vertical) {
    const side = b.x >= a.x ? 1 : -1
    return { cx: cx + side * 16, cy, maskY: cy - 6, vertical }
  }
  return { cx, cy, maskY: cy - 20, vertical }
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

const PORTS: Port[] = ['right', 'bottom', 'left', 'top']

function distance(a: Point, b: Point): number {
  return Math.abs(b.x - a.x) + Math.abs(b.y - a.y)
}

function roundedPath(points: Point[]): string {
  const first = points[0]!
  const last = points[points.length - 1]!
  if (points.length === 2) return `M ${first.x} ${first.y} L ${last.x} ${last.y}`
  let d = `M ${first.x} ${first.y}`
  for (let i = 1; i < points.length; i++) {
    const p = points[i]!
    const before = points[i - 1]!
    const after = points[i + 1]
    const r = after ? Math.min(R, distance(before, p) / 2, distance(p, after) / 2) : 0
    d += p.x === before.x ? ` V ${p.y - Math.sign(p.y - before.y) * r}` : ` H ${p.x - Math.sign(p.x - before.x) * r}`
    if (after) d += ` Q ${p.x} ${p.y} ${p.x + Math.sign(after.x - p.x) * r} ${p.y + Math.sign(after.y - p.y) * r}`
  }
  return d
}

/** Find a clear orthogonal path only when a third node blocks the default route.
 * The grid contains port centers and the free channels outside the boxes. Each
 * step stays outside all node interiors; its cost favors short paths with few bends.
 */
export function detourAroundNodes(from: Box, to: Box, obstacles: Box[]): Point[] | undefined {
  const a = attachPoint(from, to, undefined)
  const b = attachPoint(to, from, undefined)
  const direct = orthogonalPoints(a, b)
  const blocked = direct.some((p, i) => i > 0 && obstacles.some(box => segmentHitsBox(direct[i - 1]!, p, box)))
  if (from !== to && !blocked) return undefined

  const boxes = [from, to, ...obstacles]
  // Leave a full elbow radius around cards so rounded corners also clear them.
  const channel = R * 2
  const xs = [...new Set(boxes.flatMap(box => [box.x - channel, box.x + box.w / 2, box.x + box.w + channel]))]
    .filter(x => x >= 0).sort((x, y) => x - y)
  const ys = [...new Set(boxes.flatMap(box => [box.y - channel, box.y + box.h / 2, box.y + box.h + channel]))]
    .filter(y => y >= 0).sort((x, y) => x - y)
  const gridPoint = (id: number): Point => ({ x: xs[id % xs.length]!, y: ys[Math.floor(id / xs.length)]! })
  const exits = (box: Box, other: Box) => PORTS.flatMap(port => {
    const at = attachPoint(box, other, port)
    const outside = { x: at.x + (port === 'left' ? -channel : port === 'right' ? channel : 0),
      y: at.y + (port === 'top' ? -channel : port === 'bottom' ? channel : 0) }
    if (outside.x < 0 || outside.y < 0 || boxes.some(n => n !== box && segmentHitsBox(at, outside, n))) return []
    return [{ at, id: ys.indexOf(outside.y) * xs.length + xs.indexOf(outside.x), horizontal: at.y === outside.y }]
  })
  const starts = exits(from, to)
  // A self-connection leaves through one port and returns through another.
  if (from === to) starts.splice(1)
  const ends = new Map(exits(to, from)
    .filter(exit => from !== to || exit.id !== starts[0]?.id)
    .map(exit => [exit.id, exit.at]))
  if (!ends.size) return undefined

  interface Step { id: number; horizontal: boolean; cost: number; start: Point; previous?: Step }
  const queue: Step[] = starts.map(exit => ({ id: exit.id, horizontal: exit.horizontal, cost: 0, start: exit.at }))
  const best = new Map(queue.map(step => [step.id * 2 + Number(step.horizontal), step.cost]))
  const visited = new Set<number>()
  while (queue.length) {
    queue.sort((x, y) => y.cost - x.cost)
    const step = queue.pop()!
    const key = step.id * 2 + Number(step.horizontal)
    if (visited.has(key)) continue
    visited.add(key)
    const point = gridPoint(step.id)
    const end = ends.get(step.id)
    if (end) {
      const reverse: Point[] = [end]
      for (let at: Step | undefined = step; at; at = at.previous) reverse.push(gridPoint(at.id))
      reverse.push(step.start)
      const path = reverse.reverse()
      return path.filter((p, i) => {
        const before = path[i - 1], after = path[i + 1]
        return !before || !after || !(before.x === p.x && p.x === after.x || before.y === p.y && p.y === after.y)
      })
    }
    const x = step.id % xs.length
    const y = Math.floor(step.id / xs.length)
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const nx = x + dx, ny = y + dy
      if (xs[nx] === undefined || ys[ny] === undefined) continue
      const id = ny * xs.length + nx
      const horizontal = dx !== 0
      const key = id * 2 + Number(horizontal)
      if (visited.has(key)) continue
      const next = gridPoint(id)
      const cost = step.cost + distance(point, next) + (horizontal === step.horizontal ? 0 : channel)
      if (cost >= (best.get(key) ?? Infinity)) continue
      if (boxes.some(box => segmentHitsBox(point, next, box, R))) continue
      best.set(key, cost)
      queue.push({ id, horizontal, start: step.start, previous: step, cost })
    }
  }
  return undefined
}

/** Place the label on the longest clear leg of the detour. */
export function drawDetour(points: Point[]): { d: string; labelCx: number; labelCy: number } {
  let longest = 1
  for (let i = 2; i < points.length; i++) {
    if (distance(points[i - 1]!, points[i]!) > distance(points[longest - 1]!, points[longest]!)) longest = i
  }
  const a = points[longest - 1]!, b = points[longest]!
  return { d: roundedPath(points), labelCx: (a.x + b.x) / 2, labelCy: (a.y + b.y) / 2 }
}
