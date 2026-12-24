import { GENUI_LIMITS } from '../client/genui-runtime/limits.ts'
import type { GenuiNode, GenuiSpec } from '../client/spec.ts'

export interface InlineContentWarning {
  path: string
  kind: 'fenced_code' | 'markdown_table'
  replacement: 'code' | 'table'
}

/** 识别文字字段中的连续代码围栏标记。 */
function hasFencedCode(value: string): boolean {
  return /`{3,}|~{3,}/.test(value)
}

/** 判断相邻表头下方的 Markdown 表格分隔行。 */
function isMarkdownTableSeparator(line: string): boolean {
  let value = line.trim()
  if (value.startsWith('|')) value = value.slice(1)
  if (value.endsWith('|')) value = value.slice(0, -1)
  const cells = value.split('|').map(cell => cell.trim())
  return cells.length >= 2 && cells.every(cell => /^:?-{2,}:?$/.test(cell))
}

/** 仅在相邻表头和分隔行构成表格时报告。 */
function hasMarkdownTable(value: string): boolean {
  const lines = value.split(/\r?\n/)
  for (let i = 0; i + 1 < lines.length; i++) {
    if (lines[i]!.includes('|') && isMarkdownTableSeparator(lines[i + 1]!)) return true
  }
  return false
}

/**
 * 显式豁免块级 Markdown 诊断的原生组件及豁免理由。
 * 这些组件按原文展示代码/数据/社交草稿，或不含需要行内 Markdown 解析的可见文本字段。
 */
export const INLINE_CONTENT_EXEMPT_REASONS = {
  code: 'raw code block displays fenced code literally',
  mermaid: 'raw Mermaid diagram source',
  diff: 'raw file diff text',
  json: 'raw JSON value tree',
  spacer: 'empty layout spacer with no visible text fields',
  icon: 'glyph identifier and plain accessible label',
  avatar: 'plain initials/name badge without inline Markdown rendering',
  'file-tree': 'file and directory path names',
  'x-post': 'raw social post preview displayed verbatim without Markdown parsing',
  'linkedin-post': 'raw social post preview displayed verbatim without Markdown parsing',
} as const satisfies Readonly<Record<string, string>>

type CheckFn = (value: string | undefined, path: string) => void
type VisitFn = (node: GenuiNode, path: string) => void
type NodeInspector<T extends GenuiNode = GenuiNode> = (node: T, path: string, check: CheckFn, visit: VisitFn) => void

type NodeByType<K extends GenuiNode['type']> = Extract<GenuiNode, { type: K }>

/** 明确登记全部需要检查可见文本或递归子节点的原生组件检查器。 */
const INLINE_CONTENT_INSPECTORS: {
  [K in Exclude<GenuiNode['type'], keyof typeof INLINE_CONTENT_EXEMPT_REASONS>]: NodeInspector<NodeByType<K>>
} = {
  text: (node, path, check) => {
    check(node.content, `${path}.content`)
  },
  card: (node, path, check, visit) => {
    check(node.title, `${path}.title`)
    check(node.eyebrow, `${path}.eyebrow`)
    node.items.forEach((child, i) => visit(child, `${path}.items[${i}]`))
  },
  carousel: (node, path, check, visit) => {
    check(node.title, `${path}.title`)
    node.items.slice(0, GENUI_LIMITS.maxCarouselItems).forEach((child, i) => visit(child, `${path}.items[${i}]`))
  },
  'image-group': (node, path, check) => {
    check(node.title, `${path}.title`)
    node.items.slice(0, GENUI_LIMITS.maxImageGroupItems).forEach((item, i) => check(item.caption, `${path}.items[${i}].caption`))
    // alt and src are plain attributes, not inline Markdown surfaces.
  },
  row: (node, path, _check, visit) => {
    node.items.forEach((child, i) => visit(child, `${path}.items[${i}]`))
  },
  col: (node, path, _check, visit) => {
    node.items.forEach((child, i) => visit(child, `${path}.items[${i}]`))
  },
  grid: (node, path, _check, visit) => {
    node.items.forEach((child, i) => visit(child, `${path}.items[${i}]`))
  },
  button: (node, path, check) => check(node.label, `${path}.label`),
  checkbox: (node, path, check) => check(node.label, `${path}.label`),
  link: (node, path, check) => check(node.label, `${path}.label`),
  badge: (node, path, check) => check(node.label, `${path}.label`),
  switch: (node, path, check) => check(node.label, `${path}.label`),
  submit: (node, path, check) => check(node.label, `${path}.label`),
  input: (node, path, check) => check(node.label, `${path}.label`),
  select: (node, path, check) => check(node.label, `${path}.label`),
  slider: (node, path, check) => check(node.label, `${path}.label`),
  textarea: (node, path, check) => check(node.label, `${path}.label`),
  'date-picker': (node, path, check) => check(node.label, `${path}.label`),
  editor: (node, path, check) => {
    // Only visible label is checked; editor.value is user-editable plain text.
    check(node.label, `${path}.label`)
  },
  divider: (node, path, check) => check(node.label, `${path}.label`),
  arrow: (node, path, check) => check(node.label, `${path}.label`),
  'segmented-control': (node, path, check) => {
    check(node.label, `${path}.label`)
    node.options.forEach((option, i) => check(option, `${path}.options[${i}]`))
  },
  radio: (node, path, check) => {
    check(node.label, `${path}.label`)
    node.options.forEach((option, i) => check(option, `${path}.options[${i}]`))
    if (typeof node.answer === 'string') check(node.answer, `${path}.answer`)
    check(node.explanation, `${path}.explanation`)
  },
  choices: (node, path, check) => {
    check(node.title, `${path}.title`)
    check(node.prompt, `${path}.prompt`)
    check(node.submit, `${path}.submit`)
    check(node.explanation, `${path}.explanation`)
    node.items.forEach((item, i) => {
      const itemPath = `${path}.items[${i}]`
      check(item.label, `${itemPath}.label`)
      check(item.hint, `${itemPath}.hint`)
      check(item.reason, `${itemPath}.reason`)
      check(item.meta, `${itemPath}.meta`)
    })
  },
  'entity-card': (node, path, check) => {
    check(node.name, `${path}.name`)
    check(node.description, `${path}.description`)
    check(node.sourceLabel, `${path}.sourceLabel`)
    node.metadata?.forEach((entry, i) => {
      check(entry.label, `${path}.metadata[${i}].label`)
      check(entry.value, `${path}.metadata[${i}].value`)
    })
    node.actions?.forEach((action, i) => {
      check(action.label, `${path}.actions[${i}].label`)
    })
  },
  popover: (node, path, check) => {
    check(node.label, `${path}.label`)
    check(node.content, `${path}.content`)
  },
  compare: (node, path, check) => {
    check(node.title, `${path}.title`)
    check(node.before.caption, `${path}.before.caption`)
    check(node.after.caption, `${path}.after.caption`)
  },
  blocks: (node, path, check) => {
    check(node.title, `${path}.title`)
    check(node.caption, `${path}.caption`)
    node.rows.forEach((row, i) => {
      check(row.label, `${path}.rows[${i}].label`)
      row.cells.forEach((cell, j) => {
        if (typeof cell === 'string') check(cell, `${path}.rows[${i}].cells[${j}]`)
        else if (cell !== null) {
          check(cell.text, `${path}.rows[${i}].cells[${j}].text`)
          check(cell.sub, `${path}.rows[${i}].cells[${j}].sub`)
        }
      })
    })
  },
  image: (node, path, check) => {
    check(node.alt, `${path}.alt`)
    check(node.caption, `${path}.caption`)
  },
  audio: (node, path, check) => check(node.alt, `${path}.alt`),
  video: (node, path, check) => check(node.alt, `${path}.alt`),
  qrcode: (node, path, check) => {
    check(node.alt, `${path}.alt`)
    check(node.caption, `${path}.caption`)
  },
  hero: (node, path, check) => {
    for (const field of ['label', 'value', 'delta', 'title', 'subtitle'] as const) check(node[field], `${path}.${field}`)
  },
  stat: (node, path, check) => {
    for (const field of ['label', 'value', 'delta'] as const) check(node[field], `${path}.${field}`)
  },
  progress: (node, path, check) => {
    check(node.label, `${path}.label`)
    check(node.valueLabel, `${path}.valueLabel`)
  },
  list: (node, path, check, visit) => {
    node.items.forEach((item, i) => {
      const itemPath = `${path}.items[${i}]`
      if (typeof item === 'string') check(item, itemPath)
      else if ('type' in item && typeof item.type === 'string') visit(item as GenuiNode, itemPath)
      else {
        check(item.title, `${itemPath}.title`)
        check(item.desc, `${itemPath}.desc`)
      }
    })
  },
  table: (node, path, check, visit) => {
    node.columns.forEach((column, i) => check(column, `${path}.columns[${i}]`))
    node.rows.forEach((row, i) => {
      const detail = node.details?.[i] ?? null
      row.forEach((cell, j) => {
        if (node.types?.[j] === 'index' && (j !== 0 || detail === null)) return
        if (typeof cell === 'string') check(cell, `${path}.rows[${i}][${j}]`)
      })
    })
    node.details?.forEach((detail, i) => detail?.forEach((child, j) => visit(child, `${path}.details[${i}][${j}]`)))
  },
  chart: (node, path, check) => {
    node.data.forEach((datum, i) => check(datum.label, `${path}.data[${i}].label`))
    node.series?.forEach((series, i) => {
      check(series.label, `${path}.series[${i}].label`)
      series.data.forEach((datum, j) => check(datum.label, `${path}.series[${i}].data[${j}].label`))
    })
  },
  tabs: (node, path, check, visit) => {
    node.tabs.forEach((tab, i) => {
      check(tab.label, `${path}.tabs[${i}].label`)
      tab.items.forEach((child, j) => visit(child, `${path}.tabs[${i}].items[${j}]`))
    })
  },
  accordion: (node, path, check, visit) => {
    node.items.forEach((item, i) => {
      check(item.title, `${path}.items[${i}].title`)
      item.items.forEach((child, j) => visit(child, `${path}.items[${i}].items[${j}]`))
    })
  },
  callout: (node, path, check) => {
    check(node.title, `${path}.title`)
    check(node.content, `${path}.content`)
  },
  steps: (node, path, check) => {
    node.steps.forEach((step, i) => {
      check(step.title, `${path}.steps[${i}].title`)
      check(step.desc, `${path}.steps[${i}].desc`)
    })
  },
  keyvalue: (node, path, check) => {
    node.pairs.forEach((pair, i) => {
      check(pair.key, `${path}.pairs[${i}].key`)
      check(pair.value, `${path}.pairs[${i}].value`)
    })
  },
  timeline: (node, path, check) => {
    node.items.forEach((item, i) => {
      check(item.title, `${path}.items[${i}].title`)
      check(item.time, `${path}.items[${i}].time`)
      check(item.desc, `${path}.items[${i}].desc`)
    })
  },
  breadcrumb: (node, path, check) => {
    node.items.forEach((item, i) => check(item, `${path}.items[${i}]`))
  },
  quiz: (node, path, check) => {
    check(node.question, `${path}.question`)
    node.options.forEach((option, i) => {
      check(option.label, `${path}.options[${i}].label`)
      check(option.feedback, `${path}.options[${i}].feedback`)
    })
    check(node.explanation, `${path}.explanation`)
  },
  map: (node, path, check) => {
    check(node.title, `${path}.title`)
    node.locations.forEach((loc, i) => {
      check(loc.label, `${path}.locations[${i}].label`)
      check(loc.description, `${path}.locations[${i}].description`)
    })
    node.routes?.forEach((route, i) => {
      check(route.label, `${path}.routes[${i}].label`)
    })
  },
  gantt: (node, path, check) => {
    check(node.title, `${path}.title`)
    check(node.nowLabel, `${path}.nowLabel`)
    node.rows.forEach((row, i) => {
      if ('group' in row) {
        check(row.group, `${path}.rows[${i}].group`)
        check(row.nowLabel, `${path}.rows[${i}].nowLabel`)
        row.items.forEach((item, j) => {
          check(item.label, `${path}.rows[${i}].items[${j}].label`)
          check(item.hint, `${path}.rows[${i}].items[${j}].hint`)
        })
      } else {
        check(row.label, `${path}.rows[${i}].label`)
        check(row.hint, `${path}.rows[${i}].hint`)
      }
    })
  },
  schedule: (node, path, check) => {
    check(node.title, `${path}.title`)
    node.rows.forEach((row, i) => {
      if ('group' in row) {
        check(row.group, `${path}.rows[${i}].group`)
        row.items.forEach((item, j) => {
          check(item.label, `${path}.rows[${i}].items[${j}].label`)
          check(item.hint, `${path}.rows[${i}].items[${j}].hint`)
        })
      } else {
        check(row.label, `${path}.rows[${i}].label`)
        check(row.hint, `${path}.rows[${i}].hint`)
      }
    })
  },
  diagram: (node, path, check) => {
    check(node.title, `${path}.title`)
    node.nodes.forEach((entry, i) => {
      check(entry.description, `${path}.nodes[${i}].description`)
      check(entry.sub, `${path}.nodes[${i}].sub`)
    })
  },
  plot: (node, path, check) => check(node.title, `${path}.title`),
  echart: (node, path, check) => check(node.title, `${path}.title`),
  scene3d: (node, path, check) => check(node.title, `${path}.title`),
  svg: (node, path, check) => check(node.title, `${path}.title`),
  visual: (node, path, check) => check(node.title, `${path}.title`),
  copy: (node, path, check) => {
    // Only visible label is checked; copy.text is literal clipboard payload.
    check(node.label, `${path}.label`)
  },
}

/** 已登记块级 Markdown 诊断检查的原生组件类型集合。 */
export const INLINE_CONTENT_CHECKED_TYPES: ReadonlySet<string> = new Set(Object.keys(INLINE_CONTENT_INSPECTORS))

/** 显式豁免块级 Markdown 诊断的原生组件类型集合。 */
export const INLINE_CONTENT_EXEMPT_TYPES: ReadonlySet<string> = new Set(Object.keys(INLINE_CONTENT_EXEMPT_REASONS))

/** 按组件结构检查需要块级内容诊断的 canonical 显示字段。 */
export function collectInlineContentWarnings(spec: GenuiSpec): InlineContentWarning[] {
  const warnings: InlineContentWarning[] = []

  /** 将一个可见文字字段中的块级 Markdown 记录为稳定诊断。 */
  function check(value: string | undefined, path: string): void {
    if (value === undefined) return
    if (hasFencedCode(value)) warnings.push({ path, kind: 'fenced_code', replacement: 'code' })
    if (hasMarkdownTable(value)) warnings.push({ path, kind: 'markdown_table', replacement: 'table' })
  }

  /** 只沿 GenUI 组件的子节点字段访问下一层，并在入口统一检查通用字段 disabledReason。 */
  function visit(node: GenuiNode, path: string): void {
    check(node.disabledReason, `${path}.disabledReason`)
    const inspector = (INLINE_CONTENT_INSPECTORS as Record<string, NodeInspector | undefined>)[node.type]
    if (inspector !== undefined) inspector(node, path, check, visit)
  }

  check(spec.title, 'title')
  spec.items.forEach((node, i) => visit(node, `items[${i}]`))
  return warnings
}
