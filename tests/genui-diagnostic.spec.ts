import { describe, expect, it } from 'vitest'
import { processGenuiSpec } from '../src/client/guard.ts'
import { droppedNodeFailure, prunedNodeFailure } from '../src/plugin/genui-diagnostic.ts'

describe('genui diagnostic fields', () => {
  it('reports dropped nodes with language-neutral protocol fields', () => {
    const value = { items: [{ type: 'callout', title: 'Only title' }] }
    const result = droppedNodeFailure(processGenuiSpec(value), value)
    const text = result?.join('\n')

    expect(result).toBeDefined()
    expect(text).toContain('node=items[0]')
    expect(text).toContain('type=callout')
    expect(text).toContain('error=missing_required_field')
    expect(text).toContain('field=content')
    expect(text).toContain('written=title')
    expect(text).not.toContain('[genui-validation]')
    expect(text).not.toContain('next=fix_and_revalidate')
    expect(text).not.toContain('reply_language=conversation')
    expect(text).not.toContain('验证未通过')
    expect(text).not.toContain('缺少必填字段')
    expect(text).not.toContain('请修正')
    expect(text).not.toMatch(/[\u3400-\u9fff]/u)
  })

  it('keeps dropped diagnosis when a valid sibling of the same type exists', () => {
    const value = {
      items: [
        { type: 'stat', label: 'OK', value: '100' },
        { type: 'stat', label: 'Broken' },
      ],
    }
    const text = droppedNodeFailure(processGenuiSpec(value), value)?.join('\n')
    expect(text).toBeDefined()
    expect(text).toContain('declared=2')
    expect(text).toContain('rendered=1')
    expect(text).toContain('dropped=1')
    expect(text).toContain('node=items[1]')
    expect(text).toContain('type=stat')
    expect(text).toContain('error=missing_required_field')
    expect(text).toContain('field=value')
    expect(text).toContain('written=label')
  })

  it('keeps dropped diagnosis when another container has a valid node of the same type', () => {
    const value = {
      items: [
        { type: 'callout', content: 'Valid root callout' },
        { type: 'card', title: 'Panel', items: [{ type: 'callout', title: 'Broken nested' }] },
      ],
    }
    const text = droppedNodeFailure(processGenuiSpec(value), value)?.join('\n')
    expect(text).toBeDefined()
    expect(text).toContain('node=items[1].items[0]')
    expect(text).toContain('type=callout')
    expect(text).toContain('field=content')
    expect(text).toContain('written=title')
  })

  it('resolves nested paths and written fields inside tabs', () => {
    const value = {
      items: [
        {
          type: 'tabs',
          tabs: [
            { label: 'Tab A', items: [{ type: 'text', content: 'ok' }] },
            { label: 'Tab B', items: [{ type: 'callout', title: 'Missing content' }] },
          ],
        },
      ],
    }
    const text = droppedNodeFailure(processGenuiSpec(value), value)?.join('\n')
    expect(text).toBeDefined()
    expect(text).toContain('node=items[0].tabs[1].items[0]')
    expect(text).toContain('type=callout')
    expect(text).toContain('field=content')
    expect(text).toContain('written=title')
  })

  it('resolves nested paths and written fields inside table.details', () => {
    const value = {
      items: [
        {
          type: 'table',
          columns: ['Name'],
          rows: [['Row 1']],
          details: [[
            { type: 'text', content: 'Valid detail' },
            { type: 'stat', label: 'Missing value' },
          ]],
        },
      ],
    }
    const text = droppedNodeFailure(processGenuiSpec(value), value)?.join('\n')
    expect(text).toBeDefined()
    expect(text).toContain('node=items[0].details[0][1]')
    expect(text).toContain('type=stat')
    expect(text).toContain('field=value')
    expect(text).toContain('written=label')
  })

  it('resolves multi-level card and accordion nesting with written fields', () => {
    const value = {
      items: [
        {
          type: 'card',
          title: 'Outer',
          items: [
            {
              type: 'accordion',
              items: [
                { title: 'Section 1', items: [{ type: 'stat', label: 'Deep stat' }] },
              ],
            },
          ],
        },
      ],
    }
    const text = droppedNodeFailure(processGenuiSpec(value), value)?.join('\n')
    expect(text).toBeDefined()
    expect(text).toContain('node=items[0].items[0].items[0].items[0]')
    expect(text).toContain('type=stat')
    expect(text).toContain('field=value')
    expect(text).toContain('written=label')
  })

  it('resolves written fields for a bare single-component root', () => {
    const value = { type: 'callout', title: 'Bare broken callout' }
    const text = droppedNodeFailure(processGenuiSpec(value), value)?.join('\n')
    expect(text).toBeDefined()
    expect(text).toContain('node=items[0]')
    expect(text).toContain('type=callout')
    expect(text).toContain('field=content')
    expect(text).toContain('written=title')
  })

  it('captures no-colon field-level validation errors such as blank visual.html', () => {
    const value = {
      items: [
        { type: 'visual', html: '   ' },
        { type: 'stat', label: 'Dropped sibling' },
      ],
    }
    const processed = processGenuiSpec(value)
    const text = droppedNodeFailure(processed, value)?.join('\n')
    expect(text).toBeDefined()
    expect(text).toContain('node=items[0]')
    expect(text).toContain('type=visual')
    expect(text).toContain('error=validation_error')
    expect(text).toContain('html must be a non-empty HTML fragment')
    expect(text).toContain('written=html')
  })

  it('returns undefined from droppedNodeFailure when no repair dropped error occurred and supports prunedNodeFailure', () => {
    const value = {
      items: [
        { type: 'text', content: 'ok' },
        { type: 'chart', data: [] },
      ],
    }
    const processed = processGenuiSpec(value)
    expect(droppedNodeFailure(processed, value)).toBeUndefined()

    const pruned = prunedNodeFailure(processed, value, 1)?.join('\n')
    expect(pruned).toBeDefined()
    expect(pruned).toContain('declared=2')
    expect(pruned).toContain('rendered=1')
    expect(pruned).toContain('dropped=1')
    expect(pruned).toContain('node=items[1]')
    expect(pruned).toContain('type=chart')
    expect(pruned).toContain('data must not be empty')
    expect(pruned).toContain('written=data')
  })

  it('handles table.details overhang errors without throwing', () => {
    const value = {
      items: [
        {
          type: 'table',
          columns: ['A'],
          rows: [['1']],
          details: [[{ type: 'text', content: 'ok' }], [{ type: 'text', content: 'extra' }]],
        },
        { type: 'stat', label: 'dropped sibling' },
      ],
    }
    const text = droppedNodeFailure(processGenuiSpec(value), value)?.join('\n')
    expect(text).toBeDefined()
    expect(text).toContain('node=items[0]')
    expect(text).toContain('type=table')
    expect(text).toContain('details must not contain more entries than rows')
    expect(text).toContain('node=items[1]')
    expect(text).toContain('type=stat')
  })
})
