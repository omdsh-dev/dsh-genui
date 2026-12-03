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
import {
  edgeHitsObstacles, edgeLabelMetrics, labelGeometry, routeCorridorBottom, routeCorridorRight, routeEdge, type Box,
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
  /** Vertical center of a label slot when an obstructed edge detours through an outer corridor. */
  labelCy?: number | undefined
  /** Pre-routed orthogonal SVG path when an edge detours around intermediate nodes. */
  detourPath?: string | undefined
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

const GAP = 28 // crisp vertical/horizontal spacing matching ChatGPT diagram rhythm
const NODE_W = 204
const NODE_H = 58
const MARGIN = 16

function isCoord(kind: GenuiDiagramKind): boolean {
  return COORDINATE_KINDS.includes(kind)
}

/** Simple top-down flow layout: nodes in a column, centered cleanly with label clearance. */
function columnLayout(nodes: GenuiDiagramNode[], edges: readonly GenuiDiagramEdge[]): LayoutNode[] {
  const hasLabels = edges.some(e => e.label !== undefined && e.label.trim() !== '')
  const rowGap = hasLabels ? 56 : 36
  const x = Math.max(MARGIN, Math.floor((260 - NODE_W) / 2))
  return nodes.map((node, i) => ({
    node,
    box: { x, y: MARGIN + i * (NODE_H + rowGap), w: NODE_W, h: NODE_H },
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
    const placed = { node, box: { x, y: MARGIN, w: NODE_W, h: NODE_H } }
    x += NODE_W + (gaps[i] ?? 0)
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

/** Match the opaque title plate painted by renderZone in index.tsx. */
function zoneTitleBox(zone: GenuiDiagramZone): Box {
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

/** Detect whether the graph is mostly a single sequential chain (suited to serpentine S-curve). */
function isLinearChain(nodes: readonly GenuiDiagramNode[], edges: readonly GenuiDiagramEdge[]): boolean {
  if (nodes.length < 4 || edges.length === 0) return false
  const ids = new Set(nodes.map(n => n.id))
  const inDeg = new Map<string, number>()
  const outDeg = new Map<string, number>()
  let validEdges = 0
  for (const e of edges) {
    if (!ids.has(e.from) || !ids.has(e.to) || e.from === e.to) continue
    validEdges += 1
    outDeg.set(e.from, (outDeg.get(e.from) ?? 0) + 1)
    inDeg.set(e.to, (inDeg.get(e.to) ?? 0) + 1)
  }
  if (validEdges < nodes.length - 1 || validEdges > nodes.length) return false
  for (const id of ids) {
    if ((inDeg.get(id) ?? 0) > 1 || (outDeg.get(id) ?? 0) > 1) return false
  }
  return true
}

/**
 * Topological DAG layered layout with cycle breaking, barycenter ordering,
 * centered rows, and dynamic edge-label channels. Falls back to serpentine
 * grid for pure chains or edgeless grids.
 */
function dagLayeredLayout(
  nodes: GenuiDiagramNode[],
  edges: readonly GenuiDiagramEdge[],
  maxPerRow = 3,
): LayoutNode[] {
  if (nodes.length === 0) return []
  if (isLinearChain(nodes, edges)) {
    return serpentineGridLayout(nodes, edges, nodes.length <= 4 ? 2 : 3)
  }

  const ids = new Set(nodes.map(n => n.id))
  const adj = new Map<string, string[]>(nodes.map(n => [n.id, []]))
  const rawEdges: Array<{ from: string; to: string }> = []
  for (const e of edges) {
    if (!ids.has(e.from) || !ids.has(e.to) || e.from === e.to) continue
    rawEdges.push({ from: e.from, to: e.to })
    adj.get(e.from)!.push(e.to)
  }

  if (rawEdges.length === 0) {
    return serpentineGridLayout(nodes, edges, nodes.length <= 4 ? 2 : maxPerRow)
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

  const maxRank = Math.max(0, ...rank.values())
  // If every node landed on rank 0, use serpentine grid.
  if (maxRank === 0) {
    return serpentineGridLayout(nodes, edges, nodes.length <= 4 ? 2 : maxPerRow)
  }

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

/** Layered horizontal layout (layers, pyramid, gantt phases): DAG-aware stacked rows. */
function layerLayout(nodes: GenuiDiagramNode[], edges: readonly GenuiDiagramEdge[], perRow = 3): LayoutNode[] {
  return dagLayeredLayout(nodes, edges, perRow)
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
  return nodes.map(n => ({ node: n, box: placed.get(n.id) ?? { x: MARGIN, y: MARGIN, w: NODE_W, h: NODE_H } }))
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

/** Reject LLM-guessed explicit coordinates when boxes overlap or squeeze labeled edges. */
function explicitCoordsAreHealthy(boxes: readonly Box[], hasLabels: boolean): boolean {
  const minClearance = hasLabels ? 36 : 16
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i]!
      const b = boxes[j]!
      const expandedA = {
        x: a.x - minClearance / 2,
        y: a.y - minClearance / 2,
        w: a.w + minClearance,
        h: a.h + minClearance,
      }
      if (boxesOverlap(expandedA, b)) return false
    }
  }
  return true
}

export function resolveLayout(
  diagram: GenuiDiagram,
  parentOf?: (id: string) => string | undefined,
): DiagramLayout {
  const nodes = diagram.nodes
  const edges = diagram.edges ?? []
  const hasLabels = edges.some(e => e.label !== undefined && e.label.trim() !== '')

  let placed: LayoutNode[]
  let edgeLabelCenters = new Map<number, number>()
  const hasExplicitCoords = nodes.some(n => n.x !== undefined || n.y !== undefined)
  if (isCoord(diagram.kind) && hasExplicitCoords) {
    const candidate = nodes.map((node, i) => ({
      node,
      box: {
        x: node.x ?? MARGIN + (i % 3) * (NODE_W + GAP),
        y: node.y ?? MARGIN + Math.floor(i / 3) * (NODE_H + GAP),
        w: node.w ?? NODE_W,
        h: node.h ?? NODE_H,
      },
    }))
    placed = explicitCoordsAreHealthy(candidate.map(c => c.box), hasLabels)
      ? candidate
      : dagLayeredLayout(nodes, edges, nodes.length <= 4 ? 2 : 3)
  } else if (isCoord(diagram.kind)) {
    placed = dagLayeredLayout(nodes, edges, nodes.length <= 4 ? 2 : 3)
  } else if (diagram.kind === 'tree' || diagram.kind === 'org-chart' || diagram.kind === 'nested') {
    placed = treeLayout(nodes, edges, parentOf ?? (() => undefined))
  } else if (diagram.kind === 'layers' || diagram.kind === 'pyramid' || diagram.kind === 'gantt') {
    placed = layerLayout(nodes, edges)
  } else if (diagram.kind === 'flowchart' || diagram.kind === 'process' || diagram.kind === 'sequence') {
    // Directed flows read top-down unless branching.
    placed = edges.length > nodes.length
      ? dagLayeredLayout(nodes, edges, 3)
      : columnLayout(nodes, edges)
  } else if (diagram.kind === 'timeline' || diagram.kind === 'line' || diagram.kind === 'scatter' || diagram.kind === 'bar') {
    const row = rowLayout(nodes, edges, diagram.zones ?? [])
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

  const byId = new Map(placed.map(l => [l.node.id, l.box]))
  let rightCursor = width
  let bottomCursor = height

  const edgesOut: LayoutEdge[] = edges.map((edge, index) => {
    const fromBox = byId.get(edge.from)
    const toBox = byId.get(edge.to)
    if (fromBox !== undefined && toBox !== undefined && edge.from !== edge.to) {
      const obstacles = placed
        .filter(l => l.node.id !== edge.from && l.node.id !== edge.to)
        .map(l => l.box)
      if (edgeHitsObstacles(fromBox, toBox, obstacles)) {
        const sameRow = Math.abs((fromBox.y + fromBox.h / 2) - (toBox.y + toBox.h / 2)) < Math.max(fromBox.h, toBox.h) / 2
        if (sameRow) {
          const corridorY = roundUpToGrid(bottomCursor + 24)
          const detour = routeCorridorBottom(fromBox, toBox, corridorY)
          bottomCursor = corridorY + 18
          height = Math.max(height, bottomCursor)
          return { edge, fromId: edge.from, toId: edge.to, detourPath: detour.d, labelCx: detour.labelCx, labelCy: detour.labelCy }
        }
        const halfLabelW = edge.label !== undefined && edge.label.trim() !== ''
          ? edgeLabelMetrics(edge.label).boxWidth / 2
          : 0
        const corridorX = roundUpToGrid(rightCursor + Math.max(24, halfLabelW + 14))
        const detour = routeCorridorRight(fromBox, toBox, corridorX)
        rightCursor = corridorX + Math.max(12, halfLabelW + 8)
        width = Math.max(width, rightCursor)
        return { edge, fromId: edge.from, toId: edge.to, detourPath: detour.d, labelCx: detour.labelCx, labelCy: detour.labelCy }
      }
    }
    const labelCx = edgeLabelCenters.get(index)
    return labelCx === undefined
      ? { edge, fromId: edge.from, toId: edge.to }
      : { edge, fromId: edge.from, toId: edge.to, labelCx }
  })

  width = Math.max(260, Math.ceil((width + MARGIN) / 4) * 4)
  height = Math.max(88, Math.ceil((height + MARGIN) / 4) * 4)

  return { nodes: placed, edges: edgesOut, width, height }
}
