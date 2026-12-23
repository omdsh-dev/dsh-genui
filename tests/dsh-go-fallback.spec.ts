import { describe, expect, it } from 'vitest'
import { compileDshGo, dualNativeFence, fitsNativeView } from '../src/plugin/dsh-go-compiler.ts'
import { toDshGoView } from '../src/plugin/dsh-go-view.ts'
import type { GenuiSpec } from '../src/client/spec.ts'
import type { HostMetric } from '../src/shared/usage.ts'

describe('Solution 4: dsh-go graceful table degradation, readable unmapped summaries & telemetry', () => {
  it('gracefully degrades table graphic cells on panel and fence while preserving main table', () => {
    const spec: GenuiSpec = {
      title: 'Service Health',
      items: [
        {
          type: 'table',
          columns: ['Service', 'Load', 'Trend'],
          types: ['text', 'bar', 'spark'],
          rows: [
            ['API Gateway', 72, [10, 20, 35]],
            ['Auth', 95, [30, 32, 34]],
          ],
        },
      ],
    }

    const panelCompiled = compileDshGo(spec, 'panel')
    expect(panelCompiled.degradations.some(d => d.kind === 'unsupported' && d.reason === 'table_details_or_graphic' && d.blocking === false)).toBe(true)
    const serialized = JSON.stringify(panelCompiled.view)
    expect(serialized).toContain('"type":"table"')
    expect(serialized).toContain('API Gateway')
    expect(serialized).toContain('网页版')

    // Tool surface keeps strict behavior (does not silently degrade)
    const toolCompiled = compileDshGo(spec, 'tool')
    expect(toolCompiled.degradations.some(d => d.kind === 'unsupported' && d.reason === 'table_details_or_graphic' && d.blocking === true)).toBe(true)
    expect(JSON.stringify(toolCompiled.view)).not.toContain('"type":"table"')
  })

  it('produces readable structured plain-text summary for unmapped components while preserving compiled.issues', () => {
    const spec: GenuiSpec = {
      title: 'Q3 Revenue Report',
      items: [
        {
          type: 'echart',
          title: 'Monthly Revenue',
          preset: 'bar',
          data: [
            { label: 'Jul', value: 100 },
            { label: 'Aug', value: 140 },
          ],
        },
        {
          type: 'mermaid',
          code: 'graph TD; A-->B;',
        },
      ],
    }

    const compiled = compileDshGo(spec, 'panel')
    // Diagnostic issues preserved for backward compatibility
    expect(compiled.issues.some(i => i.includes('echart'))).toBe(true)
    expect(compiled.issues.some(i => i.includes('mermaid'))).toBe(true)
    // Unmapped degradations recorded cleanly
    expect(compiled.degradations.some(d => d.kind === 'unmapped' && d.componentType === 'echart')).toBe(true)
    expect(compiled.degradations.some(d => d.kind === 'unmapped' && d.componentType === 'mermaid')).toBe(true)
    // User-facing fallback text in view includes structured summary
    const allText = JSON.stringify(compiled.view)
    expect(allText).toContain('Monthly Revenue')
    expect(allText).toContain('网页版')
  })

  it('reports compile-time degradation and budget-exceeded telemetry across fence, tool, and panel', () => {
    const events: HostMetric[] = []
    const count = (metric: HostMetric) => { events.push(metric) }

    // 1. Fence unmapped component + table degradation
    const fenceSpec: GenuiSpec = {
      title: 'Mixed Fence',
      items: [
        {
          type: 'table',
          columns: ['Name', 'Score'],
          types: ['text', 'bar'],
          rows: [['Alpha', 88]],
        },
        {
          type: 'echart',
          title: 'Trend',
          preset: 'line',
          data: [{ label: 'W1', value: 10 }],
        },
      ],
    }
    dualNativeFence(fenceSpec, count)
    expect(events).toContain('native.unsupported.table_details_or_graphic')
    expect(events).toContain('native.unmapped.echart')

    // 2. Tool surface budget exceeded (> 8 KiB)
    events.length = 0
    const hugeToolSpec: GenuiSpec = {
      title: 'Huge Tool',
      items: Array.from({ length: 40 }, (_, i) => ({
        type: 'text' as const,
        content: `Row ${i}: ${'A'.repeat(300)}`,
      })),
    }
    const view = toDshGoView(hugeToolSpec, count)
    expect(view).toBeNull()
    expect(events).toContain('native.budget_exceeded.tool')

    // 3. Panel budget check (> 32 KiB)
    const hugePanelSpec: GenuiSpec = {
      title: 'Huge Panel',
      items: Array.from({ length: 120 }, (_, i) => ({
        type: 'text' as const,
        content: `Row ${i}: ${'A'.repeat(400)}`,
      })),
    }
    const compiled = compileDshGo(hugePanelSpec, 'panel')
    expect(fitsNativeView(compiled.view, 'panel')).toBe(false)
  })
})
