import { describe, expect, it } from 'vitest'
import { analyzeGenuiPortability } from '../src/client/artifact/portability.ts'
import type { GenuiSpec } from '../src/client/spec.ts'

const report = (items: unknown[]) => analyzeGenuiPortability({ items } as GenuiSpec)

describe('GenUI standalone asset selection', () => {
  it('chooses engines only for nodes that require them', () => {
    expect(report([{ type: 'text', content: 'hello' }, { type: 'chart', data: [] }]).requiredAssets).toEqual([])
    expect(report([{ type: 'mermaid', code: 'graph TD; A-->B' }]).requiredAssets).toEqual(['mermaid'])
    expect(report([{ type: 'scene3d', meshes: [] }]).requiredAssets).toEqual(['three'])
    expect(report([{ type: 'echart', preset: 'bar' }]).requiredAssets).toEqual(['echarts-core'])
    expect(report([{ type: 'echart', preset: 'radar' }]).requiredAssets).toEqual(['echarts-full'])
    expect(report([{ type: 'mermaid', code: 'x' }, { type: 'echart', option: {} }]).requiredAssets).toEqual(['mermaid', 'echarts-full'])
  })

  it('finds nested engines and lists custom nodes, actions, and network media', () => {
    const nestedTable = { type: 'table', columns: [], rows: [], details: [[{ type: 'echart', option: {} }]] }
    const nested = { type: 'row', items: [{ type: 'card', items: [
      { type: 'tabs', tabs: [{ label: 'Graph', items: [{ type: 'accordion', items: [{ title: 'More', items: [nestedTable] }] }] }] },
      { type: 'list', items: [{ type: 'echart', preset: 'bar' }] },
      { type: 'weather', temp: 20 }, { type: 'button', label: 'Run', action: 'run' }, { type: 'image', src: 'https://example.com/image.png' },
    ] }] }
    const result = report([nested])
    expect(result.requiredAssets).toEqual(['echarts-core', 'echarts-full'])
    expect(result.customTypes).toEqual(['weather'])
    expect(result.externalMedia).toEqual(['https://example.com/image.png'])
    expect(result.hasModelActions).toBe(true)
  })

  it('lists relative media as external dependencies', () => {
    expect(report([{ type: 'image', src: '/attachments/foo.png' }, { type: 'video', src: 'media/demo.mp4', poster: 'media/poster.png' }]).externalMedia)
      .toEqual(['/attachments/foo.png', 'media/demo.mp4', 'media/poster.png'])
  })

  it('does not treat native file-tree dir/file records as custom components while still detecting real custom nodes', () => {
    const fileTree = {
      type: 'file-tree',
      items: [
        { name: 'src', type: 'dir', children: [{ name: 'app.ts', type: 'file' }] },
        { name: 'README.md', type: 'file' },
      ],
    }
    expect(report([fileTree]).customTypes).toEqual([])
    expect(report([fileTree, { type: 'card', items: [{ type: 'custom-widget' }] }]).customTypes).toEqual(['custom-widget'])
  })

  it('omits katex assets for non-math specs, code fences, inline code, escaped delimiters, and literal code nodes', () => {
    expect(report([
      { type: 'text', content: 'Price $5 and $10' },
      { type: 'text', content: 'Escaped \\$100 and \\$x\\$, inline `$x$`' },
      { type: 'text', content: 'Fenced: ```tex\n$x^2$ and $$y^2$$\n``` and ~~~\n\\(z\\)\n~~~' },
      { type: 'code', language: 'bash', code: 'echo $PATH && echo "$x$"' },
      { type: 'diff', before: '$a$', after: '$b$' },
      { type: 'json', data: { expr: '$x$' } },
    ]).requiredAssets).toEqual([])
  })

  it.each([
    { type: 'choices', items: [{ label: '$x^2$' }] },
    { type: 'choices', items: [{ label: 'A', hint: '$x^2$' }] },
    { type: 'choices', items: [{ label: 'A', meta: '$x^2$' }] },
    { type: 'choices', items: [{ label: 'A', disabled: true, reason: '$x^2$' }] },
    { type: 'list', items: [{ title: '$x^2$' }] },
    { type: 'list', items: [{ title: 'A', desc: '$x^2$' }] },
  ])('embeds both KaTeX assets when only a $type item contains math (%#)', node => {
    expect(report([node]).requiredAssets).toEqual(['katex', 'katex-style'])
  })

  it('still treats code inside a list as literal', () => {
    expect(report([{ type: 'list', items: [{ type: 'code', code: '$x^2$' }] }]).requiredAssets).toEqual([])
  })

  it('includes katex and katex-style when math appears in spec title or nested rich-text fields', () => {
    expect(analyzeGenuiPortability({ title: 'Energy $E=mc^2$', items: [] } as GenuiSpec).requiredAssets)
      .toEqual(['katex', 'katex-style'])
    expect(report([{ type: 'text', content: '$$\\frac{a}{b}$$' }]).requiredAssets)
      .toEqual(['katex', 'katex-style'])
    expect(report([{
      type: 'card',
      items: [{
        type: 'tabs',
        tabs: [{
          label: 'Tab',
          items: [{
            type: 'accordion',
            items: [{
              title: 'Details',
              items: [{ type: 'table', columns: ['Formula'], rows: [['\\(x^2 + y^2 = r^2\\)']] }],
            }],
          }],
        }],
      }],
    }]).requiredAssets).toEqual(['katex', 'katex-style'])
    expect(report([{ type: 'tabs', tabs: [{ label: '\\[a+b\\]', items: [] }] }]).requiredAssets)
      .toEqual(['katex', 'katex-style'])
    expect(report([{ type: 'accordion', items: [{ title: '$\\alpha$', items: [] }] }]).requiredAssets)
      .toEqual(['katex', 'katex-style'])
    expect(report([{ type: 'list', items: ['Item with $x_1$'] }]).requiredAssets)
      .toEqual(['katex', 'katex-style'])
  })
})
