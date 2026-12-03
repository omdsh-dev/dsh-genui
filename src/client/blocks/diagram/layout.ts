/**
 * Editorial diagram layout: resolves a `diagram` spec into positioned boxes
 * and routed edges. Two layout modes mirror diagram-design's grammar:
 *
 *  - Coordinate kinds (architecture, it-state, high-level, process,
 *    medallion, data-flow, dp-integration): the spec carries x/y/w/h per
 *    node; this module passes them through (4px-grid already enforced by the
 *    guard) and routes edges.
 *  - Rule kinds (flowchart, sequence, state, er, timeline, swimlane,
 *    quadrant, radar, loop, nested, tree, org-chart, layers, venn, pyramid,
 *    bar, line, gantt, scatter, dp-security-matrix): the spec carries data
 *    only; this module lays the nodes out on the editorial grid.
 *
 * The output is a plain layout object consumed by the SVG renderer — no
 * React, no DOM, fully unit-testable.
 * @module @changfenhuang/dsh-genui/client/blocks/diagram/layout
 */
import type { GenuiDiagram, GenuiDiagramEdge, GenuiDiagramKind, GenuiDiagramNode, GenuiDiagramZone } from '../../spec.ts'
import { GENUI_LIMITS } from '../../genui-runtime/limits.ts'
import {
  detourAroundNodes, drawDetour, edgeLabelMetrics, labelGeometry, routeEdge, type Box,
} from './geometry.ts'

export interface LayoutNode {
  node: GenuiDiagramNode
  box: Box
}

export interface LayoutEdge {
  edge: GenuiDiagramEdge
  /** Resolved box references for routing. */
  fromId: string
  toId: string
  /** Horizontal center of a label slot when row layout allocates a widened gap or detour. */
  labelCx?: number | undefined
  /** Final SVG path and measured label position shared by all render passes. */
  path?: string
  labelBox?: Box
}

export interface DiagramLayout {
  nodes: LayoutNode[]
  edges: LayoutEdge[]
  /** Canvas size (width/height). */
  width: number
  height: number
}

/** Coordinate-mode kinds: nodes carry explicit positions. */
const COORDINATE_KINDS: readonly GenuiDiagramKind[] = [
  'architecture', 'it-state', 'high-level', 'process', 'medallion', 'data-flow', 'dp-integration',
]

const GAP = 32
const NODE_W = 204
const NODE_H = 64
// Horizontal diagrams and existing hand-positioned specimens share this grid.
const ROW_NODE_W = 128
const MARGIN = 40

function isCoord(kind: GenuiDiagramKind): boolean {
  return COORDINATE_KINDS.includes(kind)
}

/** Simple top-down flow layout: nodes in a column, centered cleanly with label clearance. */
function columnLayout(nodes: GenuiDiagramNode[], edges: readonly GenuiDiagramEdge[]): LayoutNode[] {
  const hasLabels = edges.some(e => e.label !== undefined && e.label.trim() !== '')
  const rowGap = hasLabels ? 56 : 36
  return nodes.map((node, i) => ({
    node,
    box: { x: MARGIN, y: MARGIN + i * (NODE_H + rowGap), w: NODE_W, h: NODE_H },
  }))
}

const EDGE_LABEL_CLEARANCE = 12
const EDGE_LABEL_SLOT_GAP = 8
const LAYOUT_GRID = 4

interface RowLayoutResult {
  placed: LayoutNode[]
  labelCenters: Map<number, number>
}

interface EdgeLabelSlot {
  edgeIndex: number
  boxWidth: number
}

function roundUpToGrid(value: number): number {
  return Math.ceil(value / LAYOUT_GRID) * LAYOUT_GRID
}

function placeRowNodes(nodes: GenuiDiagramNode[], gaps: number[]): LayoutNode[] {
  let x = MARGIN
  return nodes.map((node, i) => {
    const placed = { node, box: { x, y: MARGIN, w: ROW_NODE_W, h: NODE_H } }
    x += ROW_NODE_W + (gaps[i] ?? 0)
    return placed
  })
}

function zoneMembership(placed: LayoutNode[], zones: readonly GenuiDiagramZone[]): number[][] {
  return placed.map(({ box }) => {
    const cx = box.x + box.w / 2
    const cy = box.y + box.h / 2
    return zones.flatMap((zone, index) => {
      const x = zone.x ?? 0
      const y = zone.y ?? 0
      const w = zone.w ?? 100
      const h = zone.h ?? 100
      return cx >= x && cx <= x + w && cy >= y && cy <= y + h ? [index] : []
    })
  })
}

function sameZoneMembership(before: number[][], after: number[][]): boolean {
  return before.length === after.length && before.every((membership, index) => {
    const candidate = after[index] ?? []
    return membership.length === candidate.length && membership.every((zone, i) => zone === candidate[i])
  })
}

function boxesOverlap(a: Box, b: Box): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y
}

/** Find the closest free position for a label near its connector. The nearest
 * valid rectangle can touch a canvas boundary or an obstacle's clearance.
 */
function placeLabel(initial: Box, obstacles: Box[], width: number, height: number): Box | undefined {
  const gap = 4
  const clampX = (x: number) => Math.max(gap, Math.min(width - initial.w - gap, x))
  const clampY = (y: number) => Math.max(gap, Math.min(height - initial.h - gap, y))
  const origin = { ...initial, x: clampX(initial.x), y: clampY(initial.y) }
  const free = (box: Box) => !obstacles.some(obstacle => boxesOverlap(box, obstacle))
  if (free(origin)) return origin
  const xs = new Set([origin.x, ...obstacles.flatMap(b => [clampX(b.x - initial.w - gap), clampX(b.x + b.w + gap)])])
  const ys = new Set([origin.y, ...obstacles.flatMap(b => [clampY(b.y - initial.h - gap), clampY(b.y + b.h + gap)])])
  let best: Box | undefined
  let closest = Infinity
  for (const x of xs) {
    for (const y of ys) {
      const distance = (x - initial.x) ** 2 + (y - initial.y) ** 2
      if (distance >= closest) continue
      const candidate = { ...initial, x, y }
      if (!free(candidate)) continue
      best = candidate
      closest = distance
    }
  }
  return best
}

/** Match the opaque title plate painted by renderZone in index.tsx. */
export function zoneTitleBox(zone: GenuiDiagramZone): Box {
  const width = zone.label.length * 7 + 12
  const x = zone.x ?? 0
  const y = zone.y ?? 0
  const w = zone.w ?? 100
  return { x: x + w / 2 - width / 2, y: y + 4, w: width, h: 12 }
}

function isValidRowLayout(
  candidate: LayoutNode[],
  baseline: LayoutNode[],
  edges: GenuiDiagramEdge[],
  labelCenters: Map<number, number>,
  zones: readonly GenuiDiagramZone[],
): boolean {
  if (!sameZoneMembership(zoneMembership(baseline, zones), zoneMembership(candidate, zones))) return false

  const byId = new Map(candidate.map(item => [item.node.id, item.box]))
  const labels: Array<{ box: Box; managed: boolean }> = []

  for (const [edgeIndex, edge] of edges.entries()) {
    if (edge.label === undefined) continue
    const from = byId.get(edge.from)
    const to = byId.get(edge.to)
    if (from === undefined || to === undefined) continue

    const routed = routeEdge(from, to)
    const geometry = labelGeometry(routed.a, routed.b)
    const metrics = edgeLabelMetrics(edge.label)
    const managed = labelCenters.has(edgeIndex)
    const cx = labelCenters.get(edgeIndex) ?? geometry.cx
    const box = { x: cx - metrics.boxWidth / 2, y: geometry.maskY, w: metrics.boxWidth, h: 12 }

    if (managed) {
      if (candidate.some(item => boxesOverlap(box, item.box))) return false
      if (zones.some(zone => boxesOverlap(box, zoneTitleBox(zone)))) return false
    }
    labels.push({ box, managed })
  }

  for (let i = 0; i < labels.length; i++) {
    for (let j = i + 1; j < labels.length; j++) {
      const a = labels[i]!
      const b = labels[j]!
      if ((a.managed || b.managed) && boxesOverlap(a.box, b.box)) return false
    }
  }
  return true
}

/**
 * Horizontal rule layouts widen only the node gaps that need room for their
 * adjacent edge labels. Every label in one gap gets its own centered slot.
 */
function rowLayout(
  nodes: GenuiDiagramNode[],
  edges: GenuiDiagramEdge[],
  zones: readonly GenuiDiagramZone[],
): RowLayoutResult {
  const baseGaps = Array.from({ length: Math.max(0, nodes.length - 1) }, () => GAP)
  const baseline = placeRowNodes(nodes, baseGaps)
  const nodeIndex = new Map(nodes.map((node, index) => [node.id, index]))
  const groups = new Map<number, EdgeLabelSlot[]>()

  for (const [edgeIndex, edge] of edges.entries()) {
    if (edge.label === undefined) continue
    const from = nodeIndex.get(edge.from)
    const to = nodeIndex.get(edge.to)
    if (from === undefined || to === undefined || Math.abs(from - to) !== 1) continue
    const boundary = Math.min(from, to)
    const group = groups.get(boundary) ?? []
    group.push({ edgeIndex, boxWidth: edgeLabelMetrics(edge.label).boxWidth })
    groups.set(boundary, group)
  }

  if (groups.size === 0) return { placed: baseline, labelCenters: new Map() }

  const gaps = [...baseGaps]
  for (const [boundary, group] of groups) {
    const labelsWidth = group.reduce((sum, label) => sum + label.boxWidth, 0)
      + Math.max(0, group.length - 1) * EDGE_LABEL_SLOT_GAP
    gaps[boundary] = Math.max(GAP, roundUpToGrid(labelsWidth + EDGE_LABEL_CLEARANCE))
  }

  const candidate = placeRowNodes(nodes, gaps)
  const labelCenters = new Map<number, number>()
  for (const [boundary, group] of groups) {
    const left = candidate[boundary]!.box.x + candidate[boundary]!.box.w
    const gap = gaps[boundary] ?? GAP
    const labelsWidth = group.reduce((sum, label) => sum + label.boxWidth, 0)
      + Math.max(0, group.length - 1) * EDGE_LABEL_SLOT_GAP
    let cursor = left + (gap - labelsWidth) / 2
    for (const label of group) {
      labelCenters.set(label.edgeIndex, cursor + label.boxWidth / 2)
      cursor += label.boxWidth + EDGE_LABEL_SLOT_GAP
    }
  }

  if (!isValidRowLayout(candidate, baseline, edges, labelCenters, zones)) {
    return { placed: baseline, labelCenters: new Map() }
  }
  return { placed: candidate, labelCenters }
}

function dynamicSpacing(edges: readonly GenuiDiagramEdge[]): { colGap: number; rowGap: number } {
  const maxLabelW = edges.reduce((max, e) => (e.label ? Math.max(max, edgeLabelMetrics(e.label).boxWidth) : max), 0)
  const colGap = maxLabelW > 0 ? roundUpToGrid(Math.max(88, maxLabelW + 28)) : 44
  const rowGap = maxLabelW > 0 ? 64 : 40
  return { colGap, rowGap }
}

/**
 * Layer by the directed edges. Stable row ordering keeps parents close to
 * their children. A single chain folds across rows in graph order.
 */
function dagLayeredLayout(
  nodes: GenuiDiagramNode[],
  edges: readonly GenuiDiagramEdge[],
  maxPerRow = 3,
): LayoutNode[] {
  if (nodes.length === 0) return []
  const byId = new Map(nodes.map(n => [n.id, n]))
  const adj = new Map<string, string[]>(nodes.map(n => [n.id, []]))
  const incoming = new Set<string>()
  for (const e of edges) {
    if (!byId.has(e.from) || !byId.has(e.to) || e.from === e.to) continue
    adj.get(e.from)!.push(e.to)
    incoming.add(e.to)
  }
  if (!incoming.size) return serpentineGridLayout(nodes, edges, maxPerRow)

  // A serpentine chain follows graph order even if the node declarations do not.
  const roots = nodes.filter(n => !incoming.has(n.id))
  if (nodes.length >= 4 && roots.length === 1 && [...adj.values()].every(next => next.length <= 1)) {
    const chain: GenuiDiagramNode[] = []
    const visited = new Set<string>()
    let current: GenuiDiagramNode | undefined = roots[0]
    while (current && !visited.has(current.id)) {
      chain.push(current)
      visited.add(current.id)
      const nextId: string | undefined = adj.get(current.id)?.[0]
      current = nextId === undefined ? undefined : byId.get(nextId)
    }
    if (chain.length === nodes.length && !current) return serpentineGridLayout(chain, edges, maxPerRow)
  }

  // Break cycles via DFS back-edge removal so longest-path ranking terminates cleanly.
  const state = new Map<string, 0 | 1 | 2>() // 0=unvisited, 1=visiting, 2=done
  const dagOut = new Map<string, string[]>(nodes.map(n => [n.id, []]))
  const dagIn = new Map<string, string[]>(nodes.map(n => [n.id, []]))
  const dfs = (u: string): void => {
    state.set(u, 1)
    for (const v of adj.get(u) ?? []) {
      const s = state.get(v) ?? 0
      if (s === 1) continue // back-edge (cycle / bidirectional pair)
      dagOut.get(u)!.push(v)
      dagIn.get(v)!.push(u)
      if (s === 0) dfs(v)
    }
    state.set(u, 2)
  }
  for (const n of nodes) {
    if ((state.get(n.id) ?? 0) === 0) dfs(n.id)
  }

  // Longest-path layering from sources.
  const rank = new Map<string, number>()
  const memoRank = (id: string): number => {
    const cached = rank.get(id)
    if (cached !== undefined) return cached
    const parents = dagIn.get(id) ?? []
    const r = parents.length === 0 ? 0 : Math.max(...parents.map(p => memoRank(p) + 1))
    rank.set(id, r)
    return r
  }
  for (const n of nodes) memoRank(n.id)

  const maxRank = Math.max(...rank.values())
  // Group nodes by rank, splitting any over-wide rank into chunks of maxPerRow.
  const rawBuckets: GenuiDiagramNode[][] = Array.from({ length: maxRank + 1 }, () => [])
  for (const n of nodes) rawBuckets[rank.get(n.id) ?? 0]!.push(n)

  // Order each rank by average parent position (barycenter heuristic) to reduce crossings.
  const colIndex = new Map<string, number>()
  const rows: GenuiDiagramNode[][] = []
  for (const bucket of rawBuckets) {
    if (bucket.length === 0) continue
    bucket.sort((a, b) => {
      const pa = dagIn.get(a.id) ?? []
      const pb = dagIn.get(b.id) ?? []
      const avgA = pa.length > 0 ? pa.reduce((s, p) => s + (colIndex.get(p) ?? 0), 0) / pa.length : Number.POSITIVE_INFINITY
      const avgB = pb.length > 0 ? pb.reduce((s, p) => s + (colIndex.get(p) ?? 0), 0) / pb.length : Number.POSITIVE_INFINITY
      if (avgA !== avgB) return avgA - avgB
      return nodes.indexOf(a) - nodes.indexOf(b)
    })
    for (let start = 0; start < bucket.length; start += maxPerRow) {
      const slice = bucket.slice(start, start + maxPerRow)
      slice.forEach((n, idx) => colIndex.set(n.id, idx))
      rows.push(slice)
    }
  }

  const { colGap, rowGap } = dynamicSpacing(edges)
  const maxCols = Math.max(...rows.map(r => r.length))
  const totalWidth = maxCols * NODE_W + Math.max(0, maxCols - 1) * colGap
  const placedMap = new Map<string, Box>()

  rows.forEach((rowNodes, rowIdx) => {
    const rowWidth = rowNodes.length * NODE_W + Math.max(0, rowNodes.length - 1) * colGap
    const startX = MARGIN + Math.round((totalWidth - rowWidth) / 2)
    const y = MARGIN + rowIdx * (NODE_H + rowGap)
    rowNodes.forEach((node, colIdx) => {
      placedMap.set(node.id, {
        x: startX + colIdx * (NODE_W + colGap),
        y,
        w: NODE_W,
        h: NODE_H,
      })
    })
  })

  return nodes.map(node => ({
    node,
    box: placedMap.get(node.id) ?? { x: MARGIN, y: MARGIN, w: NODE_W, h: NODE_H },
  }))
}

/** Tree layout: level = depth, children fan out horizontally under the parent. */
function treeLayout(
  nodes: GenuiDiagramNode[],
  edges: readonly GenuiDiagramEdge[],
  parentOf: (id: string) => string | undefined,
): LayoutNode[] {
  const { colGap, rowGap } = dynamicSpacing(edges)
  const treeColGap = Math.min(colGap, 64)
  const byId = new Map(nodes.map(n => [n.id, n]))
  const childrenOf = new Map<string, string[]>()
  const roots: string[] = []
  for (const n of nodes) {
    const p = parentOf(n.id)
    if (p === undefined || !byId.has(p)) {
      roots.push(n.id)
    } else {
      const list = childrenOf.get(p) ?? []
      list.push(n.id)
      childrenOf.set(p, list)
    }
  }
  const placed = new Map<string, Box>()
  const depthOf = new Map<string, number>()

  // measure: leaf width = 1; parent width = sum of children widths.
  const measure = (id: string, depth: number): number => {
    depthOf.set(id, depth)
    const kids = childrenOf.get(id) ?? []
    if (kids.length === 0) return 1
    return kids.reduce((sum, k) => sum + measure(k, depth + 1), 0)
  }

  // assign: place children left→right, then center the parent above them.
  const assign = (id: string, left: number): number => {
    const depth = depthOf.get(id) ?? 0
    const kids = childrenOf.get(id) ?? []
    const w = NODE_W
    let cursor = left
    if (kids.length === 0) {
      placed.set(id, { x: left, y: MARGIN + depth * (NODE_H + rowGap), w, h: NODE_H })
      return left + w + treeColGap
    }
    for (const k of kids) cursor = assign(k, cursor)
    const first = placed.get(kids[0]!)!
    const last = placed.get(kids[kids.length - 1]!)!
    const cx = (first.x + last.x + last.w) / 2 - w / 2
    placed.set(id, { x: Math.max(left, cx), y: MARGIN + depth * (NODE_H + rowGap), w, h: NODE_H })
    return cursor
  }

  let left = MARGIN
  for (const r of roots) {
    measure(r, 0)
    left = assign(r, left)
  }
  if (placed.size !== nodes.length) return dagLayeredLayout(nodes, edges)
  return nodes.map(n => ({ node: n, box: placed.get(n.id)! }))
}

/**
 * Resolve a diagram spec into a positioned layout. `parentOf` lets tree-like
 * kinds pass their hierarchy; other rule kinds use a generic grid.
 */
function serpentineGridLayout(nodes: GenuiDiagramNode[], edges: readonly GenuiDiagramEdge[], cols = 3): LayoutNode[] {
  const { colGap, rowGap } = dynamicSpacing(edges)
  return nodes.map((node, i) => {
    const row = Math.floor(i / cols)
    const posInRow = i % cols
    // Serpentine (S-curve): even rows left→right, odd rows right→left so
    // sequential row-wrap edges drop straight down without crossing middle boxes.
    const col = row % 2 === 1 ? cols - 1 - posInRow : posInRow
    return {
      node,
      box: {
        x: MARGIN + col * (NODE_W + colGap),
        y: MARGIN + row * (NODE_H + rowGap),
        w: NODE_W,
        h: NODE_H,
      },
    }
  })
}

export function resolveLayout(
  diagram: GenuiDiagram,
  parentOf?: (id: string) => string | undefined,
): DiagramLayout {
  const nodes = diagram.nodes.slice(0, GENUI_LIMITS.maxDiagramNodes)
  const edges = (diagram.edges ?? []).slice(0, GENUI_LIMITS.maxDiagramEdges)
  const zones = (diagram.zones ?? []).slice(0, GENUI_LIMITS.maxDiagramZones)
  let placed: LayoutNode[]
  let edgeLabelCenters = new Map<number, number>()
  const hasGeometry = nodes.some(n => n.x !== undefined || n.y !== undefined || n.w !== undefined || n.h !== undefined)
  if (isCoord(diagram.kind) && (hasGeometry || zones.length)) {
    // Coordinates, sizes and zone membership belong to the author. A close
    // pair is not an instruction to replace the entire diagram's geometry.
    placed = nodes.map((node, i) => ({
      node,
      box: {
        x: node.x ?? MARGIN + (i % 3) * (ROW_NODE_W + GAP),
        y: node.y ?? MARGIN + Math.floor(i / 3) * (NODE_H + GAP),
        w: node.w ?? ROW_NODE_W,
        h: node.h ?? NODE_H,
      },
    }))
  } else if (diagram.kind === 'tree' || diagram.kind === 'org-chart' || diagram.kind === 'nested') {
    placed = treeLayout(nodes, edges, parentOf ?? (() => undefined))
  } else if (diagram.kind === 'sequence' || diagram.kind === 'flowchart') {
    const hasBranch = new Set(edges.map(e => e.from)).size < edges.length
    placed = diagram.kind === 'flowchart' && hasBranch ? dagLayeredLayout(nodes, edges) : columnLayout(nodes, edges)
  } else if (diagram.kind === 'timeline' || diagram.kind === 'line' || diagram.kind === 'scatter' || diagram.kind === 'bar') {
    const row = rowLayout(nodes, edges, zones)
    placed = row.placed
    edgeLabelCenters = row.labelCenters
  } else {
    placed = dagLayeredLayout(nodes, edges, nodes.length <= 4 ? 2 : 3)
  }

  // Canvas bounds from placed nodes before allocating outer detour corridors.
  let width = 0
  let height = 0
  for (const l of placed) {
    width = Math.max(width, l.box.x + l.box.w)
    height = Math.max(height, l.box.y + l.box.h)
  }
  for (const z of zones) {
    width = Math.max(width, (z.x ?? 0) + (z.w ?? 100))
    height = Math.max(height, (z.y ?? 0) + (z.h ?? 100))
  }

  const byId = new Map(placed.map(l => [l.node.id, l.box]))

  const edgesOut: LayoutEdge[] = edges.map((edge, index) => {
    const result: LayoutEdge = { edge, fromId: edge.from, toId: edge.to, labelCx: edgeLabelCenters.get(index) }
    const from = byId.get(edge.from)
    const to = byId.get(edge.to)
    if (!from || !to) return result
    const obstacles = placed.filter(n => n.box !== from && n.box !== to).map(n => n.box)
    const points = detourAroundNodes(from, to, obstacles)
    let cx: number
    let maskY: number
    if (points) {
      const detour = drawDetour(points)
      result.path = detour.d
      cx = detour.labelCx
      maskY = detour.labelCy - 6
      width = Math.max(width, ...points.map(p => p.x))
      height = Math.max(height, ...points.map(p => p.y))
    } else {
      const route = routeEdge(from, to)
      result.path = route.d
      const label = labelGeometry(route.a, route.b)
      cx = result.labelCx ?? label.cx
      maskY = label.maskY
    }
    if (edge.label?.trim()) {
      const w = edgeLabelMetrics(edge.label).boxWidth
      result.labelBox = { x: cx - w / 2, y: maskY, w, h: 12 }
      width = Math.max(width, w)
    }
    return result
  })
  width = Math.max(260, roundUpToGrid(width + MARGIN))
  height = Math.max(88, roundUpToGrid(height + MARGIN))

  const occupied = [...placed.map(n => n.box), ...zones.map(zoneTitleBox)]
  for (const e of edgesOut) {
    if (!e.labelBox) continue
    const box = placeLabel(e.labelBox, occupied, width, height)
      ?? { ...e.labelBox, x: Math.max(4, Math.min(width - e.labelBox.w - 4, e.labelBox.x)), y: height + 4 }
    e.labelBox = box
    height = Math.max(height, box.y + box.h + 4)
    occupied.push(box)
  }
  return { nodes: placed, edges: edgesOut, width, height }
}
