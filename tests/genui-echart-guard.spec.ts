// GenUI echart guard: preset whitelist, height clamping, option sanitization
// (XSS filter, tooltip renderMode, array/node budget), and node rejection.
// Pure node tests — no DOM.
import { describe, expect, it } from 'vitest'
import { processGenuiSpec, repairGenuiSpec } from '../src/client/guard.ts'
import { GENUI_LIMITS } from '../src/client/genui-runtime/index.ts'

const echart = (props: Record<string, unknown> = {}) => ({ type: 'echart', ...props })

describe('repairGenuiSpec: echart preset whitelist', () => {
  it('preserves wordCloud in both preset and full option modes', () => {
    const spec = repairGenuiSpec({ items: [
      echart({ preset: 'wordCloud', data: [{ label: '系统', value: 80 }] }),
      echart({ option: { series: [{ type: 'wordCloud', data: [{ name: '系统', value: 80 }] }] } }),
    ] })!
    expect(spec.items[0]).toMatchObject({ preset: 'wordCloud', data: [{ label: '系统', value: 80 }] })
    expect(spec.items[1]).toMatchObject({ option: { series: [{ type: 'wordCloud', data: [{ name: '系统', value: 80 }] }] } })
  })

  it('accepts all five valid presets', () => {
    for (const preset of ['bar', 'line', 'area', 'pie', 'scatter'] as const) {
      const spec = repairGenuiSpec({ items: [echart({ preset, data: [{ label: 'a', value: 1 }] })] })
      expect(spec?.items).toHaveLength(1)
      expect((spec?.items[0] as { preset: string }).preset).toBe(preset)
    }
  })

  it('drops invalid preset values (kept undefined, node survives via data)', () => {
    const spec = repairGenuiSpec({ items: [echart({ preset: 'bubble', data: [{ label: 'a', value: 1 }] })] })
    expect(spec?.items).toHaveLength(1)
    expect((spec?.items[0] as { preset?: string }).preset).toBeUndefined()
  })
})

describe('repairGenuiSpec: echart height clamping', () => {
  it('clamps height into 100–800', () => {
    const spec = repairGenuiSpec({ items: [
      echart({ preset: 'bar', height: 50, data: [{ label: 'a', value: 1 }] }),
      echart({ preset: 'bar', height: 9999, data: [{ label: 'a', value: 1 }] }),
      echart({ preset: 'bar', height: 300, data: [{ label: 'a', value: 1 }] }),
    ] })
    expect((spec?.items[0] as { height: number }).height).toBe(100)
    expect((spec?.items[1] as { height: number }).height).toBe(800)
    expect((spec?.items[2] as { height: number }).height).toBe(300)
  })

  it('defaults height when absent', () => {
    const spec = repairGenuiSpec({ items: [echart({ preset: 'bar', data: [{ label: 'a', value: 1 }] })] })
    expect((spec?.items[0] as { height?: number }).height).toBeUndefined()
  })
})

describe('repairGenuiSpec: echart node rejection', () => {
  it('drops an echart with no option, data, or series', () => {
    const spec = repairGenuiSpec({ items: [
      echart(),
      echart({ preset: 'bar' }), // preset alone without data/series
    ] })
    expect(spec?.items).toHaveLength(0)
  })

  it('keeps a series-only echart', () => {
    const spec = repairGenuiSpec({ items: [
      echart({ preset: 'bar', series: [{ label: 's', data: [{ label: 'a', value: 1 }] }] }),
    ] })
    expect(spec?.items).toHaveLength(1)
  })

  it('keeps an option-only echart', () => {
    const spec = repairGenuiSpec({ items: [
      echart({ option: { title: { text: 'ok' } } }),
    ] })
    expect(spec?.items).toHaveLength(1)
  })
})

describe('sanitizeEChartOption: XSS prevention (via repairGenuiSpec)', () => {
  it('keeps explicit empty axes, tooltip and data while stripping unsafe values', () => {
    const spec = repairGenuiSpec({ items: [echart({ option: {
      yAxis: {}, tooltip: {}, series: [{ type: 'bar', data: [] }],
      title: { text: '<script>alert(1)</script>' },
    } })] })
    expect((spec?.items[0] as { option: unknown }).option).toEqual({
      yAxis: {}, tooltip: { renderMode: 'richText' }, series: [{ type: 'bar', data: [] }],
    })
  })

  it('forces tooltip.renderMode to richText', () => {
    const spec = repairGenuiSpec({ items: [echart({
      option: { tooltip: { trigger: 'axis', formatter: '{b}: {c}' } },
    })] })
    const node = spec?.items[0] as { option?: { tooltip?: { renderMode?: string } } }
    expect(node?.option?.tooltip?.renderMode).toBe('richText')
  })

  it('forces renderMode richText even when tooltip has no formatter', () => {
    const spec = repairGenuiSpec({ items: [echart({
      option: { tooltip: { trigger: 'item' } },
    })] })
    const node = spec?.items[0] as { option?: { tooltip?: { renderMode?: string } } }
    expect(node?.option?.tooltip?.renderMode).toBe('richText')
  })

  it('forces renderMode richText on array-shaped tooltip and strips non-object items', () => {
    const spec = repairGenuiSpec({ items: [echart({
      option: {
        tooltip: [
          null,
          'invalid',
          123,
          { trigger: 'item', formatter: '{b}: {c}', renderMode: 'html', extraCssText: 'color:red' },
          {},
        ],
      },
    })] })
    const node = spec?.items[0] as { option?: { tooltip?: Array<Record<string, unknown>> } }
    expect(node?.option?.tooltip).toEqual([
      { trigger: 'item', formatter: '{b}: {c}', renderMode: 'richText' },
      { renderMode: 'richText' },
    ])
  })

  it('preserves empty array tooltip while rejecting explicit renderMode html on single tooltip', () => {
    const spec = repairGenuiSpec({ items: [
      echart({ option: { tooltip: [] } }),
      echart({ option: { tooltip: { trigger: 'axis', renderMode: 'html', extraCssText: 'background:red' } } }),
    ] })
    const first = spec?.items[0] as { option?: { tooltip?: unknown[] } }
    const second = spec?.items[1] as { option?: { tooltip?: Record<string, unknown> } }
    expect(first?.option?.tooltip).toEqual([])
    expect(second?.option?.tooltip).toEqual({ trigger: 'axis', renderMode: 'richText' })
  })

  it('forces renderMode richText and strips extraCssText on nested tooltip positions', () => {
    const spec = repairGenuiSpec({ items: [echart({
      option: {
        xAxis: { type: 'category', data: ['A'], tooltip: { show: true, renderMode: 'html', extraCssText: 'z-index:9999' } },
        yAxis: { type: 'value', tooltip: [{ show: true, extraCssText: 'color:blue' }] },
        series: [{ type: 'bar', data: [10], tooltip: [{ trigger: 'item', renderMode: 'html' }] }],
        baseOption: { tooltip: [{ trigger: 'axis', extraCssText: 'border:0' }] },
        options: [{ tooltip: { trigger: 'item', renderMode: 'html' } }],
      },
    })] })
    const opt = (spec?.items[0] as { option?: Record<string, unknown> })?.option as {
      xAxis?: { tooltip?: Record<string, unknown> }
      yAxis?: { tooltip?: Array<Record<string, unknown>> }
      series?: Array<{ tooltip?: Array<Record<string, unknown>> }>
      baseOption?: { tooltip?: Array<Record<string, unknown>> }
      options?: Array<{ tooltip?: Record<string, unknown> }>
    }
    expect(opt?.xAxis?.tooltip).toEqual({ show: true, renderMode: 'richText' })
    expect(opt?.yAxis?.tooltip).toEqual([{ show: true, renderMode: 'richText' }])
    expect(opt?.series?.[0]?.tooltip).toEqual([{ trigger: 'item', renderMode: 'richText' }])
    expect(opt?.baseOption?.tooltip).toEqual([{ trigger: 'axis', renderMode: 'richText' }])
    expect(opt?.options?.[0]?.tooltip).toEqual({ trigger: 'item', renderMode: 'richText' })
  })

  it('blocks style/form/input/meta/link/base injection tags in option strings', () => {
    const payloads = [
      '<div class="audit-marker"><b>HTML_INJECTION_MARKER</b></div><style>.audit-marker{color:red}</style>',
      '<form action="https://evil.example"><input name="tok"></form>',
      '<input value="x">',
      '<meta http-equiv="refresh" content="0;url=https://evil.example">',
      '<link rel="stylesheet" href="https://evil.example/a.css">',
      '<base href="https://evil.example/">',
    ]
    for (const formatter of payloads) {
      const spec = repairGenuiSpec({ items: [echart({
        option: {
          tooltip: [{ trigger: 'item', formatter }],
          xAxis: { type: 'category', data: ['A'] },
          yAxis: { type: 'value' },
          series: [{ type: 'bar', data: [10] }],
        },
      })] })
      const tooltip = (spec?.items[0] as { option?: { tooltip?: Array<Record<string, unknown>> } })?.option?.tooltip
      expect(tooltip).toEqual([{ trigger: 'item', renderMode: 'richText' }])
    }
  })

  it('filters <script> tags from string values', () => {
    const spec = repairGenuiSpec({ items: [echart({
      option: { title: { text: '<script>alert(1)</script>' } },
    })] })
    const node = spec?.items[0] as { option?: { title?: { text?: string } } }
    expect(node?.option?.title?.text).toBeUndefined()
  })

  it('filters <img onerror=...> from string values', () => {
    const spec = repairGenuiSpec({ items: [echart({
      option: { tooltip: { formatter: '<img src=x onerror=alert(1)>' } },
    })] })
    const node = spec?.items[0] as { option?: { tooltip?: { formatter?: string } } }
    expect(node?.option?.tooltip?.formatter).toBeUndefined()
  })

  it('filters on[a-z]+= event handlers from string values', () => {
    const spec = repairGenuiSpec({ items: [echart({
      option: { label: 'text onload=alert(1)' },
    })] })
    const node = spec?.items[0] as { option?: { label?: string } }
    expect(node?.option?.label).toBeUndefined()
  })

  it('filters javascript: URIs from string values', () => {
    const spec = repairGenuiSpec({ items: [echart({
      option: { link: 'javascript:alert(1)' },
    })] })
    const node = spec?.items[0] as { option?: { link?: string } }
    expect(node?.option?.link).toBeUndefined()
  })

  it('filters url() CSS exfiltration from string values', () => {
    const spec = repairGenuiSpec({ items: [echart({
      option: { backgroundColor: 'url(https://evil.example/track?u=1)' },
    })] })
    const node = spec?.items[0] as { option?: { backgroundColor?: string } }
    expect(node?.option?.backgroundColor).toBeUndefined()
  })

  it('preserves legitimate string values (CJK, templates, hex)', () => {
    const spec = repairGenuiSpec({ items: [echart({
      option: {
        title: { text: '销售趋势' },
        xAxis: { type: 'category', data: ['一月', '二月'] },
        backgroundColor: '#1a1a1e',
      },
    })] })
    const node = spec?.items[0] as { option?: { title?: { text?: string }; xAxis?: { data?: string[] }; backgroundColor?: string } }
    expect(node?.option?.title?.text).toBe('销售趋势')
    expect(node?.option?.xAxis?.data).toEqual(['一月', '二月'])
    expect(node?.option?.backgroundColor).toBe('#1a1a1e')
  })

  it('filters function values from option', () => {
    const spec = repairGenuiSpec({ items: [echart({
      option: { title: { text: 'ok' }, formatter: () => 'x' },
    })] })
    const node = spec?.items[0] as { option?: Record<string, unknown> }
    expect(node?.option?.title).toBeDefined()
    expect(node?.option?.formatter).toBeUndefined()
  })

  it('strips toolbox.feature.dataView across top-level, array, and nested timeline/media paths while preserving valid features', () => {
    const hostileDataView = {
      show: true,
      lang: [
        '<div data-genui-marker="header">数据视图</div>',
        '<span data-genui-marker="close">关闭</span>',
        '<span data-genui-marker="refresh">刷新</span>',
      ],
      buttonColor: '#cccccc;outline-width:7px',
      buttonTextColor: '#111111;letter-spacing:3px',
    }
    const processed = processGenuiSpec({
      items: [echart({
        option: {
          toolbox: {
            show: true,
            feature: {
              dataView: hostileDataView,
              saveAsImage: { show: true },
              dataZoom: { yAxisIndex: 'none' },
            },
          },
          series: [{ type: 'bar', data: [10, 20] }],
        },
      })],
    })
    const topOpt = (processed.spec?.items[0] as { option?: Record<string, unknown> })?.option as {
      toolbox?: { show?: boolean; feature?: Record<string, unknown> }
      series?: Array<{ type: string; data: number[] }>
    }
    expect(topOpt?.toolbox?.feature?.dataView).toBeUndefined()
    expect(topOpt?.toolbox).toEqual({
      show: true,
      feature: {
        saveAsImage: { show: true },
        dataZoom: { yAxisIndex: 'none' },
      },
    })
    expect(topOpt?.series).toEqual([{ type: 'bar', data: [10, 20] }])

    const onlyDataView = processGenuiSpec({
      items: [echart({
        option: {
          toolbox: {
            show: true,
            feature: { dataView: hostileDataView },
          },
          series: [{ type: 'bar', data: [10, 20] }],
        },
      })],
    })
    const onlyOpt = (onlyDataView.spec?.items[0] as { option?: Record<string, unknown> })?.option as {
      toolbox?: { show?: boolean; feature?: Record<string, unknown> }
    }
    expect(onlyOpt?.toolbox).toEqual({ show: true })
    expect(onlyOpt?.toolbox?.feature).toBeUndefined()

    const nestedSpec = repairGenuiSpec({
      items: [echart({
        option: {
          toolbox: [
            { show: true, feature: { dataView: hostileDataView } },
            { feature: { dataView: hostileDataView, restore: {}, magicType: { type: ['line', 'bar'] } } },
            null,
            'ignored',
          ],
          baseOption: {
            toolbox: { show: true, feature: { dataView: hostileDataView, saveAsImage: {} } },
          },
          options: [
            { toolbox: [{ feature: { dataView: hostileDataView, restore: {} } }] },
          ],
          media: [
            {
              query: { maxWidth: 500 },
              option: {
                toolbox: { show: true, feature: { dataView: hostileDataView } },
              },
            },
          ],
          custom: { feature: { dataView: hostileDataView, keep: true } },
        },
      })],
    })
    const nestedOpt = (nestedSpec?.items[0] as { option?: Record<string, unknown> })?.option as {
      toolbox?: Array<unknown>
      baseOption?: { toolbox?: Record<string, unknown> }
      options?: Array<{ toolbox?: Array<Record<string, unknown>> }>
      media?: Array<{ option?: { toolbox?: Record<string, unknown> } }>
      custom?: { feature?: Record<string, unknown> }
    }
    expect(nestedOpt?.toolbox).toEqual([
      { show: true },
      { feature: { restore: {}, magicType: { type: ['line', 'bar'] } } },
      null,
      'ignored',
    ])
    expect(nestedOpt?.baseOption?.toolbox).toEqual({ show: true, feature: { saveAsImage: {} } })
    expect(nestedOpt?.options?.[0]?.toolbox).toEqual([{ feature: { restore: {} } }])
    expect(nestedOpt?.media?.[0]?.option?.toolbox).toEqual({ show: true })
    expect(nestedOpt?.custom?.feature).toEqual({ keep: true })
  })

  it('safely skips non-object toolbox and feature values without throwing', () => {
    const spec = repairGenuiSpec({
      items: [echart({
        option: {
          toolbox: 'none',
          feature: 42,
          series: [{ type: 'line', data: [1, 2, 3] }],
        },
      })],
    })
    const opt = (spec?.items[0] as { option?: Record<string, unknown> })?.option
    expect(opt?.series).toEqual([{ type: 'line', data: [1, 2, 3] }])
  })

  it('enforces http(s) allowlist on link/sublink across all paths and blocks control-char and data: bypasses', () => {
    const processed = processGenuiSpec({
      items: [echart({
        option: {
          title: {
            text: '点击查看指标详情',
            link: "java\tscript:void('genui-title-link-marker')",
            target: 'self',
            subtext: '副标题链接',
            sublink: 'data:text/plain,genui-sublink-marker',
            subtarget: 'self',
          },
          series: [{
            type: 'treemap',
            nodeClick: 'link',
            data: [
              { name: '危险节点', value: 10, link: "java\nscript:void('genui-treemap-link-marker')", target: 'self' },
              { name: '合法节点', value: 20, link: 'https://example.com/metrics', target: 'self' },
            ],
          }],
        },
      })],
    })
    const opt = (processed.spec?.items[0] as { option?: Record<string, unknown> })?.option as {
      title?: Record<string, unknown>
      series?: Array<{ data?: Array<Record<string, unknown>> }>
    }
    expect(opt?.title?.link).toBeUndefined()
    expect(opt?.title?.sublink).toBeUndefined()
    expect(opt?.title?.target).toBe('blank')
    expect(opt?.title?.subtarget).toBe('blank')
    expect(opt?.series?.[0]?.data?.[0]?.link).toBeUndefined()
    expect(opt?.series?.[0]?.data?.[1]).toEqual({
      name: '合法节点',
      value: 20,
      link: 'https://example.com/metrics',
      target: 'blank',
    })

    const multiSpec = repairGenuiSpec({
      items: [echart({
        option: {
          title: [
            { text: 'T1', link: 'vb\rscript:msgbox(1)', sublink: 'https://example.com/sub', subtarget: 'self' },
            { text: 'T2', link: 'http://example.com/report?a=1#top', target: 'self', sublink: '//evil.example/path' },
            { text: 'T3', link: '/relative/path', sublink: 'mailto:test@example.com' },
            { text: 'T4', link: 'https://example.com/a\u0000b' },
          ],
          baseOption: {
            title: { text: 'Base', link: 'data:text/html,<script>alert(1)</script>', target: 'self' },
          },
          options: [
            { title: { text: 'Opt', link: 'https://example.com/ok', target: 'self' } },
          ],
          series: [{
            type: 'sunburst',
            nodeClick: 'link',
            link: 'java\r\nscript:alert(1)',
            data: [{ name: 'Sun', value: 5, link: 'data:text/plain,bad' }],
          }],
        },
      })],
    })
    const multiOpt = (multiSpec?.items[0] as { option?: Record<string, unknown> })?.option as {
      title?: Array<Record<string, unknown>>
      baseOption?: { title?: Record<string, unknown> }
      options?: Array<{ title?: Record<string, unknown> }>
      series?: Array<Record<string, unknown>>
    }
    expect(multiOpt?.title?.[0]).toEqual({ text: 'T1', sublink: 'https://example.com/sub', subtarget: 'blank' })
    expect(multiOpt?.title?.[1]).toEqual({ text: 'T2', link: 'http://example.com/report?a=1#top', target: 'blank' })
    expect(multiOpt?.title?.[2]).toEqual({ text: 'T3' })
    expect(multiOpt?.title?.[3]).toEqual({ text: 'T4' })
    expect(multiOpt?.baseOption?.title).toEqual({ text: 'Base', target: 'blank' })
    expect(multiOpt?.options?.[0]?.title).toEqual({ text: 'Opt', link: 'https://example.com/ok', target: 'blank' })
    expect(multiOpt?.series?.[0]?.link).toBeUndefined()
    expect((multiOpt?.series?.[0]?.data as Array<Record<string, unknown>>)?.[0]?.link).toBeUndefined()
  })

  it('preserves sankey/graph links edges, axisPointer.link arrays, and normal chart options unchanged', () => {
    const spec = repairGenuiSpec({
      items: [echart({
        option: {
          title: { text: '流量流向' },
          axisPointer: { link: [{ xAxisIndex: 'all' }] },
          series: [{
            type: 'sankey',
            data: [{ name: 'A' }, { name: 'B' }],
            links: [{ source: 'A', target: 'B', value: 12 }],
          }],
        },
      })],
    })
    const opt = (spec?.items[0] as { option?: Record<string, unknown> })?.option
    expect(opt).toEqual({
      title: { text: '流量流向' },
      axisPointer: { link: [{ xAxisIndex: 'all' }] },
      series: [{
        type: 'sankey',
        data: [{ name: 'A' }, { name: 'B' }],
        links: [{ source: 'A', target: 'B', value: 12 }],
      }],
    })
  })

  it('blocks control-character obfuscated javascript:, vbscript:, data:, and url() in arbitrary string fields', () => {
    const spec = repairGenuiSpec({
      items: [echart({
        option: {
          a: 'java\tscript:alert(1)',
          b: 'vb\nscript:msgbox(1)',
          c: 'da\rta:text/plain,hello',
          d: 'data:text/html,<b>hi</b>',
          e: 'u\tr\nl(https://evil.example/x)',
          ok: 'Sales data: 100',
        },
      })],
    })
    const opt = (spec?.items[0] as { option?: Record<string, unknown> })?.option
    expect(opt).toEqual({ ok: 'Sales data: 100' })
  })
})

describe('sanitizeEChartOption: resource budget (via repairGenuiSpec)', () => {
  it('caps array length to maxEChartArrayLen', () => {
    const hugeData = Array.from({ length: 10000 }, (_, i) => i)
    const spec = repairGenuiSpec({ items: [echart({
      option: { series: [{ data: hugeData }] },
    })] })
    const node = spec?.items[0] as { option?: { series?: Array<{ data?: unknown[] }> } }
    expect(node?.option?.series?.[0]?.data).toHaveLength(GENUI_LIMITS.maxEChartArrayLen)
  })

  it('caps total node count to maxEChartOptionNodes', () => {
    const huge: Record<string, unknown> = {}
    for (let i = 0; i < 3000; i++) huge[`k${i}`] = i
    const spec = repairGenuiSpec({ items: [echart({ option: huge })] })
    const node = spec?.items[0] as { option?: Record<string, unknown> }
    expect(node?.option).toBeDefined()
    expect(Object.keys(node!.option!)).toHaveLength(GENUI_LIMITS.maxEChartOptionNodes - 1)
  })

  it('caps nesting depth to maxEChartOptionDepth', () => {
    // Deep nesting beyond the limit causes the walk to return undefined at
    // the cutoff depth, which cascades up (each parent loses its only child
    // → empty object → undefined). The option gets stripped entirely.
    let inner: Record<string, unknown> = { v: 'leaf' }
    for (let i = 0; i < 20; i++) inner = { a: inner }
    const spec = repairGenuiSpec({ items: [echart({ option: inner })] })
    const node = spec?.items[0] as { option?: Record<string, unknown> }
    // The entire option is stripped because the deep nesting exceeds the
    // depth budget — every level above the cutoff becomes an empty object.
    expect(node?.option).toBeUndefined()

    // A nesting depth WITHIN the limit survives.
    let ok: Record<string, unknown> = { v: 'leaf' }
    for (let i = 0; i < 5; i++) ok = { a: ok }
    const spec2 = repairGenuiSpec({ items: [echart({ option: ok })] })
    const node2 = spec2?.items[0] as { option?: Record<string, unknown> }
    expect(node2?.option).toBeDefined()
  })
})
