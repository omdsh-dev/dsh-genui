import { describe, expect, it } from 'vitest'
import { GENUI_NATIVE_TYPES } from '../src/client/genui-runtime/schema.ts'
import type { GenuiSpec } from '../src/client/spec.ts'
import {
  collectInlineContentWarnings,
  INLINE_CONTENT_CHECKED_TYPES,
  INLINE_CONTENT_EXEMPT_REASONS,
  INLINE_CONTENT_EXEMPT_TYPES,
} from '../src/plugin/inline-content-diagnostic.ts'

const CODE_FENCE = '```ts\nconst x = 1\n```'
const MD_TABLE = '| Col A | Col B |\n|---|---|\n| 1 | 2 |'

describe('inline-content-diagnostic exhaustive coverage contract', () => {
  it('classifies every GENUI_NATIVE_TYPES component into checked or explicitly exempt with no overlap', () => {
    const union = new Set([...INLINE_CONTENT_CHECKED_TYPES, ...INLINE_CONTENT_EXEMPT_TYPES])
    const overlap = [...INLINE_CONTENT_CHECKED_TYPES].filter(type => INLINE_CONTENT_EXEMPT_TYPES.has(type))
    const missing = [...GENUI_NATIVE_TYPES].filter(type => !union.has(type))
    const extra = [...union].filter(type => !GENUI_NATIVE_TYPES.has(type))

    expect(overlap).toEqual([])
    expect(missing).toEqual([])
    expect(extra).toEqual([])
    expect(union.size).toBe(GENUI_NATIVE_TYPES.size)

    for (const exemptType of INLINE_CONTENT_EXEMPT_TYPES) {
      expect(INLINE_CONTENT_EXEMPT_REASONS[exemptType as keyof typeof INLINE_CONTENT_EXEMPT_REASONS].trim()).not.toBe('')
    }
  })
})

describe('inline-content-diagnostic newly covered renderInline components', () => {
  it('diagnoses fenced code and markdown table across all 8 previously uncovered renderInline components', () => {
    const spec: GenuiSpec = {
      items: [
        {
          type: 'choices',
          title: CODE_FENCE,
          prompt: MD_TABLE,
          submit: CODE_FENCE,
          explanation: MD_TABLE,
          items: [
            { label: CODE_FENCE, hint: MD_TABLE, reason: CODE_FENCE, meta: MD_TABLE },
          ],
        },
        {
          type: 'entity-card',
          name: CODE_FENCE,
          description: MD_TABLE,
          sourceLabel: CODE_FENCE,
          metadata: [{ label: CODE_FENCE, value: MD_TABLE }],
          actions: [{ label: MD_TABLE, action: 'open' }],
        },
        {
          type: 'popover',
          label: CODE_FENCE,
          content: MD_TABLE,
        },
        {
          type: 'compare',
          title: CODE_FENCE,
          before: { src: '/a.png', caption: MD_TABLE },
          after: { src: '/b.png', caption: CODE_FENCE },
        },
        {
          type: 'blocks',
          title: CODE_FENCE,
          caption: MD_TABLE,
          rows: [
            {
              label: CODE_FENCE,
              cells: [MD_TABLE, { text: CODE_FENCE, sub: MD_TABLE }, null],
            },
          ],
        },
        {
          type: 'segmented-control',
          label: CODE_FENCE,
          options: [MD_TABLE],
        },
        {
          type: 'divider',
          label: CODE_FENCE,
        },
        {
          type: 'arrow',
          label: MD_TABLE,
        },
      ],
    }

    const warnings = collectInlineContentWarnings(spec)
    const expected = [
      // choices
      { path: 'items[0].title', kind: 'fenced_code', replacement: 'code' },
      { path: 'items[0].prompt', kind: 'markdown_table', replacement: 'table' },
      { path: 'items[0].submit', kind: 'fenced_code', replacement: 'code' },
      { path: 'items[0].explanation', kind: 'markdown_table', replacement: 'table' },
      { path: 'items[0].items[0].label', kind: 'fenced_code', replacement: 'code' },
      { path: 'items[0].items[0].hint', kind: 'markdown_table', replacement: 'table' },
      { path: 'items[0].items[0].reason', kind: 'fenced_code', replacement: 'code' },
      { path: 'items[0].items[0].meta', kind: 'markdown_table', replacement: 'table' },
      // entity-card
      { path: 'items[1].name', kind: 'fenced_code', replacement: 'code' },
      { path: 'items[1].description', kind: 'markdown_table', replacement: 'table' },
      { path: 'items[1].sourceLabel', kind: 'fenced_code', replacement: 'code' },
      { path: 'items[1].metadata[0].label', kind: 'fenced_code', replacement: 'code' },
      { path: 'items[1].metadata[0].value', kind: 'markdown_table', replacement: 'table' },
      { path: 'items[1].actions[0].label', kind: 'markdown_table', replacement: 'table' },
      // popover
      { path: 'items[2].label', kind: 'fenced_code', replacement: 'code' },
      { path: 'items[2].content', kind: 'markdown_table', replacement: 'table' },
      // compare
      { path: 'items[3].title', kind: 'fenced_code', replacement: 'code' },
      { path: 'items[3].before.caption', kind: 'markdown_table', replacement: 'table' },
      { path: 'items[3].after.caption', kind: 'fenced_code', replacement: 'code' },
      // blocks
      { path: 'items[4].title', kind: 'fenced_code', replacement: 'code' },
      { path: 'items[4].caption', kind: 'markdown_table', replacement: 'table' },
      { path: 'items[4].rows[0].label', kind: 'fenced_code', replacement: 'code' },
      { path: 'items[4].rows[0].cells[0]', kind: 'markdown_table', replacement: 'table' },
      { path: 'items[4].rows[0].cells[1].text', kind: 'fenced_code', replacement: 'code' },
      { path: 'items[4].rows[0].cells[1].sub', kind: 'markdown_table', replacement: 'table' },
      // segmented-control
      { path: 'items[5].label', kind: 'fenced_code', replacement: 'code' },
      { path: 'items[5].options[0]', kind: 'markdown_table', replacement: 'table' },
      // divider & arrow
      { path: 'items[6].label', kind: 'fenced_code', replacement: 'code' },
      { path: 'items[7].label', kind: 'markdown_table', replacement: 'table' },
    ]
    expect(warnings).toEqual(expected)
  })

  it('diagnoses the 5 newly covered fields on existing components including universal disabledReason', () => {
    const spec: GenuiSpec = {
      items: [
        { type: 'card', eyebrow: CODE_FENCE, items: [{ type: 'button', label: 'Run', disabledReason: MD_TABLE }] },
        { type: 'image', src: '/demo.png', caption: CODE_FENCE },
        {
          type: 'chart',
          data: [{ label: MD_TABLE, value: 10 }],
          series: [{ label: 'S1', data: [{ label: CODE_FENCE, value: 10 }] }],
        },
        {
          type: 'diagram',
          kind: 'flowchart',
          nodes: [{ id: 'a', label: 'A', description: CODE_FENCE, sub: MD_TABLE }],
        },
      ],
    }

    expect(collectInlineContentWarnings(spec)).toEqual([
      { path: 'items[0].eyebrow', kind: 'fenced_code', replacement: 'code' },
      { path: 'items[0].items[0].disabledReason', kind: 'markdown_table', replacement: 'table' },
      { path: 'items[1].caption', kind: 'fenced_code', replacement: 'code' },
      { path: 'items[2].data[0].label', kind: 'markdown_table', replacement: 'table' },
      { path: 'items[2].series[0].data[0].label', kind: 'fenced_code', replacement: 'code' },
      { path: 'items[3].nodes[0].description', kind: 'fenced_code', replacement: 'code' },
      { path: 'items[3].nodes[0].sub', kind: 'markdown_table', replacement: 'table' },
    ])
  })

  it('diagnoses visible labels and titles on date-picker, editor, map, gantt, and schedule', () => {
    const spec: GenuiSpec = {
      items: [
        { type: 'date-picker', label: CODE_FENCE },
        { type: 'editor', id: 'ed', label: MD_TABLE, value: `${CODE_FENCE}\n${MD_TABLE}` },
        {
          type: 'map',
          title: CODE_FENCE,
          locations: [{ id: 'l1', label: MD_TABLE, coordinates: [0, 0], description: CODE_FENCE }],
          routes: [{ id: 'r1', label: MD_TABLE, coordinates: [[0, 0], [1, 1]] }],
        },
        {
          type: 'gantt',
          title: CODE_FENCE,
          nowLabel: MD_TABLE,
          rows: [
            { label: CODE_FENCE, hint: MD_TABLE, start: '09:00', end: '10:00' },
            { group: CODE_FENCE, nowLabel: MD_TABLE, items: [{ label: CODE_FENCE, hint: MD_TABLE, start: '10:00', end: '11:00' }] },
          ],
        },
        {
          type: 'schedule',
          title: CODE_FENCE,
          axis: { start: '09:00', end: '12:00' },
          rows: [
            { label: MD_TABLE, hint: CODE_FENCE, start: '09:00', end: '10:00' },
            { group: MD_TABLE, items: [{ label: CODE_FENCE, hint: MD_TABLE, start: '10:00', end: '11:00' }] },
          ],
        },
      ],
    }

    expect(collectInlineContentWarnings(spec)).toEqual([
      { path: 'items[0].label', kind: 'fenced_code', replacement: 'code' },
      { path: 'items[1].label', kind: 'markdown_table', replacement: 'table' },
      { path: 'items[2].title', kind: 'fenced_code', replacement: 'code' },
      { path: 'items[2].locations[0].label', kind: 'markdown_table', replacement: 'table' },
      { path: 'items[2].locations[0].description', kind: 'fenced_code', replacement: 'code' },
      { path: 'items[2].routes[0].label', kind: 'markdown_table', replacement: 'table' },
      { path: 'items[3].title', kind: 'fenced_code', replacement: 'code' },
      { path: 'items[3].nowLabel', kind: 'markdown_table', replacement: 'table' },
      { path: 'items[3].rows[0].label', kind: 'fenced_code', replacement: 'code' },
      { path: 'items[3].rows[0].hint', kind: 'markdown_table', replacement: 'table' },
      { path: 'items[3].rows[1].group', kind: 'fenced_code', replacement: 'code' },
      { path: 'items[3].rows[1].nowLabel', kind: 'markdown_table', replacement: 'table' },
      { path: 'items[3].rows[1].items[0].label', kind: 'fenced_code', replacement: 'code' },
      { path: 'items[3].rows[1].items[0].hint', kind: 'markdown_table', replacement: 'table' },
      { path: 'items[4].title', kind: 'fenced_code', replacement: 'code' },
      { path: 'items[4].rows[0].label', kind: 'markdown_table', replacement: 'table' },
      { path: 'items[4].rows[0].hint', kind: 'fenced_code', replacement: 'code' },
      { path: 'items[4].rows[1].group', kind: 'markdown_table', replacement: 'table' },
      { path: 'items[4].rows[1].items[0].label', kind: 'fenced_code', replacement: 'code' },
      { path: 'items[4].rows[1].items[0].hint', kind: 'markdown_table', replacement: 'table' },
    ])
  })

  it('produces zero warnings for all 10 explicitly exempt components plus copy.text and editor.value', () => {
    const spec: GenuiSpec = {
      items: [
        { type: 'code', code: `${CODE_FENCE}\n${MD_TABLE}` },
        { type: 'mermaid', code: `${CODE_FENCE}\n${MD_TABLE}` },
        { type: 'diff', diffs: [{ path: 'a.ts', oldText: CODE_FENCE, newText: MD_TABLE }] },
        { type: 'json', value: { raw: `${CODE_FENCE}\n${MD_TABLE}` } },
        { type: 'spacer' },
        { type: 'icon', name: 'Nodes', label: `${CODE_FENCE}\n${MD_TABLE}` },
        { type: 'avatar', name: `${CODE_FENCE}\n${MD_TABLE}` },
        { type: 'file-tree', items: [{ name: `${CODE_FENCE}\n${MD_TABLE}`, type: 'file' }] },
        { type: 'x-post', author: { name: CODE_FENCE }, posts: [{ text: `${CODE_FENCE}\n${MD_TABLE}` }] },
        { type: 'linkedin-post', author: { name: MD_TABLE }, text: `${CODE_FENCE}\n${MD_TABLE}` },
        { type: 'copy', label: 'Copy snippet', text: `${CODE_FENCE}\n${MD_TABLE}` },
        { type: 'editor', id: 'draft', label: 'Plain draft', value: `${CODE_FENCE}\n${MD_TABLE}` },
      ],
    }

    expect(collectInlineContentWarnings(spec)).toEqual([])
  })
})
