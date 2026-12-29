// The render_ui tool definition: schema shape, execute behavior (guard-backed
// repair + caps), and the presentation projections (call/result cards + meta
// spec for the browser toolview).
import { describe, expect, it, vi } from 'vitest'
import { createRenderUiTool, createValidateDshUiTool } from '../src/plugin/tool.ts'
import { GENUI_LIMITS } from '../src/client/genui-runtime/index.ts'
import { processGenuiSpec } from '../src/client/guard.ts'

const tool = createRenderUiTool()

const text = (content: string) => ({ type: 'text', content })

describe('validated fence delivery', () => {
  it('omits redundant validated_json when an unchanged valid spec needs no native projection', async () => {
    const spec = { items: Array.from({ length: 10 }, () => ({ type: 'text', content: 'x'.repeat(1000) })) }
    const value = String(await createValidateDshUiTool().execute({ spec }))
    expect(value).toContain('status=valid')
    expect(value).toContain('next=emit_fence')
    expect(value).toContain('emit=original_spec')
    expect(value).not.toContain('native_fence_json:')
    expect(value).not.toContain('validated_json:')
  })

  it('returns normalized validated_json when alias normalization or unknown-field stripping modified the spec', async () => {
    const spec = { items: [{ type: 'callout', text: '别名归一' }] }
    const value = String(await createValidateDshUiTool().execute({ spec }))
    expect(value).toContain('status=valid')
    expect(value).toContain('next=emit_fence')
    expect(value).not.toContain('emit=original_spec')
    expect(value).not.toContain('native_fence_json:')
    const body = value.split('validated_json:\n```\n')[1]?.split('\n```')[0]
    expect(body).toBeDefined()
    expect(JSON.parse(body!)).toEqual(processGenuiSpec(spec).spec)
  })

  it('falls back to emit=original_spec when nativeProjection is enabled but the 16 KiB budget is exceeded', async () => {
    const spec = { items: Array.from({ length: 10 }, () => ({ type: 'text', content: 'x'.repeat(1000) })) }
    const value = String(await createValidateDshUiTool(true, undefined, { nativeProjection: true }).execute({ spec }))
    expect(value).toContain('next=emit_fence')
    expect(value).toContain('emit=original_spec')
    expect(value).not.toContain('native_fence_json:')
    expect(value).not.toContain('validated_json:')
  })

  it('blocks the table placeholder from the real-model failure before delivery', async () => {
    const value = String(await createValidateDshUiTool().execute({ spec: {
      items: [{ type: 'input', id: 'people', value: '8' }, { type: 'table', columns: ['人数'], rows: [['{{people}} 人']] }],
    } }))
    expect(value).toContain("references unknown computed field 'people'")
    expect(value).toContain('next=fix_and_revalidate')
    expect(value).not.toContain('validated_json:')
  })
})

describe('render_ui tool definition', () => {
  it('keeps channel selection independent of usage frequency and state persistence', () => {
    const description = JSON.stringify({ description: tool.description, parameters: tool.parameters })
    expect(description).toContain('current usage preference')
    expect(description).toContain('Both channels preserve interaction state')
    expect(description).not.toContain('USE THIS whenever')
    expect(description).not.toContain('≥3 parallel points')
  })

  it('registers under the render_ui name with an open spec argument', () => {
    expect(tool.name).toBe('render_ui')
    expect(typeof tool.description).toBe('string')
    expect(tool.description.length).toBeGreaterThan(50)
    const parameters = tool.parameters as { required?: string[]; properties?: Record<string, unknown> }
    expect(parameters.required).toContain('spec')
    const spec = parameters.properties?.spec as { type?: string } | undefined
    expect(spec).toBeDefined()
    // spec must be schema-typed as an object: a serialized JSON string (the
    // model's observed failure mode) fails argument validation early instead
    // of reaching the guard, which could not repair it anyway.
    expect(spec!.type).toBe('object')
    // The spec object carries structural hints for the tool-call bridge so it
    // can serialize the tree directly instead of falling back to an
    // OpenAI-style { arguments: "<JSON>" } wrapper (observed in the live
    // harness bridge for bare-object parameters).
    const specProps = (spec as { properties?: Record<string, unknown> }).properties
    expect(specProps).toBeDefined()
    for (const key of ['title', 'gap', 'panel', 'items']) {
      expect(specProps![key]).toBeDefined()
    }
  })

  it('declares a string output schema and a render projection', () => {
    const schema = tool.output.schema as { type?: string }
    expect(schema.type).toBe('string')
    const blocks = tool.output.render({ spec: {} }, 'ok')
    expect(blocks).toHaveLength(1)
    expect(blocks[0]!.type).toBe('text')
  })
})

describe('render_ui execute', () => {
  it('rejects oversized SVG with its path and lengths before reporting a valid delivery', async () => {
    const code = `<svg>${' '.repeat(GENUI_LIMITS.maxCode)}</svg>`
    const spec = { items: [{ type: 'svg', code }] }
    const result = String(await createValidateDshUiTool().execute({ spec }))
    expect(result).toContain('status=invalid')
    expect(result).toContain(`items[0].code length ${code.length} exceeds SVG limit ${GENUI_LIMITS.maxCode}`)
    expect(result).toContain('next=fix_and_revalidate')
    const renderResult = String(await tool.execute({ spec }))
    expect(renderResult).toContain('[genui-render]')
    expect(renderResult).toContain('status=invalid')
    expect(renderResult).toContain('exceeds SVG limit')
    expect(renderResult).toContain('next=fix_and_retry')
  })

  it('returns a render summary for a valid spec', async () => {
    const value = await tool.execute({ spec: { title: '监控面板', items: [text('a'), { type: 'stat', label: 'CPU', value: '42%' }] } })
    expect(String(value)).toContain('监控面板')
    expect(String(value)).toContain('rendered=2')
    expect(String(value)).toContain('reply_language=conversation')
  })

  it('repairs oversized specs before summarizing (caps apply)', async () => {
    const value = await tool.execute({ spec: { items: Array.from({ length: 500 }, (_, i) => text(`n${i}`)) } })
    expect(String(value)).toContain(`rendered=${GENUI_LIMITS.maxNodes}`)
  })

  it('returns a corrective message for an unusable spec', async () => {
    const invalidJson = String(await tool.execute({ spec: 'not a tree' }))
    expect(invalidJson).toContain('[genui-render]')
    expect(invalidJson).toContain('status=invalid')
    expect(invalidJson).toContain('error=invalid_json')
    expect(invalidJson).toContain('next=fix_and_retry')

    const missingItems = String(await tool.execute({ spec: {} }))
    expect(missingItems).toContain('[genui-render]')
    expect(missingItems).toContain('status=invalid')
    expect(missingItems).toContain('error=invalid_spec')
    expect(missingItems).toContain('next=fix_and_retry')
  })

  it('unwraps bridge-wrapped spec shapes (transport compatibility)', async () => {
    const spec = { title: '桥接兼容', items: [text('a')] }
    // Observed live: the bridge nests the authored `spec` object inside a
    // wrapper — the serialized text carried by { arguments: "..." } is itself
    // `{ spec: { title, gap, items } }` — so test both with and without the
    // inner `spec` key at every wrapper level.
    const nested = { spec }
    const expectOk = async (args: unknown) => {
      const value = await tool.execute(args as never)
      expect(String(value)).toContain('桥接兼容')
    }
    // Authored shape
    await expectOk({ spec })
    // Spec serialized to text
    await expectOk({ spec: JSON.stringify(spec) })
    await expectOk({ spec: JSON.stringify(nested) })
    // {arguments} wrapper with a serialized or object spec
    await expectOk({ arguments: JSON.stringify(spec) })
    await expectOk({ arguments: JSON.stringify(nested) })
    await expectOk({ arguments: spec })
    await expectOk({ arguments: nested })
    // Bare double-encoded strings
    await expectOk(JSON.stringify(spec))
    await expectOk(JSON.stringify(nested))
  })

  it('reports broken wrapped JSON as unusable instead of misparsing', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      // Corrupted mid-stream JSON (observed with large specs): the bridge
      // passed the raw broken text through; it must not crash and must not
      // pretend the spec is valid.
      const value = await tool.execute({ arguments: '{"spec": {"items": [' } as never)
      expect(String(value)).toContain('status=invalid')
      expect(String(value)).toContain('error=invalid_json')
      expect(spy).toHaveBeenCalledOnce()
      expect(String(spy.mock.calls[0]![0])).toContain('[genui-tool] spec wrapped as arguments-string')
    } finally {
      spy.mockRestore()
    }
  })

  it('rejects chart aliases and invalid data instead of silently rendering bars', async () => {
    const result = String(await tool.execute({
      spec: {
        items: [{
          type: 'chart',
          variant: 'line',
          data: [{ label: 1, value: '128' }],
        }],
      },
    }))
    expect(result).toContain('[genui-render]')
    expect(result).toContain('status=invalid')
    expect(result).toContain('error=invalid_chart_fields')
    expect(result).toContain('items[0].variant is unsupported; use kind')
    expect(result).toContain('items[0].data[0].label must be a string')
    expect(result).toContain('items[0].data[0].value must be a finite number')
    expect(result).toContain('next=fix_and_retry')
  })

  it('accepts multi-series line charts (v3) and rejects donut series', async () => {
    const rendered = String(await tool.execute({
      spec: {
        items: [{
          type: 'chart',
          kind: 'line',
          series: [
            { label: '本月', data: [{ label: '周一', value: 128 }] },
            { label: '上月', data: [{ label: '周一', value: 96 }] },
          ],
        }],
      },
    }))
    expect(rendered).toContain('status=rendered')
    const donut = String(await tool.execute({
      spec: {
        items: [{ type: 'chart', kind: 'donut', series: [{ label: 'A', data: [{ label: 'X', value: 1 }] }] }],
      },
    }))
    expect(donut).toContain('[genui-render]')
    expect(donut).toContain('status=invalid')
    expect(donut).toContain('error=invalid_chart_fields')
    expect(donut).toContain('items[0].series is only supported for bars and line')
    expect(donut).toContain('next=fix_and_retry')
  })

  it('does not green-light a dropped native image beside an opaque custom node', async () => {
    const spec = { items: [{ type: 'image' }, { type: 'custom-widget', payload: { owner: 'plugin' } }] }
    const renderValue = String(await tool.execute({ spec }))
    expect(renderValue).toContain('[genui-render]')
    expect(renderValue).toContain('status=invalid')
    expect(renderValue).toContain('declared=1')
    expect(renderValue).toContain('rendered=0')
    expect(renderValue).toContain('dropped=1')
    expect(renderValue).toContain('repair dropped')
    expect(renderValue).toContain('next=fix_and_retry')

    const value = String(await createValidateDshUiTool().execute({ spec }))
    expect(value).toContain('status=invalid')
    expect(value).not.toContain('status=valid')
  })

  it('auto-repairs trailing commas and outer Markdown fences in render_ui, and returns structured diagnostics for pie chart, partial drop, and unknown kpi-card', async () => {
    const trailingComma = '{"title":"修复测试","items":[{"type":"text","content":"ok",},],}'
    const repairedRender = String(await tool.execute({ spec: trailingComma }))
    expect(repairedRender).toContain('[genui-render]')
    expect(repairedRender).toContain('status=rendered')
    expect(repairedRender).toContain('rendered=1')
    expect(tool.output.presentationMeta!({ spec: trailingComma })).not.toBeNull()
    expect(tool.presentCall!({ spec: trailingComma })).toEqual({ card: 'generic', title: '渲染 UI：修复测试', kind: 'other' })

    const fenced = '```dsh-ui\n{"title":"围栏剥离","items":[{"type":"text","content":"ok"}]}\n```'
    const fencedRender = String(await tool.execute({ spec: fenced }))
    expect(fencedRender).toContain('status=rendered')
    expect(tool.output.presentationMeta!({ spec: fenced })).not.toBeNull()

    const pie = String(await tool.execute({
      spec: { items: [{ type: 'chart', kind: 'pie', data: [{ label: 'A', value: 1 }] }] },
    }))
    expect(pie).toContain('[genui-render]')
    expect(pie).toContain('status=invalid')
    expect(pie).toContain('error=invalid_chart_fields')
    expect(pie).toContain('kind must be bars, line, or donut')
    expect(pie).toContain('next=fix_and_retry')

    const partialDrop = String(await tool.execute({
      spec: { items: [{ type: 'text', content: 'ok' }, { type: 'stat', label: 'missing-value' }] },
    }))
    expect(partialDrop).toContain('[genui-render]')
    expect(partialDrop).toContain('status=invalid')
    expect(partialDrop).toContain('declared=2')
    expect(partialDrop).toContain('rendered=1')
    expect(partialDrop).toContain('dropped=1')
    expect(partialDrop).toContain('node=items[1]')
    expect(partialDrop).toContain('field=value')
    expect(partialDrop).toContain('next=fix_and_retry')

    const unknownComp = String(await tool.execute({
      spec: { items: [{ type: 'kpi-card', label: 'MRR', value: '10k' }] },
    }))
    expect(unknownComp).toContain('[genui-render]')
    expect(unknownComp).toContain('status=invalid')
    expect(unknownComp).toContain("unknown type 'kpi-card'")
    expect(unknownComp).toContain('next=fix_and_retry')
  })

  it('includes native-field warnings in a successful render summary', async () => {
    const value = String(await tool.execute({ spec: { items: [{ type: 'text', content: '好', extension: true }] } }))
    expect(value).toContain('status=rendered')
    expect(value).toContain('items[0].extension')
    expect(value).toContain('unknown field')
  })

  it('distinguishes an ignored canonical alias in model-facing warnings', async () => {
    const value = String(await tool.execute({
      spec: { items: [{ type: 'text', text: 'legacy', content: 'canonical' }] },
    }))
    expect(value).toContain('warning=alias_ignored')
    expect(value).toContain('canonical=items[0].content')
  })
})

describe('render_ui projections', () => {
  it('projects the repaired spec into result meta for the toolview', () => {
    const meta = tool.output.presentationMeta!({ spec: { items: [text('x'), { type: 'progress', value: 80 }] } })
    const spec = meta as { items: Array<{ type: string }> }
    expect(spec.items).toHaveLength(2)
    expect((spec.items[1] as { value: number }).value).toBe(80)
  })

  it('does not project an invalid repaired spec into result meta', () => {
    expect(tool.output.presentationMeta!({ spec: { items: [{ type: 'progress', value: 150 }] } })).toBeNull()
  })

  it('presents pending and completed cards with the spec title', () => {
    const args = { spec: { title: '订单', items: [text('a')] } }
    const call = tool.presentCall!(args)
    expect(call).not.toBeUndefined()
    expect(call!.card).toBe('generic')
    expect((call as { title: string }).title).toContain('订单')
    const result = tool.presentResult!(args, { isError: false } as never)
    expect(result).not.toBeUndefined()
    expect((result as { title: string }).title).toContain('订单')
  })

  it('falls back to generic presentation for invalid args (replay safety)', () => {
    expect(tool.presentCall!({ spec: 42 })).toBeUndefined()
    expect(tool.presentResult!({ spec: null }, { isError: false } as never)).toBeUndefined()
  })
})


describe('validate_dsh_ui tool', () => {
  const vtool = createValidateDshUiTool()

  it('explains how to keep independent tool arguments small on render_ui without duplicating onto validate_dsh_ui (#482)', () => {
    const renderTool = createRenderUiTool()
    expect(renderTool.description).toContain('Keep table cells short')
    expect(renderTool.description).toContain('separate calls')
    expect(renderTool.description).toContain('Keep linked controls together')
    expect(vtool.description).not.toContain('Keep table cells short')
    expect(createValidateDshUiTool(false).description).not.toContain('Keep table cells short')
  })

  it('registers under the validate_dsh_ui name with a string spec schema (no oneOf/bare object)', () => {
    expect(vtool.name).toBe('validate_dsh_ui')
    expect(vtool.description).toContain('dsh-ui fence')
    for (const candidate of [vtool, createValidateDshUiTool(false)]) {
      const parameters = candidate.parameters as {
        required?: string[]
        properties?: { spec?: { type?: string; oneOf?: unknown } }
      }
      expect(parameters.required).toContain('spec')
      expect(parameters.properties?.spec?.type).toBe('string')
      expect(parameters.properties?.spec?.oneOf).toBeUndefined()
    }
  })

  it('approves a valid fence body (string, outer-fenced string, or defensive object)', async () => {
    const good = '{"title":"x","items":[{"type":"text","content":"好"}]}'
    expect(String(await vtool.execute({ spec: good }))).toContain('status=valid')
    expect(String(await vtool.execute({ spec: `\`\`\`dsh-ui\n${good}\n\`\`\`` }))).toContain('status=valid')
    expect(String(await vtool.execute({ spec: JSON.parse(good) }))).toContain('status=valid')
    expect(String(await vtool.execute(good))).toContain('status=valid')
  })

  it.each([
    { type: 'list', title: '标题', items: [{ title: '条目', desc: '正文' }] },
    { type: 'chart', kind: 'bars', title: '标题', data: [{ label: 'A', value: 1 }] },
    { type: 'stat', label: '收入', value: '¥100', subtitle: '环比 +5%' },
  ])('treats stripped unknown %s fields as non-blocking warnings and returns cleaned validated_json', async node => {
    const value = String(await vtool.execute({ spec: { items: [node] } }))
    expect(value).toContain('status=valid')
    expect(value).toContain('warning=unknown_field')
    expect(value).toContain('next=emit_fence')
    expect(value).not.toContain('next=fix_and_revalidate')
    const body = value.split('validated_json:\n```\n')[1]?.split('\n```')[0]
    expect(body).toBeDefined()
    const parsed = JSON.parse(body!) as { items: Array<Record<string, unknown>> }
    expect(parsed.items[0]).not.toHaveProperty('subtitle')
    expect(parsed.items[0]).not.toHaveProperty('title')
  })

  it('normalizes aliases and strips unknown fields inside repaired_json on syntax repair', async () => {
    const value = String(await vtool.execute({
      spec: '{"items":[{"type":"callout","text":"别名正文","extra":true,}],}',
    }))
    expect(value).toContain('repair=applied')
    expect(value).toContain('warning=alias_normalized')
    expect(value).toContain('warning=unknown_field path="items[0].extra"')
    expect(value).toContain('next=emit_repaired_fence')
    expect(value).not.toContain('next=fix_and_revalidate')
    const body = value.split('repaired_json:\n```\n')[1]?.split('\n```')[0]
    expect(body).toBeDefined()
    expect(JSON.parse(body!)).toEqual({ items: [{ type: 'callout', content: '别名正文' }] })

    const withNative = String(await createValidateDshUiTool(true, undefined, { nativeProjection: true }).execute({
      spec: '{"items":[{"type":"callout","text":"别名正文",}],}',
    }))
    expect(withNative).toContain('next=emit_repaired_fence')
    const nativeBody = withNative.split('repaired_json:\n```\n')[1]?.split('\n```')[0]
    expect(nativeBody).toBeDefined()
    const nativeParsed = JSON.parse(nativeBody!) as { type?: string; items?: Array<Record<string, unknown>> }
    expect(nativeParsed.type).toBe('stack')
    expect(nativeParsed.items).toEqual([{ type: 'callout', content: '别名正文' }])
  })

  it('accepts correctly escaped quotes in supported components', async () => {
    const value = String(await vtool.execute({ spec: { items: [
      { type: 'text', content: '含有 "引号" 的正文' },
    ] } }))
    expect(value).toContain('status=valid')
    expect(value).toContain('next=emit_fence')
    expect(value).not.toContain('warning=unknown_field')
  })

  it('reports fenced code and Markdown table in canonical inline content', async () => {
    const value = String(await vtool.execute({ spec: JSON.stringify({ items: [
      { type: 'callout', tone: 'error', title: '围栏', content: '因为：```score = 1 - 0.05 × level ```于是照建不误' },
      { type: 'callout', tone: 'info', title: '表格', content: '| 配置 | 级数 |\n|---|---|\n| 破例版 | 887 |' },
    ] }) }))
    expect(value).toContain('status=valid')
    expect(value).toContain('rendered=2')
    expect(value).toContain('warning=block_markdown path=items[0].content kind=fenced_code replacement=code')
    expect(value).toContain('warning=block_markdown path=items[1].content kind=markdown_table replacement=table')
    expect(value).toContain('next=fix_and_revalidate')

    const corrected = String(await vtool.execute({ spec: { items: [
      { type: 'code', code: 'score = 1 - 0.05 × level' },
      { type: 'table', columns: ['配置', '级数'], rows: [['破例版', '887']] },
    ] } }))
    expect(corrected).toContain('status=valid')
    expect(corrected).toContain('next=emit_fence')
    expect(corrected).not.toContain('warning=block_markdown')
  })

  it('reports canonical aliases and nested component paths', async () => {
    const value = String(await vtool.execute({ spec: { items: [
      { type: 'callout', desc: '```alias```' },
      { type: 'tabs', tabs: [{ label: '页', items: [{ type: 'text', content: '~~~nested~~~' }] }] },
      { type: 'table', columns: ['列'], rows: [['值']], details: [[{ type: 'keyvalue', pairs: [{ key: '键', value: 'a | b\n---|---' }] }]] },
    ] } }))
    expect(value).toContain('warning=block_markdown path=items[0].content kind=fenced_code replacement=code')
    expect(value).toContain('warning=block_markdown path=items[1].tabs[0].items[0].content kind=fenced_code replacement=code')
    expect(value).toContain('warning=block_markdown path=items[2].details[0][0].pairs[0].value kind=markdown_table replacement=table')
    expect(value).toContain('next=fix_and_revalidate')
  })

  it('checks visible labels and table cells without scanning input values', async () => {
    const value = String(await vtool.execute({ spec: { title: '```标题```', items: [
      { type: 'button', label: '~~~操作~~~', action: '```raw```' },
      { type: 'table', columns: ['列'], rows: [['a | b\n---|---']] },
      { type: 'input', label: '输入', value: '```raw```', placeholder: '```raw```' },
    ] } }))
    expect(value).toContain('warning=block_markdown path=title kind=fenced_code replacement=code')
    expect(value).toContain('warning=block_markdown path=items[0].label kind=fenced_code replacement=code')
    expect(value).toContain('warning=block_markdown path=items[1].rows[0][0] kind=markdown_table replacement=table')
    expect(value.match(/warning=block_markdown/g)).toHaveLength(3)
  })

  it('ignores index cell content unless a detail toggle displays it', async () => {
    const ignored = String(await vtool.execute({ spec: { items: [{
      type: 'table', columns: ['序号'], types: ['index'], rows: [['```ignored```']],
    }] } }))
    expect(ignored).toContain('status=valid')
    expect(ignored).toContain('next=emit_fence')
    expect(ignored).not.toContain('warning=block_markdown')

    const visible = String(await vtool.execute({ spec: { items: [{
      type: 'table', columns: ['序号'], types: ['index'], rows: [['```visible```']],
      details: [[{ type: 'text', content: '说明' }]],
    }] } }))
    expect(visible).toContain('warning=block_markdown path=items[0].rows[0][0] kind=fenced_code replacement=code')
    expect(visible).toContain('next=fix_and_revalidate')
  })

  it('keeps raw-content data and ordinary pipes free of block Markdown warnings', async () => {
    const value = String(await vtool.execute({ spec: { items: [
      { type: 'code', code: '```js\nfoo()\n```' },
      { type: 'mermaid', code: 'graph TD\nA --> B' },
      { type: 'copy', text: '```foo```' },
      { type: 'diff', diffs: [{ path: 'a.ts', oldText: '```old```', newText: '```new```' }] },
      { type: 'json', value: { type: 'text', content: '```data```' } },
      { type: 'echart', option: { type: 'text', content: '```data```' } },
      { type: 'text', content: 'foo | bar' },
      { type: 'text', content: 'A | B\n普通第二行' },
    ] } }))
    expect(value).toContain('status=valid')
    expect(value).toContain('next=emit_fence')
    expect(value).not.toContain('warning=block_markdown')
  })

  it('reports block Markdown warnings on chart category labels as well as series labels', async () => {
    // chart.data[].label and chart.series[].data[].label are rendered through renderInline(),
    // so fenced code blocks and Markdown tables inside them are now diagnosed alongside series.label.
    const value = String(await vtool.execute({ spec: { items: [
      { type: 'chart', data: [
        { label: '版本 ```alpha```', value: 1 },
        { label: 'A | B\n---|---', value: 2 },
      ] },
      { type: 'chart', kind: 'line', series: [{ label: '版本', data: [
        { label: '~~~alpha~~~', value: 1 },
        { label: 'A | B\n---|---', value: 2 },
      ] }] },
    ] } }))
    expect(value).toContain('status=valid')
    expect(value).toContain('warning=block_markdown path=items[0].data[0].label kind=fenced_code replacement=code')
    expect(value).toContain('warning=block_markdown path=items[0].data[1].label kind=markdown_table replacement=table')
    expect(value).toContain('warning=block_markdown path=items[1].series[0].data[0].label kind=fenced_code replacement=code')
    expect(value).toContain('warning=block_markdown path=items[1].series[0].data[1].label kind=markdown_table replacement=table')
    expect(value).toContain('next=fix_and_revalidate')

    const seriesLabel = String(await vtool.execute({ spec: { items: [
      { type: 'chart', series: [{ label: '```series```', data: [{ label: '```category```', value: 1 }] }] },
    ] } }))
    expect(seriesLabel).toContain('warning=block_markdown path=items[0].series[0].label kind=fenced_code replacement=code')
    expect(seriesLabel).toContain('warning=block_markdown path=items[0].series[0].data[0].label kind=fenced_code replacement=code')
    expect(seriesLabel.match(/warning=block_markdown/g)).toHaveLength(2)
  })

  it('requires content changes after repairing JSON with block Markdown', async () => {
    const value = String(await vtool.execute({
      spec: '{"items":[{"type":"callout","content":"| A | B |\\n|---|---|\\n| x | y |"},],}',
    }))
    expect(value).toContain('repair=applied')
    expect(value).toContain('warning=block_markdown path=items[0].content kind=markdown_table replacement=table')
    expect(value).toContain('next=fix_and_revalidate')
    expect(value).not.toContain('next=emit_repaired_fence')
    expect(value).toContain('repaired_json:')
  })

  it('warns when declared components were silently dropped (issue #42)', async () => {
    // The table has no recognizable rows/columns at all: repair drops it and
    // the tool must not green-light a half-empty tree.
    const dropping = '{"items":[{"type":"table","columns":{},"rows":42},{"type":"text","content":"好"}]}'
    const value = String(await vtool.execute({ spec: dropping }))
    expect(value).toContain('status=invalid')
    expect(value).toContain('declared=2')
    expect(value).toContain('rendered=1')
    // #163 follow-up: the dropped node is named with its position and type
    // instead of only the aggregate count.
    expect(value).toContain('node=items[0]')
    expect(value).toContain('type=table')
  })

  it.each([
    // Real-session samples (2 sessions, 62 fences): the model names the field
    // by intent and the alias registry adopts it. Asserting the whole
    // validate verdict — not just the warning — pins the load-bearing claim:
    // these bodies now RENDER, so the fence cannot degrade to raw JSON.
    [{ type: 'keyvalue', items: [{ key: 'a', value: 'b' }] }, { type: 'keyvalue', pairs: [{ key: 'a', value: 'b' }] }],
    [{ type: 'callout', text: 'hello' }, { type: 'callout', content: 'hello' }],
    [{ type: 'callout', body: 'hello' }, { type: 'callout', content: 'hello' }],
    [{ type: 'code', content: 'x = 1' }, { type: 'code', code: 'x = 1' }],
    [{ type: 'mermaid', content: 'flowchart TD\n A-->B' }, { type: 'mermaid', code: 'flowchart TD\n A-->B' }],
    [{ type: 'svg', text: '<svg/>' }, { type: 'svg', code: '<svg/>' }],
    [{ type: 'copy', content: 'x = 1' }, { type: 'copy', text: 'x = 1' }],
    [{ type: 'image', url: 'https://example.com/a.png' }, { type: 'image', src: 'https://example.com/a.png' }],
  ])('adopts the model field name for %j instead of dropping the node', async (node, canonical) => {
    const value = String(await vtool.execute({ spec: { items: [node] } }))
    expect(value).toContain('status=valid')
    expect(value).toContain('warning=alias_normalized')
    expect(value).toContain('next=emit_fence')
    expect(processGenuiSpec({ items: [node] }).repaired?.items).toEqual([canonical])
  })

  it('adopts quiz title/choices and still grades against string options', async () => {
    const node = { type: 'quiz', title: '问题', choices: ['甲', '乙'] }
    const value = String(await vtool.execute({ spec: { items: [node] } }))
    expect(value).toContain('status=valid')
    // quiz repair canonicalizes options into `{label}` records (correctness
    // lives per option), so the claim under test is the adopted field names.
    expect(processGenuiSpec({ items: [node] }).repaired?.items).toEqual([
      { type: 'quiz', question: '问题', options: [{ label: '甲' }, { label: '乙' }] },
    ])
  })

  it('drops malformed tables but explains the columns/rows contract', async () => {
    // Filtering still matters: a non-2D body is not a table we can rescue.
    const value = String(await vtool.execute({ spec: '{"items":[{"type":"table","rows":42}]}' }))
    expect(value).toContain('status=invalid')
    expect(value).toContain("items[0]: type 'table' requires rows (array)")
  })

  it.each([
    [{ type: 'keyvalue', pairs: 'k=v' }, 'items[0]: type \'keyvalue\' requires pairs (array)'],
    [{ type: 'diff', items: [{ text: 'x' }] }, 'items[0].diffs[0]: requires path (a string)'],
    [{ type: 'table', columns: {}, rows: 42 }, "items[0]: type 'table' requires columns (array)"],
  ])('keeps field errors when invalid components are dropped: %j', async (node, field) => {
    const value = String(await vtool.execute({ spec: { items: [node] } }))
    expect(value).toContain('status=invalid')
    expect(value).toContain(field)
  })

  it('reports native drop counts without counting opaque custom nodes', async () => {
    const value = String(await vtool.execute({ spec: {
      items: [{ type: 'image', src: 'javascript:blocked' }, { type: 'custom-widget' }],
    } }))
    expect(value).toContain('declared=1')
    expect(value).toContain('rendered=0')
    expect(value).toContain('dropped=1')
  })

  it('names each dropped node, its type, what it wrote, and what is missing', async () => {
    // A healthy sibling must NOT be reported as dropped, and the dropped node
    // must be named with the field it actually wrote — the aggregate count
    // alone left the model guessing which component was broken.
    const value = String(await vtool.execute({ spec: {
      items: [{ type: 'callout', title: '只有标题' }, { type: 'text', content: '好' }],
    } }))
    expect(value).toContain('[genui-validation]')
    expect(value).toContain('next=fix_and_revalidate')
    expect(value).toContain('node=items[0]')
    expect(value).toContain('type=callout')
    expect(value).toContain('error=missing_required_field')
    expect(value).toContain('field=content')
    expect(value).toContain('written=title')
    expect(value).toContain('reply_language=conversation')
    expect(value).not.toContain('验证未通过')
    expect(value).not.toContain('请修正')
    expect(value).not.toContain('node=items[1]')

    // A node nested in a container keeps its full path.
    const nested = String(await vtool.execute({ spec: {
      items: [{ type: 'grid', cols: 2, items: [{ type: 'table', rows: 42 }] }],
    } }))
    expect(nested).toContain('node=items[0].items[0]')
    expect(nested).toContain('type=table')
    expect(nested).toContain('field=columns')
  })

  it('reports the chart kind contract and field-level data errors', async () => {
    const value = String(await vtool.execute({
      spec: {
        items: [{
          type: 'chart',
          variant: 'line',
          kind: 'area',
          data: [{ label: 1, value: Number.NaN }],
        }],
      },
    }))
    expect(value).toContain('error=invalid_chart_fields')
    expect(value).toContain('items[0].variant is unsupported; use kind')
    expect(value).toContain('items[0].kind must be bars, line, or donut')
    expect(value).toContain('items[0].data[0].label must be a string')
    expect(value).toContain('items[0].data[0].value must be a finite number')
  })

  it('rejects line/donut series and empty chart collections before rendering', async () => {
    // v3: line charts accept series; donut does not.
    const line = String(await vtool.execute({
      spec: {
        items: [{
          type: 'chart',
          kind: 'line',
          series: [{ label: 'A', data: [{ label: '周一', value: 128 }] }],
        }],
      },
    }))
    expect(line).toContain('status=valid')
    const donut = String(await vtool.execute({
      spec: {
        items: [{ type: 'chart', kind: 'donut', series: [{ label: 'A', data: [{ label: 'X', value: 1 }] }] }],
      },
    }))
    expect(donut).toContain('items[0].series is only supported for bars and line')

    const empty = String(await vtool.execute({
      spec: {
        items: [{
          type: 'chart',
          data: [],
          series: [{ label: 'A', data: [] }],
        }],
      },
    }))
    // `data: []` is legal for grouped bars (points live in series), so only
    // the truly empty series is reported — the chart is still rejected.
    expect(empty).toContain('items[0].series[0].data must not be empty')
    expect(empty).not.toContain('items[0].data must not be empty')

    const emptyPlain = String(await vtool.execute({
      spec: { items: [{ type: 'chart', data: [] }] },
    }))
    expect(emptyPlain).toContain('items[0].data must not be empty')

    const emptySeries = String(await vtool.execute({
      spec: { items: [{ type: 'chart', series: [] }] },
    }))
    expect(emptySeries).toContain('items[0].series must not be empty')
  })

  it('keeps chart field validation after repairing fence JSON syntax', async () => {
    const value = String(await vtool.execute({
      spec: '{"items":[{"type":"chart","variant":"line","data":[{"label":"周一","value":128}],}],}',
    }))
    expect(value).toContain('error=invalid_chart_fields')
    expect(value).toContain('items[0].variant is unsupported; use kind')
    expect(value).not.toContain('next=emit_repaired_fence')
  })

  it('allows unknown chart extension fields but native repair ignores them', async () => {
    const raw = {
      items: [{
        type: 'chart',
        kind: 'line',
        data: [{ label: '周一', value: 128, extension: true }],
        extension: { owner: 'another-plugin' },
      }],
    }
    const value = String(await vtool.execute({ spec: raw }))
    expect(value).toContain('status=valid')
    const meta = tool.output.presentationMeta!({ spec: raw }) as {
      items: Array<Record<string, unknown> & { data?: Array<Record<string, unknown>> }>
    }
    expect(meta.items[0]).not.toHaveProperty('extension')
    expect(meta.items[0]!.data?.[0]).not.toHaveProperty('extension')
  })

  it('stays green when object-shaped tables heal instead of dropping', async () => {
    const healed = '{"items":[{"type":"table","columns":[{"title":"a","key":"k"}],"data":[{"k":"v"}]}]}'
    const value = String(await vtool.execute({ spec: healed }))
    expect(value).toContain('status=valid')
  })

  it('does not mistake file-tree children for dropped components', async () => {
    const tree = '{"items":[{"type":"file-tree","items":[{"name":"src","type":"dir","children":[{"name":"a.ts","type":"file"}]}]}]}'
    const value = String(await vtool.execute({ spec: tree }))
    expect(value).toContain('status=valid')
  })

  it('reports parse failures with position and bracket counts', async () => {
    // The real-world failure: rows-array `]` emitted as `}` (stray closer).
    const bad = '{"title":"x","items":[{"type":"table","columns":["a"],"rows":[["1"]}]}]}]}'
    const value = String(await vtool.execute({ spec: bad }))
    expect(value).toContain('status=invalid')
    expect(value).toContain('error=invalid_json')
    // Bracket-count diagnostic points at the stray `}`.
    expect(value).toContain('brackets_open=')
    expect(value).toContain('braces_close=')
    // Repairable: the reply hands the model the fixed JSON instead of
    // asking it to re-author the fix by hand.
    expect(value).toContain('repair=applied')
    const match = /```\n([\s\S]*)\n```/.exec(value)
    expect(match).not.toBeNull()
    expect(() => JSON.parse(match![1]!)).not.toThrow()
  })

  it('rejects JSON that parses but is not a GenUI spec', async () => {
    const value = String(await vtool.execute({ spec: '{"a":1}' }))
    expect(value).toContain('status=invalid')
    expect(value).toContain('items')
  })

  it('rejects a missing spec argument', async () => {
    const value = String(await vtool.execute({}))
    expect(value).toContain('status=invalid')
    expect(value).toContain('error=missing_spec')
  })

  it('reports MISSING closers in the right direction (缺 not 多)', async () => {
    const value = String(await vtool.execute({ spec: '{"items": [{"type": "text"' }))
    expect(value).toContain('brace_delta=2')
    expect(value).toContain('brace_action=add:2')
  })

  it('reports EXTRA closers in the right direction (多 not 缺)', async () => {
    const value = String(await vtool.execute({ spec: '{"items": []}}' }))
    expect(value).toContain('brace_delta=-1')
    expect(value).toContain('brace_action=remove:1')
  })

  it('counts nodes inside tabs like the panel fold does', async () => {
    const spec = {
      items: [{ type: 'tabs', tabs: [
        { label: 'A', items: [text('a1'), text('a2')] },
        { label: 'B', items: [text('b1')] },
      ] }],
    }
    // 1 tabs node + 3 inner nodes = 4 (the old local counter said 1).
    const value = String(await tool.execute({ spec }))
    expect(value).toContain('rendered=4')
    const vv = String(await vtool.execute({ spec: JSON.stringify(spec) }))
    expect(vv).toContain('rendered=4')
  })

  it('returns the AUTO-REPAIRED JSON when the body is repairable', async () => {
    // trailing comma + missing closing brackets — tier-1/tier-2 heal it.
    const bad = '{"items":[{"type":"text","content":"你好"},],'
    const value = String(await vtool.execute({ spec: bad }))
    expect(value).toContain('repair=applied')
    expect(value).toContain('next=emit_repaired_fence')
    // the repaired body appears verbatim and parses
    const match = /```\n([\s\S]*)\n```/.exec(value)
    expect(match).not.toBeNull()
    const repaired = match![1]!
    expect(() => JSON.parse(repaired)).not.toThrow()
    expect(repaired).toContain('"content":"你好"')
    expect(repaired).not.toMatch(/,\]/)
  })

  it('returns repaired JSON with a literal Windows path (issue #467)', async () => {
    const raw = String.raw`{"title":"stm32 资料\参考手册\ 现在的内容","items":[{"type":"list","items":["a"]}]}`
    const value = String(await vtool.execute({ spec: raw }))
    expect(value).toContain('repair=applied')
    expect(value).toContain('next=emit_repaired_fence')
    const match = /```\n([\s\S]*?)\n```/.exec(value)
    expect(match).not.toBeNull()
    expect(JSON.parse(match![1]!).title).toBe(String.raw`stm32 资料\参考手册\ 现在的内容`)
  })

  it('keeps process warnings when repaired JSON becomes valid', async () => {
    const value = String(await vtool.execute({
      spec: '{"items":[{"type":"text","text":"legacy","content":"canonical","extension":true},],}',
    }))
    expect(value).toContain('repair=applied')
    expect(value).toContain('items[0].text')
    expect(value).toContain('warning=alias_ignored')
    expect(value).toContain('items[0].extension')
  })

  it('keeps the diagnostics-only reply when the body cannot be repaired', async () => {
    const value = String(await vtool.execute({ spec: '{"items": [{"type": "tex' }))
    // Completable into valid JSON, so the unified post-repair pipeline reports the dropped node
    // and attaches repaired_json instead of falling through to repair=failed.
    expect(value).toContain('repair=applied')
    expect(value).toContain('repaired_json:')
    expect(value).toContain('next=fix_and_revalidate')
    expect(value).not.toContain('repair=failed')

    const bad = '{"title": "x", garbage'
    const v2 = String(await vtool.execute({ spec: bad }))
    expect(v2).toContain('repair=failed')
    expect(v2).toMatch(/likely_causes=.*unescaped_backslash/)
  })

  it('preserves non-chart spec and dropped-node diagnostics after repairing JSON syntax', async () => {
    const statMissingValue = String(await vtool.execute({
      spec: '{"items":[{"type":"stat","label":"QPS",},],}',
    }))
    expect(statMissingValue).toContain('status=invalid')
    expect(statMissingValue).toContain('node=items[0]')
    expect(statMissingValue).toContain('type=stat')
    expect(statMissingValue).toContain('field=value')
    expect(statMissingValue).toContain('repair=applied')
    expect(statMissingValue).toContain('repaired_json:')
    expect(statMissingValue).toContain('next=fix_and_revalidate')
    expect(statMissingValue).not.toContain('repair=failed')

    const calloutUnclosed = String(await vtool.execute({
      spec: '{"items":[{"type":"callout","title":"Note"',
    }))
    expect(calloutUnclosed).toContain('node=items[0]')
    expect(calloutUnclosed).toContain('type=callout')
    expect(calloutUnclosed).toContain('field=content')
    expect(calloutUnclosed).toContain('repair=applied')
    expect(calloutUnclosed).toContain('repaired_json:')
    expect(calloutUnclosed).not.toContain('repair=failed')

    const fullWidthTableInvalidRows = String(await vtool.execute({
      spec: '{"items"：[{"type"："table"，"columns"：["A"]，"rows"：42}]}',
    }))
    expect(fullWidthTableInvalidRows).toContain('node=items[0]')
    expect(fullWidthTableInvalidRows).toContain('type=table')
    expect(fullWidthTableInvalidRows).toContain('repair=applied')
    expect(fullWidthTableInvalidRows).toContain('repaired_json:')
    expect(fullWidthTableInvalidRows).not.toContain('repair=failed')

    const unknownComputed = String(await vtool.execute({
      spec: '{"items":[{"type":"text","content":"{{missing_metric}}",},]}',
    }))
    expect(unknownComputed).toContain('error=invalid_spec')
    expect(unknownComputed).toContain('missing_metric')
    expect(unknownComputed).toContain('repair=applied')
    expect(unknownComputed).toContain('repaired_json:')
    expect(unknownComputed).toContain('next=fix_and_revalidate')
    expect(unknownComputed).not.toContain('repair=failed')

    const missingItems = String(await vtool.execute({
      spec: '{"title":"No items",}',
    }))
    expect(missingItems).toContain('error=invalid_spec')
    expect(missingItems).toContain('spec.items must be an array')
    expect(missingItems).toContain('repair=applied')
    expect(missingItems).toContain('repaired_json:')
    expect(missingItems).toContain('next=fix_and_revalidate')
    expect(missingItems).not.toContain('repair=failed')
  })

  it('reports dropped-node diagnosis for same-type siblings and nested tabs end-to-end', async () => {
    const value = String(await vtool.execute({
      spec: {
        items: [
          { type: 'stat', label: 'Good', value: '1' },
          { type: 'tabs', tabs: [{ label: 'T1', items: [{ type: 'stat', label: 'Bad nested' }] }] },
        ],
      },
    }))
    expect(value).toContain('status=invalid')
    expect(value).toContain('node=items[1].tabs[0].items[0]')
    expect(value).toContain('type=stat')
    expect(value).toContain('field=value')
    expect(value).toContain('written=label')
  })

  it('attaches non-blocking block_markdown soft warnings on render_ui while keeping status=rendered', async () => {
    const result = String(await tool.execute({
      spec: {
        items: [
          { type: 'callout', content: '```js\nfoo()\n```' },
          { type: 'popover', label: 'Info', content: '| A | B |\n|---|---|\n| 1 | 2 |' },
        ],
      },
    }))
    expect(result).toContain('[genui-render]')
    expect(result).toContain('status=rendered')
    expect(result).toContain('warning=block_markdown path=items[0].content kind=fenced_code replacement=code')
    expect(result).toContain('warning=block_markdown path=items[1].content kind=markdown_table replacement=table')
  })

  it('emits non-blocking efficiency warnings for single-child card, dual focal point, and repeated computed field', async () => {
    const singleChild = String(await vtool.execute({
      spec: { items: [{ type: 'card', items: [{ type: 'stat', label: 'A', value: '1' }] }] },
    }))
    expect(singleChild).toContain('status=valid')
    expect(singleChild).toContain('next=emit_fence')
    expect(singleChild).toContain('warning=efficiency kind=single_child_card')

    // card with tone + single list is a semantic container and must NOT trigger single_child_card.
    const toneList = String(await vtool.execute({
      spec: { items: [{ type: 'card', title: '风险', tone: 'warning', items: [{ type: 'list', items: ['a', 'b'] }] }] },
    }))
    expect(toneList).toContain('status=valid')
    expect(toneList).not.toContain('single_child_card')

    const dualFocal = String(await vtool.execute({
      spec: { items: [{ type: 'hero', title: '封面' }, { type: 'stat', label: '主指标', value: '99%', size: 'hero' }] },
    }))
    expect(dualFocal).toContain('status=valid')
    expect(dualFocal).toContain('next=emit_fence')
    expect(dualFocal).toContain('warning=efficiency kind=dual_focal_point')

    const repeated = String(await vtool.execute({
      spec: {
        computed: [{ id: 'total', expr: 'price * 2' }],
        items: [
          { type: 'input', id: 'price', value: '10' },
          { type: 'stat', label: '总价', value: '{{total}}' },
          { type: 'text', content: '合计 {{total}}' },
          { type: 'table', columns: ['项目', '金额'], rows: [['总计', '{{total}}']] },
        ],
      },
    }))
    expect(repeated).toContain('status=valid')
    expect(repeated).toContain('next=emit_fence')
    expect(repeated).toContain('warning=efficiency kind=repeated_computed_field')
  })

  it('emits matching non-blocking efficiency warnings on render_ui while keeping status=rendered', async () => {
    const singleChild = String(await tool.execute({
      spec: { items: [{ type: 'card', items: [{ type: 'stat', label: 'A', value: '1' }] }] },
    }))
    expect(singleChild).toContain('[genui-render]')
    expect(singleChild).toContain('status=rendered')
    expect(singleChild).toContain('warning=efficiency kind=single_child_card')

    const titledTableCard = String(await tool.execute({
      spec: { items: [{ type: 'card', title: '指标表', items: [{ type: 'table', columns: ['指标'], rows: [['CPU']] }] }] },
    }))
    expect(titledTableCard).toContain('status=rendered')
    expect(titledTableCard).toContain('warning=efficiency kind=single_child_card')

    const dualFocal = String(await tool.execute({
      spec: { items: [{ type: 'hero', title: '封面' }, { type: 'stat', label: '主指标', value: '99%', size: 'hero' }] },
    }))
    expect(dualFocal).toContain('status=rendered')
    expect(dualFocal).toContain('warning=efficiency kind=dual_focal_point')

    const repeated = String(await tool.execute({
      spec: {
        computed: [{ id: 'total', expr: 'price * 2' }],
        items: [
          { type: 'input', id: 'price', value: '10' },
          { type: 'stat', label: '总价', value: '{{total}}' },
          { type: 'text', content: '合计 {{total}}' },
          { type: 'table', columns: ['项目', '金额'], rows: [['总计', '{{total}}']] },
        ],
      },
    }))
    expect(repeated).toContain('status=rendered')
    expect(repeated).toContain('warning=efficiency kind=repeated_computed_field')
  })
})
