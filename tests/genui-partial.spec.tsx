// @vitest-environment jsdom
// Partial genui parsing: while the fence body grows, finished components
// must extract and render; unfinished tails must drop.
import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MarkdownText } from './markdown-labels.tsx'
import { parsePartialGenuiSpec, collectPartialCandidates, setMaxPartialRepairAttempts, StreamingPartialScanner } from '../src/client/parse-partial.ts'
import { resolveFence } from '../src/shared/fence-resolve.ts'

afterEach(cleanup)

describe('parsePartialGenuiSpec', () => {
  it('parses a complete spec', () => {
    const spec = parsePartialGenuiSpec('{"items":[{"type":"text","content":"A"}]}')
    expect(spec?.items).toHaveLength(1)
  })

  it('wraps a single-component root into a col (documented fence vocabulary)', () => {
    // Regression: bare component bodies (no root `items`) were rejected —
    // the DOM channel kept the code block with a parse-failure warning.
    const spec = parsePartialGenuiSpec('{"type":"callout","tone":"info","title":"T","content":"c"}')
    expect(spec).not.toBeNull()
    expect(spec!.items).toHaveLength(1)
    expect((spec!.items[0] as { type: string }).type).toBe('callout')
  })

  it('hoists panel/append from a single-component root onto the wrapper', () => {
    const spec = parsePartialGenuiSpec('{"type":"text","content":"x","panel":true,"append":true}')
    expect(spec?.panel).toBe(true)
    expect(spec?.append).toBe(true)
  })

  it('still rejects non-component roots without an items array', () => {
    expect(parsePartialGenuiSpec('{"title":"x"}')).toBeNull()
    expect(parsePartialGenuiSpec('{"foo":1}')).toBeNull()
  })

  it('extracts finished components while the array is still growing', () => {
    // 第 1 个元素完成，第 2 个未写完 —— 应只返回第 1 个
    const spec = parsePartialGenuiSpec('{"items":[{"type":"text","content":"A"},{"type":"stat","labe')
    expect(spec?.items).toHaveLength(1)
    expect((spec!.items[0] as { type: string }).type).toBe('text')
  })

  it('does not expose a partial nested EChart option as a finished component', () => {
    const first = '{"type":"text","content":"A"}'
    const partialEchart = '{"type":"echart","option":{"tooltip":{"trigger":"axis"},"grid":{"left":48},"xAxis":{"type":"category","data":["质量指标记录"]}'
    const spec = parsePartialGenuiSpec(`{"items":[${first},${partialEchart}`)

    expect(spec?.items).toHaveLength(1)
    expect((spec!.items[0] as { type: string }).type).toBe('text')
  })

  it('does not render a single partial EChart before its component closes', () => {
    const partial = '{"items":[{"type":"echart","option":{"tooltip":{"trigger":"axis"},"grid":{"left":48},"xAxis":{"type":"category","data":["质量指标记录"]}'
    expect(parsePartialGenuiSpec(partial)).toBeNull()
  })

  it('waits for a bare component root instead of treating its data item as complete', () => {
    const partial = '{"type":"chart","data":[{"label":"A","value":1}'
    expect(parsePartialGenuiSpec(partial)).toBeNull()
  })

  it('extracts two finished components before the third', () => {
    const spec = parsePartialGenuiSpec('{"items":[{"type":"text","content":"A"},{"type":"stat","label":"B","value":"1"},{"type":"but')
    expect(spec?.items).toHaveLength(2)
    expect((spec!.items[0] as { type: string }).type).toBe('text')
    expect((spec!.items[1] as { type: string }).type).toBe('stat')
  })

  it('handles a trailing comma after the last finished element', () => {
    const spec = parsePartialGenuiSpec('{"items":[{"type":"text","content":"A"},')
    expect(spec?.items).toHaveLength(1)
  })

  it('returns null when no element is complete yet', () => {
    expect(parsePartialGenuiSpec('{"items":[{"type":"tex')).toBeNull()
    expect(parsePartialGenuiSpec('{"title":')).toBeNull()
  })

  it('does not choke on brackets inside strings', () => {
    const spec = parsePartialGenuiSpec('{"items":[{"type":"text","content":"a {b} [c] }"},{"type":"but')
    expect(spec?.items).toHaveLength(1)
    expect((spec!.items[0] as { content: string }).content).toBe('a {b} [c] }')
  })

  it('keeps escaping inside strings', () => {
    const spec = parsePartialGenuiSpec('{"items":[{"type":"code","code":"a \\"quote\\" b"},{"type":"di')
    expect(spec?.items).toHaveLength(1)
  })
})

describe('partial render while streaming', () => {
  it('renders finished components from an incomplete fence while streaming', () => {
    // 围栏没闭合、第 2 个组件没写完 —— 已完成的 text + stat 应渲染
    const partial = '```dsh-ui\n{"items":[{"type":"text","content":"你好"},{"type":"stat","label":"进度","value":"50%"},{"type":"but'
    const { container } = render(<MarkdownText text={partial} streaming />)
    // 已完成的组件渲染出来了
    expect(container.textContent).toContain('你好')
    expect(container.textContent).toContain('进度')
    // 未完成的按钮不渲染
    expect(container.textContent).not.toContain('button')
  })

  it('grows the render as more components complete', () => {
    const head = '```dsh-ui\n{"items":[{"type":"text","content":"A"},'
    const r1 = render(<MarkdownText text={head + '{"type":"text","content":"B"}'} streaming />)
    // 两个都完成
    expect(r1.container.textContent).toContain('A')
    expect(r1.container.textContent).toContain('B')
    r1.unmount()
    // 只有一个完成
    const r2 = render(<MarkdownText text={head} streaming />)
    expect(r2.container.textContent).toContain('A')
    expect(r2.container.textContent).not.toContain('B')
  })
})

describe('bounded repair (single scan, capped attempts)', () => {
  afterEach(() => {
    setMaxPartialRepairAttempts(32)
  })

  it('scans the pathological 24 KB / 8000-object input once, ≤32 candidates', () => {
    const items = Array.from({ length: 8000 }, (_, i) => `{"type":"text","content":"c${i}"}`).join(',')
    const raw = `{"items":[${items}`
    const { candidates, scannedChars } = collectPartialCandidates(raw)
    expect(scannedChars).toBe(raw.length) // one full pass, no re-scans
    expect(candidates.length).toBeLessThanOrEqual(32)
  })

  it('keeps total JSON.parse calls within 1 full + the repair budget', () => {
    const raw = '{"items":[' + Array.from({ length: 8000 }, (_, i) => `{"type":"text","content":"c${i}"}`).join(',') + ',"type":"bu'
    const parseSpy = vi.spyOn(JSON, 'parse')
    const result = parsePartialGenuiSpec(raw)
    expect(result).not.toBeNull()
    // The bound is an UPPER cap (1 full + the repair budget), not an exact
    // count — the pathological input usually recovers on the first candidate.
    expect(parseSpy.mock.calls.length).toBeLessThanOrEqual(33)
    parseSpy.mockRestore()
  })

  it('respects an injected smaller repair budget', () => {
    setMaxPartialRepairAttempts(4)
    const raw = '{"items":[' + Array.from({ length: 8000 }, (_, i) => `{"type":"text","content":"c${i}"}`).join(',') + ',"type":"bu'
    const parseSpy = vi.spyOn(JSON, 'parse')
    parsePartialGenuiSpec(raw)
    expect(parseSpy.mock.calls.length).toBeLessThanOrEqual(5) // 1 full + 4 repair attempts
    parseSpy.mockRestore()
  })

  it('still recovers the ordinary streaming prefixes (no regression)', () => {
    expect(parsePartialGenuiSpec('{"items":[{"type":"text","content":"A"},{"type":"stat","labe')?.items).toHaveLength(1)
    expect(parsePartialGenuiSpec('{"items":[{"type":"text","content":"A"},')?.items).toHaveLength(1)
    expect(parsePartialGenuiSpec('{"items":[{"type":"text","content":"a {b} [c] }"},{"type":"but')?.items).toHaveLength(1)
  })
})

describe('progressive inside a container', () => {
  it('shows a finished child before its container closes', () => {
    // The answer is mid-container: the col has one complete text child and the
    // second child is still being written.
    const raw = '{"items":[{"type":"col","items":[{"type":"text","content":"第一行"},{"type":"te'
    const spec = parsePartialGenuiSpec(raw)
    expect(spec).not.toBeNull()
    const col = spec!.items[0] as { type: string; items: Array<{ type: string; content?: string }> }
    expect(col.type).toBe('col')
    expect(col.items).toHaveLength(1)
    expect(col.items[0]!.content).toBe('第一行')
  })

  it('grows a card child by child instead of waiting for the closing brace', () => {
    const one = '{"items":[{"type":"card","title":"指标","items":[{"type":"stat","label":"A","value":"1"}]'
    expect((parsePartialGenuiSpec(one)!.items[0] as { items: unknown[] }).items).toHaveLength(1)

    const two = '{"items":[{"type":"card","title":"指标","items":[{"type":"stat","label":"A","value":"1"},{"type":"stat","label":"B","value":"2"}]'
    expect((parsePartialGenuiSpec(two)!.items[0] as { items: unknown[] }).items).toHaveLength(2)
  })

  it('shows finished table rows before the table closes', () => {
    const raw = '{"items":[{"type":"table","columns":["a","b"],"rows":[["1","2"]'
    const table = parsePartialGenuiSpec(raw)!.items[0] as { type: string; rows: unknown[] }
    expect(table.type).toBe('table')
    expect(table.rows).toHaveLength(1)
  })

  it('does not invent a child from a half-written object', () => {
    // The second child never closed: nothing of it may appear.
    const raw = '{"items":[{"type":"col","items":[{"type":"text","content":"完整"},{"type":"text","content":"半'
    expect((parsePartialGenuiSpec(raw)!.items[0] as { items: unknown[] }).items).toHaveLength(1)
  })
})

describe('incremental streaming scanner & repair gate', () => {
  it('scans a 15 KB multi-component spec linearly (O(N)) and skips JSON.parse on non-closing chunks', () => {
    const items = Array.from({ length: 80 }, (_, i) => ({
      type: 'card',
      title: `区块 ${i + 1}`,
      items: [
        { type: 'stat', label: `指标 ${i}`, value: `${(i + 1) * 12}ms` },
        { type: 'text', content: `详细说明内容片段 ${i}：这是一段足够长且不含闭合括号的连续文本，确保按 100 字节分片流式输入时会稳定命中无新闭合候选的纯文本增量帧，从而验证零 JSON.parse 短路优化。` },
      ],
    }))
    const full = JSON.stringify({ title: '长规范基准', items })
    expect(full.length).toBeGreaterThan(15_000)

    const scanner = new StreamingPartialScanner()
    const parseSpy = vi.spyOn(JSON, 'parse')
    let nonClosingChunks = 0
    let nonClosingParseCalls = 0
    let prevCloseCount = 0

    for (let end = 100; end <= full.length; end += 100) {
      const chunk = full.slice(0, Math.min(end, full.length))
      const slice = full.slice(Math.max(0, end - 100), Math.min(end, full.length))
      const hasCloser = slice.includes('}') || slice.includes(']')
      const callsBefore = parseSpy.mock.calls.length
      const res = scanner.parse(chunk)
      const callsDelta = parseSpy.mock.calls.length - callsBefore
      if (!hasCloser && prevCloseCount > 0) {
        nonClosingChunks++
        nonClosingParseCalls += callsDelta
      }
      if (hasCloser) prevCloseCount++
      if (res.changed) {
        expect(res.spec).toEqual(parsePartialGenuiSpec(chunk))
      }
    }
    const finalRes = scanner.parse(full)
    expect(finalRes.spec).toEqual(parsePartialGenuiSpec(full))
    expect(scanner.totalScannedChars).toBe(full.length)
    expect(nonClosingChunks).toBeGreaterThan(0)
    expect(nonClosingParseCalls).toBe(0)
    parseSpy.mockRestore()
  })

  it('resets safely on non-monotonic rewrites and leading whitespace changes', () => {
    const scanner = new StreamingPartialScanner()
    const a = '{"items":[{"type":"text","content":"第一段"}'
    expect(scanner.parse(a).spec?.items).toHaveLength(1)

    // Leading whitespace change triggers safe reset and produces identical spec.
    const withIndent = `   ${a},{"type":"text","content":"第二段"}]}`
    expect(scanner.parse(withIndent).spec).toEqual(parsePartialGenuiSpec(withIndent))

    // Non-monotonic rewrite resets cleanly.
    const rewritten = '{"items":[{"type":"stat","label":"Q1","value":"99"}]}'
    expect(scanner.parse(rewritten).spec).toEqual(parsePartialGenuiSpec(rewritten))
  })

  it('handles double-encoded JSON strings incrementally', () => {
    const inner = JSON.stringify({ items: [{ type: 'text', content: '双重编码' }] })
    const encoded = JSON.stringify(inner)
    const scanner = new StreamingPartialScanner()
    expect(scanner.parse(encoded.slice(0, 20)).spec).toBeNull()
    expect(scanner.parse(encoded).spec).toEqual(parsePartialGenuiSpec(encoded))
  })

  it('gates repairFenceJson on unclosed streaming frames with unescaped ASCII quotes, then heals on close or settle', () => {
    const brokenPrefix = '{"items":[{"type":"text","content":"对"别名路径"判定失败，正在继续输出更多文字'
    const scanner = new StreamingPartialScanner()
    const parseSpy = vi.spyOn(JSON, 'parse')

    // Unclosed streaming frame: must NOT enter repairFenceJson's multi-pass loop.
    const streamingRes = resolveFence(brokenPrefix, { settled: false, scanner })
    expect(streamingRes.spec).toBeNull()
    expect(parseSpy.mock.calls.length).toBeLessThanOrEqual(2)

    // Stateless unclosed streaming call also gates repairFenceJson.
    parseSpy.mockClear()
    const statelessRes = resolveFence(brokenPrefix, { settled: false })
    expect(statelessRes.spec).toBeNull()
    expect(parseSpy.mock.calls.length).toBeLessThanOrEqual(2)
    parseSpy.mockRestore()

    // Once the root closes, repairFenceJson heals the unescaped quotes even while streaming.
    const closed = `${brokenPrefix}"}]}`
    const closedRes = resolveFence(closed, { settled: false, scanner })
    expect(closedRes.spec?.items).toHaveLength(1)
    expect((closedRes.spec!.items[0] as { content: string }).content).toContain('别名路径')

    // Settled path heals as well and marks truncated: false for tier-1 quote repair.
    const settledRes = resolveFence(closed, { settled: true })
    expect(settledRes.spec?.items).toHaveLength(1)
    expect(settledRes.truncated).toBe(false)
  })

  it('reuses cached FenceResolution reference when streaming chunk adds no new closure', () => {
    const scanner = new StreamingPartialScanner()
    const r1 = resolveFence('{"items":[{"type":"text","content":"A"},{"type":"text","content":"hel', { settled: false, scanner })
    const r2 = resolveFence('{"items":[{"type":"text","content":"A"},{"type":"text","content":"hello world', { settled: false, scanner })
    expect(r1.spec?.items).toHaveLength(1)
    expect(r2).toBe(r1)
  })
})

describe('controlled progressive bare single-component roots & truncation flag', () => {
  it('progressively parses bare table once columns and at least one row are complete', () => {
    // Only columns so far: must wait for at least one complete row.
    expect(parsePartialGenuiSpec('{"type":"table","columns":["项","值"]')).toBeNull()
    expect(parsePartialGenuiSpec('{"type":"table","columns":["项","值"],"rows":[["A"')).toBeNull()

    // First row complete: renders immediately.
    const oneRow = parsePartialGenuiSpec('{"type":"table","columns":["项","值"],"rows":[["A","1"]')
    expect(oneRow).not.toBeNull()
    expect(oneRow!.items).toHaveLength(1)
    expect((oneRow!.items[0] as { type: string; rows: unknown[] }).type).toBe('table')
    expect((oneRow!.items[0] as { type: string; rows: unknown[] }).rows).toHaveLength(1)

    // 15-row bare table achieves first render well within <= 35% of total bytes.
    const rows = Array.from({ length: 15 }, (_, i) => [`行${i + 1}`, `${(i + 1) * 10}`])
    const fullBareTable = JSON.stringify({ type: 'table', columns: ['名称', '数值'], rows })
    let firstRenderBytes = fullBareTable.length
    for (let step = 1; step <= 20; step++) {
      const len = Math.ceil((fullBareTable.length * step) / 20)
      if (parsePartialGenuiSpec(fullBareTable.slice(0, len)) !== null) {
        firstRenderBytes = len
        break
      }
    }
    expect(firstRenderBytes / fullBareTable.length).toBeLessThanOrEqual(0.35)
  })

  it('progressively parses bare containers and lists while keeping chart/echart gated', () => {
    expect(parsePartialGenuiSpec('{"type":"card","title":"概览","items":[{"type":"text","content":"一"}')?.items).toHaveLength(1)
    expect(parsePartialGenuiSpec('{"type":"col","items":[{"type":"stat","label":"A","value":"1"}')?.items).toHaveLength(1)
    expect(parsePartialGenuiSpec('{"type":"list","items":["第一条"')).toBeNull()
    expect(parsePartialGenuiSpec('{"type":"steps","items":[{"title":"步骤一","description":"完成"}')?.items).toHaveLength(1)
    expect(parsePartialGenuiSpec('{"type":"timeline","items":[{"title":"节点一","time":"09:00"}')?.items).toHaveLength(1)

    // Guarded: bare chart & echart still wait for full closure.
    expect(parsePartialGenuiSpec('{"type":"chart","kind":"bars","data":[{"label":"A","value":1}')).toBeNull()
    expect(parsePartialGenuiSpec('{"type":"echart","option":{"xAxis":{"data":["A"]}')).toBeNull()
  })

  it('marks FenceResolution.truncated true on settled truncation and false on valid or tier-1 repaired JSON', () => {
    // 新规则：稳定态多组件围栏中第 2 项文本截断且可由 Tier-2 completeFenceJson 补全时，
    // 优先采纳完整修复结果（恢复为 2 项）并保持 truncated: true，不再早退丢弃后续组件。
    const truncated = resolveFence('{"items":[{"type":"text","content":"前序完整"},{"type":"text","content":"中途断开', { settled: true })
    expect(truncated.spec?.items).toHaveLength(2)
    expect(truncated.truncated).toBe(true)

    // 不可由 Tier-2 补全的截断（例如冒号后无值）安全回退至前序闭合前缀并保持 truncated: true。
    const unrecoverable = resolveFence('{"items":[{"type":"text","content":"前序完整"},{"type":"text","content":', { settled: true })
    expect(unrecoverable.spec?.items).toHaveLength(1)
    expect(unrecoverable.truncated).toBe(true)

    const valid = resolveFence('{"items":[{"type":"text","content":"完整"}]}', { settled: true })
    expect(valid.spec?.items).toHaveLength(1)
    expect(valid.truncated).toBe(false)

    const trailingComma = resolveFence('{"items":[{"type":"text","content":"完整"},]}', { settled: true })
    expect(trailingComma.spec?.items).toHaveLength(1)
    expect(trailingComma.truncated).toBe(false)
  })
})

describe('stratified candidate retention (top-level protection)', () => {
  it('retains top-level component closure when a subsequent nested array grows past 32 elements with an invalid escape', () => {
    for (const count of [32, 33, 100]) {
      const points = Array.from({ length: count }, (_, i) => `{"label":"P${i}","value":${i + 1}}`).join(',')
      // Subsequent chart contains an invalid escape (Windows path) and 32+ data points.
      const raw = `{"items":[{"type":"text","content":"前序摘要"},{"type":"chart","title":"C:\\Users\\bad","data":[${points}`
      const parseSpy = vi.spyOn(JSON, 'parse')
      const spec = parsePartialGenuiSpec(raw)
      expect(spec).not.toBeNull()
      expect(spec!.items).toEqual([{ type: 'text', content: '前序摘要' }])
      expect(parseSpy.mock.calls.length).toBeLessThanOrEqual(33)
      parseSpy.mockRestore()
    }
  })

  it('still streams valid deep nested table rows past 32 rows', () => {
    const rows = Array.from({ length: 45 }, (_, i) => `["R${i}","${i}"]`).join(',')
    const raw = `{"items":[{"type":"text","content":"标题"},{"type":"table","columns":["A","B"],"rows":[${rows}`
    const spec = parsePartialGenuiSpec(raw)
    expect(spec?.items).toHaveLength(2)
    expect((spec!.items[1] as { rows: unknown[] }).rows).toHaveLength(45)
  })
})
