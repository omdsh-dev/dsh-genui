import { describe, expect, it } from 'vitest'
import type { GenuiDiagram, GenuiDiagramEdge, GenuiDiagramKind } from '../src/client/spec.ts'
import { detourAroundNodes, edgeLabelMetrics } from '../src/client/blocks/diagram/geometry.ts'
import { resolveLayout } from '../src/client/blocks/diagram/layout.ts'

const nodes: GenuiDiagram['nodes'] = [
  { id: 'a', label: 'A' },
  { id: 'b', label: 'B' },
  { id: 'c', label: 'C' },
]

function createDiagram(
  kind: GenuiDiagramKind,
  edges: GenuiDiagramEdge[] = [],
  zones?: GenuiDiagram['zones'],
): GenuiDiagram {
  return {
    type: 'diagram',
    kind,
    nodes,
    edges,
    ...(zones === undefined ? {} : { zones }),
  }
}

function nodeXs(diagram: GenuiDiagram): number[] {
  return resolveLayout(diagram).nodes.map(item => item.box.x)
}

describe('horizontal diagram edge-label spacing', () => {
  it('measures CJK, Latin, mixed text, and emoji graphemes with the renderer typography', () => {
    expect(edgeLabelMetrics('中文测试')).toEqual({ textWidth: 33.5, boxWidth: 41.5 })
    expect(edgeLabelMetrics('实时同步到下游并写入归档库里')).toEqual({ textWidth: 118.5, boxWidth: 126.5 })
    expect(edgeLabelMetrics('ABCDEFGHIJKLMN')).toEqual({ textWidth: 73.7, boxWidth: 81.7 })
    expect(edgeLabelMetrics('ABCDE')).toEqual({ textWidth: 26, boxWidth: 34 })
    expect(edgeLabelMetrics('A中B').textWidth).toBeCloseTo(18.6)
    expect(edgeLabelMetrics('A👩‍💻B').textWidth).toBeCloseTo(18.6)
  })

  it('keeps the 32px minimum gap when labels fit', () => {
    expect(nodeXs(createDiagram('timeline'))).toEqual([40, 200, 360])
    expect(nodeXs(createDiagram('timeline', [{ from: 'a', to: 'b', label: 'OK' }]))).toEqual([40, 200, 360])
  })

  it('expands only the gap required by a long adjacent label', () => {
    const diagram = createDiagram('timeline', [{ from: 'a', to: 'b', label: '实时同步到下游并写入归档库里' }])
    const layout = resolveLayout(diagram)
    expect(nodeXs(diagram)).toEqual([40, 308, 468])
    expect(layout.width).toBe(636)
    expect(layout.edges[0]?.labelCx).toBe(238)
    expect(layout.nodes[2]?.box.x).toBe(468)
  })

  it('uses the same width calculation for four-character and fourteen-character CJK labels', () => {
    const short = resolveLayout(createDiagram('timeline', [{ from: 'a', to: 'b', label: '中文测试' }]))
    const long = resolveLayout(createDiagram('timeline', [{ from: 'a', to: 'b', label: '实时同步到下游并写入归档库里' }]))
    expect(short.nodes[1]?.box.x).toBe(224)
    expect(long.nodes[1]?.box.x).toBe(308)
  })

  it('widens only the gaps containing long labels and keeps the canvas at the calculated bounds', () => {
    const label = '实时同步到下游并写入归档库里'
    const diagram: GenuiDiagram = {
      type: 'diagram',
      kind: 'timeline',
      nodes,
      edges: [
        { from: 'a', to: 'b', label },
        { from: 'b', to: 'c', label },
      ],
    }
    const layout = resolveLayout(diagram)
    expect(nodeXs(diagram)).toEqual([40, 308, 576])
    expect(layout.width).toBe(744)
  })

  it('keeps the nine-node limit while sizing all eight labelled gaps', () => {
    const manyNodes = Array.from({ length: 9 }, (_unused, index) => ({ id: `node-${index}`, label: `Node ${index}` }))
    const manyEdges = Array.from({ length: 8 }, (_unused, index) => ({ from: `node-${index}`, to: `node-${index + 1}`, label: '实时同步到下游并写入归档库里' }))
    const diagram: GenuiDiagram = { type: 'diagram', kind: 'timeline', nodes: manyNodes, edges: manyEdges }
    expect(resolveLayout(diagram).width).toBe(2352)
  })

  it('allocates separate slots for multiple labels connecting the same adjacent nodes', () => {
    const label = '实时同步到下游并写入归档库里'
    const layout = resolveLayout(createDiagram('timeline', [
      { from: 'a', to: 'b', label },
      { from: 'b', to: 'a', label },
    ]))
    const metrics = edgeLabelMetrics(label)
    const firstCenter = layout.edges[0]?.labelCx ?? 0
    const secondCenter = layout.edges[1]?.labelCx ?? 0
    const firstRight = firstCenter + metrics.boxWidth / 2
    const secondLeft = secondCenter - metrics.boxWidth / 2
    expect(layout.nodes[1]?.box.x).toBe(444)
    expect(secondLeft - firstRight).toBeCloseTo(8)
    expect(firstCenter).toBeLessThan(secondCenter)
  })

  it('uses label-aware gaps for all four horizontal diagram kinds', () => {
    const edges: GenuiDiagramEdge[] = [{ from: 'a', to: 'b', label: '实时同步到下游并写入归档库里' }]
    for (const kind of ['timeline', 'line', 'scatter', 'bar'] satisfies GenuiDiagramKind[]) {
      expect(nodeXs(createDiagram(kind, edges))).toEqual([40, 308, 468])
    }
  })

  it('does not change the spacing for non-adjacent edges', () => {
    expect(nodeXs(createDiagram('timeline', [
      { from: 'a', to: 'c', label: '实时同步到下游并写入归档库里' },
    ]))).toEqual([40, 200, 360])
  })

  it('keeps zone membership unchanged when widening a gap would move a node out', () => {
    const diagram = createDiagram('timeline', [
      { from: 'a', to: 'b', label: '实时同步到下游并写入归档库里' },
    ], [{ label: 'DATA', x: 230, y: 0, w: 100, h: 150 }])
    const layout = resolveLayout(diagram)
    expect(nodeXs(diagram)).toEqual([40, 200, 360])
    expect(layout.edges[0]?.labelCx).toBeUndefined()
  })

  it('rejects a candidate whose label mask would overlap a zone title plate', () => {
    const diagram = createDiagram('timeline', [
      { from: 'a', to: 'b', label: '实时同步到下游并写入归档库里' },
    ], [{ label: 'DATA', x: 134, y: 48, w: 100, h: 100 }])
    const layout = resolveLayout(diagram)
    expect(nodeXs(diagram)).toEqual([40, 200, 360])
    expect(layout.edges[0]?.labelCx).toBeUndefined()
  })
})

describe('directed diagram layout', () => {
  it('keeps authored positions, dimensions and zones when close nodes have labelled edges', () => {
    const spec: GenuiDiagram = { type: 'diagram', kind: 'architecture',
      nodes: [{ id: 'a', label: '入口', x: 40, y: 40, w: 96, h: 40 },
        { id: 'b', label: '出口', x: 144, y: 40, w: 80, h: 48 }],
      edges: [{ from: 'a', to: 'b', label: '审批' }], zones: [{ label: '边界', x: 0, y: 0, w: 420, h: 180 }] }
    const layout = resolveLayout(spec)
    expect(layout.nodes.map(n => n.box)).toEqual([{ x: 40, y: 40, w: 96, h: 40 }, { x: 144, y: 40, w: 80, h: 48 }])
    expect(layout.width).toBeGreaterThanOrEqual(420)
    expect(layout.height).toBeGreaterThanOrEqual(180)
    const sized = resolveLayout({ ...spec, zones: [], nodes: [{ id: 'a', label: '入口', w: 112, h: 36 }] })
    expect(sized.nodes[0]?.box).toMatchObject({ w: 112, h: 36 })
  })

  it('folds a shuffled chain in connection order and places sibling branches together', () => {
    const chain = resolveLayout({ type: 'diagram', kind: 'layers',
      nodes: ['c', 'b', 'd', 'a'].map(id => ({ id, label: id })),
      edges: [{ from: 'a', to: 'b' }, { from: 'b', to: 'c' }, { from: 'c', to: 'd' }] })
    const box = (id: string) => chain.nodes.find(n => n.node.id === id)!.box
    expect(box('a').x).toBeLessThan(box('b').x)
    expect(box('a').y).toBe(box('b').y)
    expect(box('b').x).toBe(box('c').x)
    expect(box('b').y).toBeLessThan(box('c').y)
    expect(box('d').x).toBeLessThan(box('c').x)
    const branch = resolveLayout(createDiagram('flowchart', [{ from: 'a', to: 'b' }, { from: 'a', to: 'c' }]))
    const [parent, left, right] = branch.nodes.map(n => n.box)
    expect(left!.y).toBe(right!.y)
    expect(left!.y).toBeGreaterThan(parent!.y)
    expect(left!.x + left!.w).toBeLessThan(right!.x)
  })

  it('clears the intermediate node and the neighbors beside both endpoints', () => {
    const spec: GenuiDiagram = { type: 'diagram', kind: 'architecture',
      nodes: [['a', 40, 40], ['b', 148, 40], ['c', 40, 152], ['d', 40, 264], ['e', 148, 264]]
        .map(([id, x, y]) => ({ id: String(id), label: String(id), x: Number(x), y: Number(y), w: 96, h: 60 })),
      edges: [{ from: 'a', to: 'd', label: '跨层归档' }] }
    const { nodes: items, edges, width, height } = resolveLayout(spec)
    const [from, bySource, intermediate, to, byTarget] = items.map(n => n.box)
    const obstacles = [bySource!, intermediate!, byTarget!]
    const points = detourAroundNodes(from!, to!, obstacles)!
    expect(edges[0]?.path).toBeDefined()
    expect(points.length).toBeGreaterThan(2)
    for (const [i, p] of points.entries()) {
      expect(p.x).toBeGreaterThanOrEqual(0)
      expect(p.y).toBeGreaterThanOrEqual(0)
      expect(p.x).toBeLessThan(width)
      expect(p.y).toBeLessThan(height)
      if (!i) continue
      const prev = points[i - 1]!
      expect(p.x === prev.x || p.y === prev.y).toBe(true)
      for (const obstacle of obstacles) {
        expect(Math.max(p.x, prev.x) <= obstacle.x || Math.min(p.x, prev.x) >= obstacle.x + obstacle.w
          || Math.max(p.y, prev.y) <= obstacle.y || Math.min(p.y, prev.y) >= obstacle.y + obstacle.h).toBe(true)
      }
    }
  })

  it('routes a loop back to a different port of the same node', () => {
    const { nodes: items, edges } = resolveLayout(createDiagram('state', [{ from: 'a', to: 'a', label: '重试' }]))
    const [first, ...others] = items.map(n => n.box)
    const points = detourAroundNodes(first!, first!, others)!
    expect(points[0]).not.toEqual(points.at(-1))
    expect(edges[0]?.path).toContain(' Q ')
  })
})
