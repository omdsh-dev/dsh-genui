import { describe, expect, it } from 'vitest'
import { compileDshGo } from '../src/plugin/dsh-go-compiler.ts'
import type { GenuiSpec } from '../src/client/spec.ts'

describe('dsh-go graceful table degradation, readable unmapped summaries', () => {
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

    // Tool surface also degrades gracefully while preserving main table
    const toolCompiled = compileDshGo(spec, 'tool')
    expect(toolCompiled.issues).toEqual([])
    expect(toolCompiled.hasEffectiveContent).toBe(true)
    expect(toolCompiled.degradations.some(d => d.kind === 'unsupported' && d.reason === 'table_details_or_graphic' && d.blocking === false)).toBe(true)
    expect(JSON.stringify(toolCompiled.view)).toContain('"type":"table"')
    expect(JSON.stringify(toolCompiled.view)).toContain('API Gateway')
    expect(JSON.stringify(toolCompiled.view)).toContain('网页版')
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
})
