import { createHash } from 'node:crypto'
import { GENUI_CHECKBOX_VALUE, GENUI_COMPUTED_CELL } from '../client/spec.ts'
import type { GenuiComparePanel, GenuiDiff, GenuiFileTreeNode, GenuiNode, GenuiSpec } from '../client/spec.ts'
import { evaluateComputed, resolveComputedSpec } from '../client/computed.ts'
import { tableCellText, tableToCsv, tableToMarkdown } from '../client/table-export.ts'
import { nativeSubmission } from './dsh-go-submission.ts'
import { isGroupedMultiChoice } from '../client/submission-registry.ts'
import { X_POST_LIMIT, linkedInFold, xCharStatus } from '../client/social-text.ts'
import { emptyNativeState } from './dsh-go-types.ts'
import type { NativeState, NativeView } from './dsh-go-types.ts'

export type NativeSurface = 'tool' | 'fence' | 'panel'
export interface NativeAction { node: GenuiNode; key: string; kind?: 'tab' | 'accordion' | 'reset' | 'choices-submit' }
export interface NativeDegradation {
  key: string
  kind: 'unmapped' | 'unsupported'
  componentType?: string
  reason?: NativeUnsupportedReason
  blocking: boolean
}
export const nativeIdentity = (spec: GenuiSpec): string => createHash('sha256').update(JSON.stringify(spec)).digest('hex').slice(0,24)
const text = (value: string): NativeView => ({ type:'text',text:value })
const stack = (children: NativeView[]): NativeView => ({ type:'stack',children })
const tone = (value: string | undefined): string | undefined => ({success:'good',warning:'warn',error:'bad',danger:'bad'} as Record<string,string>)[value ?? ''] ?? value

type NativeUnsupportedReason = keyof typeof UNSUPPORTED_MESSAGES
const UNSUPPORTED_MESSAGES = {
  options_limit: {
    zh: '选项过多或含重复/换行，请在网页版查看完整选项',
    en: 'too many options or unsupported labels — open in the web client',
  },
  panel_only: {
    zh: '此交互请打开 GenUI 原生面板',
    en: 'use the GenUI native panel for this interaction',
  },
  table_details_or_graphic: {
    zh: '展开明细或图形列请在网页版查看',
    en: 'view expandable details or graphic columns in the web client',
  },
  table_cell_value: {
    zh: '表格包含原生端暂不支持的复杂单元格，请在网页版查看',
    en: 'table contains complex cells — open in the web client',
  },
  chart_stacked: {
    zh: '堆叠图表请在网页版查看',
    en: 'stacked charts are available in the web client',
  },
  chart_labels_or_values: {
    zh: '图表含重复标签或非数值数据，请在网页版查看',
    en: 'chart has duplicate labels or unsupported values — open in the web client',
  },
  chart_multiple_donut: {
    zh: '多序列环形图请在网页版查看',
    en: 'multi-series donut charts are available in the web client',
  },
  choices_none_selectable: {
    zh: '没有可选项',
    en: 'no selectable option remains',
  },
  tabs_limit: {
    zh: '标签页超过 8 个，请在网页版查看全部标签',
    en: 'more than 8 tabs — open in the web client',
  },
  accordion_limit: {
    zh: '折叠项超过 8 个，请在网页版查看全部内容',
    en: 'more than 8 accordion items — open in the web client',
  },
  copy_empty: {
    zh: '没有可复制的内容',
    en: 'no content to copy',
  },
  clipboard_limit: {
    zh: '内容超出原生剪贴板容量，请在网页版复制',
    en: 'content exceeds native clipboard limit — copy in the web client',
  },
  link_invalid: {
    zh: '链接格式不支持原生跳转，请在网页版打开',
    en: 'link cannot be opened natively — open in the web client',
  },
  image_unsupported: {
    zh: '外链或大图暂不支持原生展示，请在网页版查看',
    en: 'external or large image — view in the web client',
  },
  submit_unsupported_input: {
    zh: '此表单需要原生界面尚未提供的输入项',
    en: 'this form requires an input the native App does not provide',
  },
  visual_web_only: {
    zh: '请在网页版对话中查看自由展示区',
    en: 'open this visual in the web conversation',
  },
}

/** Extract a compact, readable plain-text summary from an unmapped component. */
function summarizeUnmappedNode(item: GenuiNode): string {
  const rec = item as unknown as Record<string, unknown>
  const parts: string[] = []
  const pushStr = (value: unknown, max = 120) => {
    if (typeof value !== 'string') return
    const trimmed = value.replace(/\s+/gu, ' ').trim()
    if (!trimmed) return
    parts.push(trimmed.length > max ? `${trimmed.slice(0, max - 1)}…` : trimmed)
  }
  pushStr(rec.title)
  pushStr(rec.label)
  pushStr(rec.caption)
  pushStr(rec.subtitle)
  pushStr(rec.name)
  pushStr(rec.question)
  pushStr(rec.description, 160)
  pushStr(rec.content, 160)
  // Extract up to 3 item/task/node/location labels when present.
  const listKey = ['tasks', 'events', 'locations', 'nodes', 'items', 'meshes'].find(k => Array.isArray(rec[k]))
  if (listKey) {
    const arr = rec[listKey] as unknown[]
    const labels: string[] = []
    for (const entry of arr.slice(0, 3)) {
      if (typeof entry === 'string' && entry.trim()) labels.push(entry.trim().slice(0, 40))
      else if (entry && typeof entry === 'object') {
        const e = entry as Record<string, unknown>
        const label = e.title ?? e.label ?? e.name ?? e.id
        if (typeof label === 'string' && label.trim()) labels.push(label.trim().slice(0, 40))
      }
    }
    if (labels.length) {
      const more = arr.length > labels.length ? ` (+${arr.length - labels.length})` : ''
      parts.push(`${labels.join(' · ')}${more}`)
    }
  }
  const unique = [...new Set(parts)].filter(Boolean)
  const joined = unique.join(' — ')
  return joined.length > 360 ? `${joined.slice(0, 359)}…` : joined
}

export type DualNativeFenceSkipReason =
  | 'panel_or_append'
  | 'blocking_issues'
  | 'budget_exceeded'
  | 'multiple_controls'
  | 'dual_size_exceeded'

export interface DualNativeFenceResult {
  dual: Record<string, unknown> | null
  degradations: NativeDegradation[]
  skipReason?: DualNativeFenceSkipReason
}

/** Truncate text safely without splitting UTF-16 surrogate pairs. */
function truncateText(value: string, max: number): string {
  if (value.length <= max) return value
  if (max <= 1) return value.slice(0, max)
  let end = max - 1
  if (end > 0 && /[\uD800-\uDBFF]/u.test(value[end - 1]!)) end--
  return `${value.slice(0, end)}…`
}

/** Compute bounded line-level diff summary and key changed lines per file. */
function formatDiffSummary(diffs: GenuiDiff['diffs'], surface: NativeSurface, en: boolean): NativeView[] {
  const maxFiles = surface === 'panel' ? 12 : 6
  const maxLinesPerFile = surface === 'panel' ? 14 : 8
  const maxTotalChars = surface === 'panel' ? 6000 : 2200
  const maxBlockChars = 1800
  const blocks: NativeView[] = []
  let totalChars = 0
  let omittedFiles = Math.max(0, diffs.length - maxFiles)

  for (const entry of diffs.slice(0, maxFiles)) {
    const oldLines = entry.oldText === null || entry.oldText === '' ? [] : entry.oldText.split(/\r?\n/u)
    const newLines = entry.newText === '' ? [] : entry.newText.split(/\r?\n/u)
    let prefix = 0
    while (prefix < oldLines.length && prefix < newLines.length && oldLines[prefix] === newLines[prefix]) prefix++
    let suffix = 0
    while (
      suffix < oldLines.length - prefix
      && suffix < newLines.length - prefix
      && oldLines[oldLines.length - 1 - suffix] === newLines[newLines.length - 1 - suffix]
    ) suffix++

    const removed = oldLines.slice(prefix, oldLines.length - suffix)
    const added = newLines.slice(prefix, newLines.length - suffix)
    const header = entry.oldText === null
      ? `${entry.path} (${en ? 'new' : '新增'}, +${added.length})`
      : `${entry.path} (+${added.length} / -${removed.length})`

    const changedLines: string[] = []
    for (const line of removed) changedLines.push(`- ${truncateText(line, 120)}`)
    for (const line of added) changedLines.push(`+ ${truncateText(line, 120)}`)

    const shown = changedLines.slice(0, maxLinesPerFile)
    const omittedLines = changedLines.length - shown.length
    if (omittedLines > 0) {
      shown.push(en ? `… (+${omittedLines} more lines)` : `…（其余 ${omittedLines} 行已省略）`)
    }
    const section = truncateText([header, ...shown].join('\n'), maxBlockChars)
    if (totalChars > 0 && totalChars + section.length > maxTotalChars) {
      omittedFiles++
      continue
    }
    blocks.push(text(section))
    totalChars += section.length
  }

  if (!blocks.length) blocks.push(text(en ? '(no diff entries)' : '（无变更内容）'))
  if (omittedFiles > 0) {
    blocks.push({
      type: 'text',
      tone: 'muted',
      text: en
        ? `(${omittedFiles} more file(s) omitted — view full diff in the web client)`
        : `（已省略其余 ${omittedFiles} 个文件，请在网页版查看完整差异）`,
    })
  }
  return blocks
}

/** Count all nodes in a file-tree subtree. */
function countFileTreeNodes(nodes: readonly GenuiFileTreeNode[]): number {
  let count = 0
  for (const entry of nodes) {
    count++
    if (entry.children?.length) count += countFileTreeNodes(entry.children)
  }
  return count
}

/** Flatten a file-tree into bounded indented text lines with explicit omission notice. */
function formatFileTree(items: readonly GenuiFileTreeNode[], surface: NativeSurface, en: boolean): NativeView[] {
  const maxDepth = surface === 'panel' ? 6 : 4
  const maxEntries = surface === 'panel' ? 60 : 30
  const lines: string[] = []
  let omitted = 0

  const walk = (nodes: readonly GenuiFileTreeNode[], depth: number): void => {
    for (const entry of nodes) {
      if (lines.length >= maxEntries) {
        omitted += 1 + (entry.children?.length ? countFileTreeNodes(entry.children) : 0)
        continue
      }
      const isDir = entry.type === 'dir' || (entry.children !== undefined && entry.children.length > 0)
      const label = truncateText(entry.name, 80)
      lines.push(`${'  '.repeat(depth)}${isDir ? `${label}/` : label}`)
      if (entry.children?.length) {
        if (depth + 1 >= maxDepth) {
          omitted += countFileTreeNodes(entry.children)
        } else {
          walk(entry.children, depth + 1)
        }
      }
    }
  }

  walk(items, 0)
  const raw = lines.length ? lines.join('\n') : (en ? '(empty directory)' : '（空目录）')
  const truncated = raw.length > 1800
  const result: NativeView[] = [text(truncateText(raw, 1800))]
  if (omitted > 0 || truncated) {
    result.push({
      type: 'text',
      tone: 'muted',
      text: en
        ? `(${omitted > 0 ? `${omitted} more item(s) omitted` : 'tree truncated'} — view full tree in the web client)`
        : `（${omitted > 0 ? `已省略其余 ${omitted} 项` : '目录树已截断'}，请在网页版查看完整目录树）`,
    })
  }
  return result
}

/** Keep full grading feedback within the App's 2000 UTF-16 units per text node. */
function feedbackBlocks(value: string): NativeView[] {
  const parts: NativeView[] = []
  let start = 0
  while (start < value.length) {
    let end = Math.min(start+2000,value.length)
    if (end < value.length && /[\uD800-\uDBFF]/u.test(value[end-1]!)) end--
    parts.push({type:'callout',tone:'info',text:value.slice(start,end)})
    start = end
  }
  return parts
}

/** The original web spec stays authoritative; native limitations are visible. */
export function compileDshGo(spec: GenuiSpec, surface: NativeSurface, state: NativeState = emptyNativeState(), locale = 'zh', generation?: string) {
  const identity = generation ?? nativeIdentity(spec), actions = new Map<string,NativeAction>(), issues: string[] = [], degradations: NativeDegradation[] = []
  const en = locale.startsWith('en')
  const nonBlocking = surface === 'fence' || surface === 'tool'
  let effectiveNodes = 0
  const markEffective = <T extends NativeView>(view: T): T => {
    effectiveNodes++
    return view
  }
  // A notice is content, not a failure: on model and tool cards one node the App
  // cannot draw must not cost the reader the whole card.
  const note = (zh: string,enText: string): NativeView => ({type:'text',tone:'muted',text:en ? enText:zh})
  const unsupported = (key: string,diagnostic: string,reason?: NativeUnsupportedReason): NativeView => {
    const localized = reason ? (en ? UNSUPPORTED_MESSAGES[reason].en : UNSUPPORTED_MESSAGES[reason].zh) : diagnostic
    degradations.push({key,kind:'unsupported',...(reason ? {reason}:{}),blocking:!nonBlocking})
    if (nonBlocking) return note(`（${localized}）`, `(${localized})`)
    issues.push(`${key}: ${diagnostic}`)
    return {type:'callout',tone:'warn',text:en ? `Unavailable in the native view: ${localized}` : `原生界面暂不支持：${localized}`}
  }
  // Web added a component the native compiler never learned. Extract a compact
  // plain-text summary (title, subtitle, first few labels) so the reader still
  // gets key context alongside the web-client pointer.
  const unmapped = (key: string,item: GenuiNode): NativeView => {
    const type = item.type
    const label = en ? `the "${type}" component` : `「${type}」组件`
    const summary = summarizeUnmappedNode(item)
    const guidance = en ? `${label} — open this conversation in the web client to view it` : `${label} — 请在网页版对话中查看完整内容`
    degradations.push({key,kind:'unmapped',componentType:type,blocking:!nonBlocking})
    if (nonBlocking) {
      return summary ? stack([text(summary), note(`（${guidance}）`, `(${guidance})`)]) : note(`（${guidance}）`, `(${guidance})`)
    }
    issues.push(`${key}: ${guidance}`)
    const body = summary ? `${summary}\n${guidance}` : guidance
    return {type:'callout',tone:'warn',text:en ? `Unavailable in the native view: ${body}` : `原生界面暂不支持：${body}`}
  }
  const action = (node: GenuiNode,key: string,kind?: NativeAction['kind']): string => {
    const id = `g${identity}.${key}${kind ? `.${kind}`:''}`
    actions.set(id,{node,key,...(kind ? {kind}:{})})
    return id
  }
  // A fence settles on one visible reply and tool cards are read-only, so
  // per-node interactions they cannot carry become a readable pointer instead of
  // killing the whole card.
  const panelOnly = (key: string) => {
    degradations.push({key,kind:'unsupported',reason:'panel_only',blocking:!nonBlocking})
    if (nonBlocking) return note('（此交互请打开 GenUI 原生面板）','(open the GenUI native panel for this interaction)')
    const msg = en ? UNSUPPORTED_MESSAGES.panel_only.en : UNSUPPORTED_MESSAGES.panel_only.zh
    issues.push(`${key}: ${msg}`)
    return {type:'callout',tone:'warn',text:en ? `Unavailable in the native view: ${msg}` : `原生界面暂不支持：${msg}`}
  }
  const labeled = (label: string | undefined,body: NativeView) => label ? stack([text(label),body]):body
  /** Native `options` carries `{label,value?}` only, so option text stays a plain label. */
  const options = (item: GenuiNode,key: string,labels: string[],selected: string[] = [],multi = false): NativeView => {
    if (labels.length > 8 || new Set(labels).size !== labels.length || labels.some(l => l.length > 80 || /[\r\n]/u.test(l))) return unsupported(key,'options labels/limit','options_limit')
    if (surface === 'tool' || (surface === 'fence' && labels.some(l => l.includes('、')))) return panelOnly(key)
    return markEffective({type:'options',id:surface === 'panel' ? action(item,key):key,options:labels.map(label => ({label,value:label})),...(multi ? {multi:true}:{}),...(surface === 'panel' ? {selected}:{})})
  }
  const choices = (item: GenuiNode,key: string,labels: string[],selected: string[] = []) => options(item,key,labels,selected)
  const children = (items: GenuiNode[],key: string): NativeView[] => items.map((item,i) => node(item,`${key}.${i}`))
  const node = (item: GenuiNode,key: string): NativeView => {
    switch (item.type) {
      case 'row': case 'col': case 'grid': case 'card': {
        if ((item.type === 'row' || item.type === 'grid') && item.items.length >= 2 && item.items.length <= 4) {
          const cards = item.items.flatMap(card => card.type === 'card' && card.title && card.title.length <= 40 && (card.eyebrow?.length ?? 0) <= 12 && card.items.length === 1 && card.items[0]?.type === 'keyvalue' && card.items[0].pairs.length <= 8 && card.items[0].pairs.every(p => p.key.length <= 40 && p.value.length <= 80) ? [{title:card.title,...(card.eyebrow ? {badge:card.eyebrow}:{}),rows:card.items[0].pairs.map(p => [p.key,p.value])}]:[])
          if (cards.length === item.items.length) return markEffective({type:'compare',items:cards})
        }
        const c = children(item.items,key)
        if (item.type === 'card') { if (item.title) c.unshift(text(item.title)); if (item.eyebrow) c.unshift(text(item.eyebrow)) }
        return {type:item.type === 'row' || item.type === 'grid' ? 'row':'stack',children:c}
      }
      case 'text': {
        const t: NativeView = {...text(item.content),...(item.size === 'muted' || item.size === 'caption' ? {tone:'muted'}:{})}
        return item.content.trim().length > 0 ? markEffective(t) : t
      }
      case 'stat': {
        const m: NativeView = {type:'metric',label:item.label,value:item.value,...(item.delta ? {caption:item.delta}:{})}
        return markEffective(item.spark ? stack([m,{type:'chart',kind:'line',categories:item.spark.map((_,i) => String(i+1)),series:[{values:item.spark}]}]):m)
      }
      case 'hero': return markEffective(stack([text(item.title),...(item.value ? [{type:'metric',label:item.label ?? item.title,value:item.value,...(item.delta ? {caption:item.delta}:{})}]:item.delta || item.label ? [text([item.label,item.delta].filter(Boolean).join(' · '))]:[]),...(item.subtitle ? [text(item.subtitle)]:[]),...(item.spark ? [{type:'chart',kind:'line',categories:item.spark.map((_,i) => String(i+1)),series:[{values:item.spark}]}]:[])]))
      case 'badge': return markEffective(text(item.label))
      case 'divider': return markEffective(text(item.label ?? '—'))
      case 'spacer': return text('')
      case 'callout': return markEffective({type:'callout',text:[item.title,item.content].filter(Boolean).join('\n'),tone:tone(item.tone) ?? 'info'})
      case 'progress': {
        // A model card has no progress bar; the number still matters.
        const val = typeof item.value === 'number' && Number.isFinite(item.value) ? item.value : 0
        if (surface === 'fence') return markEffective(text([item.label,`${val}${item.valueLabel ? ` ${item.valueLabel}`:''}`].filter(Boolean).join(' · ')))
        const p: NativeView = {type:'progress',value:val,...(item.label ? {label:item.label}:{}),...(item.valueLabel ? {caption:item.valueLabel}:{})}
        return markEffective(item.target === undefined ? p:stack([p,text(`${en ? 'Target':'目标'}: ${item.target}%`)]))
      }
      case 'steps': return markEffective({type:'steps',items:item.steps.map((step,i) => ({label:step.title,status:item.current !== undefined && i < item.current ? 'done':i === item.current ? 'current':'todo',...(step.desc ? {detail:step.desc}:{})}))})
      case 'timeline': return markEffective({type:'steps',items:item.items.map(i => ({label:i.title,status:'todo',...([i.time,i.desc].some(Boolean) ? {detail:[i.time,i.desc].filter(Boolean).join(' · ')}:{})}))})
      case 'keyvalue': return markEffective(surface === 'fence' ? stack(item.pairs.map(p => text(`${p.key}: ${p.value}`))):{type:'keyValue',items:item.pairs.map(p => [p.key,p.value])})
      case 'list': {
        const q = item.filter ? state.fields[item.filter]?.toLowerCase() ?? '':''
        const entries = item.items.map((item,index) => ({item,index})).filter(({item}) => !q || JSON.stringify(item).toLowerCase().includes(q))
        const rows = entries.map(e => e.item)
        if (surface === 'panel' && rows.every(i => typeof i === 'string' || !('type' in i) || i.type === 'button' || i.type === 'link')) {
          const items = entries.map(({item:i,index}) => {
            if (typeof i === 'string') return {title:i}
            if (!('type' in i)) return {title:i.title,...(i.desc ? {subtitle:i.desc}:{})}
            if (i.type !== 'button' && i.type !== 'link') throw new Error('native list row violated its checked component kind')
            const result = node(i,`${key}.${index}`)
            const id = result.type === 'actions' ? (result.items as {action:string}[])[0]?.action:undefined
            return {title:i.label,...(id ? {action:id}:{})}
          })
          if (!issues.length) return markEffective({type:'list',items})
        }
        if (rows.every(i => typeof i === 'string' || !('type' in i))) {
          const values = rows.map(i => typeof i === 'string' ? {title:i}:{title:(i as {title:string}).title,...((i as {desc?:string}).desc ? {subtitle:(i as {desc:string}).desc}:{})})
          return markEffective(surface === 'fence' ? stack(values.map(i => text([i.title,i.subtitle].filter(Boolean).join('\n')))):{type:'list',items:values})
        }
        return stack(entries.map(({item:i,index}) => typeof i === 'string' ? markEffective(text(i)):'type' in i ? node(i,`${key}.${index}`):markEffective(text([i.title,i.desc].filter(Boolean).join('\n')))))
      }
      case 'table': {
        if (item.export && surface !== 'panel') return panelOnly(key)
        const hasDetailsOrGraphic = Boolean(item.details?.some(Boolean) || item.types?.some(t => !['text','num','delta','badge','index'].includes(t)))
        const scalar = (v: typeof item.rows[number][number]) => typeof v === 'object' && v !== null && GENUI_COMPUTED_CELL in v ? v.value:v
        const display = (v: typeof item.rows[number][number]) => typeof v === 'object' && v !== null && GENUI_COMPUTED_CELL in v ? v.formatted:v
        let rows = item.rows
        const q = item.filter ? state.fields[item.filter]?.toLowerCase() ?? '':''
        if (q) rows = rows.filter(row => (item.filterColumn === undefined ? row:[row[item.filterColumn]]).some(v => tableCellText(v).toLowerCase().includes(q)))
        const sort = item.sortField ? item.columns.indexOf(state.fields[item.sortField] ?? ''):-1
        if (sort >= 0) rows = [...rows].sort((a,b) => typeof scalar(a[sort]!) === 'number' && typeof scalar(b[sort]!) === 'number' ? Number(scalar(a[sort]!))-Number(scalar(b[sort]!)):tableCellText(a[sort]).localeCompare(tableCellText(b[sort])))
        if (!hasDetailsOrGraphic && rows.some(r => r.some(v => typeof display(v) !== 'string' && typeof display(v) !== 'number'))) return unsupported(key,'table cell value','table_cell_value')
        const values = rows.map((r,i) => r.map((v,j) => {
          if (item.types?.[j] === 'index') return i+1
          const d = display(v)
          return typeof d === 'string' || typeof d === 'number' ? d : tableCellText(v)
        }))
        if (item.total) values.push(item.columns.map((_,j) => j === 0 ? en ? 'Total':'合计':rows.every(r => typeof scalar(r[j]!) === 'number') ? rows.reduce((sum,r) => sum+Number(scalar(r[j]!)),0):''))
        const degradedNote = hasDetailsOrGraphic
          ? (degradations.push({key,kind:'unsupported',reason:'table_details_or_graphic',blocking:false}), [note('（展开明细或图形列请在网页版查看）','(View expandable details or graphic columns in the web client)')])
          : []
        // Model cards have no table. Keep the same indices and totals as the panel.
        if (surface === 'fence') {
          const lines = [item.columns, ...values].map(row => row.join(' · ')).join('\n')
          if (lines.length > 2000) return panelOnly(key)
          return markEffective(degradedNote.length ? stack([text(lines), ...degradedNote]) : text(lines))
        }
        const table: NativeView = {type:'table',columns:item.columns,rows:values}
        if (!item.export) return markEffective(degradedNote.length ? stack([table, ...degradedNote]) : table)
        const exports = [
          {type:'copy' as const,label:en ? 'Copy Markdown':'复制 Markdown',text:tableToMarkdown(item.columns,item.rows)},
          {type:'copy' as const,label:en ? 'Copy CSV':'复制 CSV',text:tableToCsv(item.rows)},
        ]
        return markEffective(stack([table,...degradedNote,...exports.map((copy,i) => node(copy,`${key}.export${i}`))]))
      }
      case 'chart': {
        if (item.stacked) return unsupported(key,'stacked chart','chart_stacked')
        const series = item.series?.length ? item.series:[{label:'',data:item.data}]
        const q = item.filter ? state.fields[item.filter]?.toLowerCase() ?? '':''
        const categories = [...new Set(series.flatMap(s => s.data.map(p => p.label)))].filter(l => !q || l.toLowerCase().includes(q))
        if (series.some(s => new Set(s.data.map(p => p.label)).size !== s.data.length || s.data.some(p => p.value !== null && typeof p.value !== 'number'))) return unsupported(key,'chart labels/values','chart_labels_or_values')
        if (item.kind === 'donut' && series.length > 1) return unsupported(key,'multiple donut series','chart_multiple_donut')
        return markEffective({type:'chart',kind:item.kind === 'line' || item.kind === 'donut' ? item.kind:item.horizontal ? 'hbar':'bar',categories,series:series.map(s => ({name:s.label,values:categories.map(l => s.data.find(p => p.label === l)?.value ?? null)}))})
      }
      case 'button': return !item.action ? markEffective(text(item.label)):surface === 'panel' ? markEffective({type:'actions',items:[{label:item.label,action:action(item,key),...(item.tone === 'primary' ? {style:'primary'}:{})}]}):choices(item,key,[item.label])
      case 'select': case 'radio': {
        if (surface === 'fence' && (!item.action || item.type === 'radio' && item.group)) return panelOnly(key)
        const group = item.type === 'select' ? item.id:item.group
        const value = state.fields[group ?? key] ?? (item.selected === undefined ? undefined:item.options[item.selected])
        return labeled(item.label,choices(item,key,item.options,value === undefined ? []:[value]))
      }
      case 'segmented-control': {
        const defaultValue = item.value !== undefined && item.options.includes(item.value) ? item.value : undefined
        if (surface === 'tool') {
          if (defaultValue !== undefined) return markEffective(labeled(item.label, text(defaultValue)))
          return panelOnly(key)
        }
        if (surface === 'fence') {
          if (!item.action) return panelOnly(key)
          return labeled(item.label, choices(item, key, item.options, []))
        }
        const slot = item.id ?? key
        const value = state.fields[slot] ?? defaultValue
        return labeled(item.label, choices(item, key, item.options, value === undefined ? [] : [value]))
      }
      case 'choices': {
        // A decision list: the web row shows each option's own cost, which the
        // native `options` control has nowhere to put. Keep the trade-off
        // visible as a list above the control instead of dropping it, and keep
        // the control itself to the labels so selection still round-trips.
        const items = item.items.slice(0,8)
        // Disabled rows stay readable but must not be selectable: the native
        // control has no disabled state, so it offers enabled labels only.
        const enabled = items.filter(row => row.disabled !== true)
        const multi = item.mode === 'multi' && (item.group === undefined || isGroupedMultiChoice(item))
        // An ungrouped list keeps its own selection under the node key, exactly
        // as the native `select`/`checkbox` handlers do; reading `group` only
        // would paint every ungrouped pick as unselected.
        const slot = item.group ?? key
        const selected = multi ? (state.choices[slot] ?? []):state.fields[slot] === undefined ? []:[state.fields[slot]!]
        const costs = items.some(row => row.disabled === true || row.recommended === true || row.hint !== undefined || row.meta !== undefined || row.reason !== undefined)
          ? [{type:'list',items:items.map(row => ({
            title:[row.label,row.recommended === true ? (en ? 'Recommended':'推荐'):''].filter(Boolean).join(' · '),
            ...(row.disabled === true ? {tone:'warn'}:{}),
            ...((row.disabled === true ? row.reason ?? row.hint:row.hint) !== undefined ? {subtitle:(row.disabled === true ? row.reason ?? row.hint:row.hint)!}:{}),
            ...(row.meta !== undefined ? {trailing:row.meta}:{}),
          }))}]
          : []
        if (!enabled.length) return stack([...costs,unsupported(key,en ? 'no selectable option remains':'没有可选项','choices_none_selectable')])
        const max = multi ? Math.max(1,Math.min(item.max ?? enabled.length,enabled.length)):1
        const hint = multi ? (item.max !== undefined ? (en ? `Pick up to ${max}.`:`最多选 ${max} 项。`):(en ? 'Pick any that apply.':'可多选。')):(en ? 'Pick one option.':'单选。')
        // A tool card cannot be tapped at all.
        if (surface === 'tool') return panelOnly(key)
        if (surface === 'fence') {
          // The App's model card reports exactly one visible choice as a
          // `[dsh-ui reply]`; that visible pick IS the inline selection, so a
          // single-answer list projects as a native options control. A
          // multi-select or a grouped list needs state a one-reply card cannot
          // keep, so those stay on the panel path.
          if (multi || item.group !== undefined) return panelOnly(key)
          // The model card vocabulary has no `list`: fold each row's cost into
          // one line so the trade-off survives next to the tappable options.
          const rows = items.map(row => text([
            row.label,
            row.recommended === true ? (en ? 'Recommended':'推荐'):'',
            row.disabled === true ? (row.reason ?? (en ? 'Unavailable':'不可选')):row.hint,
            row.meta,
          ].filter(Boolean).join(' · ')))
          return stack([
            text(item.title ?? (en ? 'Pick one':'选一个')),
            ...(item.prompt !== undefined && item.prompt !== item.title ? [text(item.prompt)]:[]),
            ...rows,
            note('点选后会将选项作为回复发到对话中。','Tap an option to send it as a reply in this conversation.'),
            options(item,key,enabled.map(row => row.label)),
          ])
        }
        // `submit` is the explicit round trip; without it the selection stays
        // local exactly as the web card does, so no action is registered.
        const submit = item.group === undefined && item.submit !== undefined && item.submit !== '' && item.action !== undefined && item.action.trim() !== ''
          ? [{type:'actions',items:[{label:item.submit,action:action(item,key,'choices-submit')}]}]
          : []
        return stack([
          text(item.title ?? (en ? 'Pick one':'选一个')),
          ...(item.prompt !== undefined && item.prompt !== item.title ? [text(item.prompt)]:[]),
          ...costs,
          options(item,key,enabled.map(row => row.label),selected,multi),
          {type:'text',tone:'muted',text:hint},
          ...submit,
        ])
      }
      case 'checkbox': case 'switch': {
        if (surface === 'tool' || surface === 'fence' && (!item.action || item.type === 'checkbox' && item.group)) return panelOnly(key)
        if (surface === 'fence') return markEffective(labeled(item.label,{type:'confirm',confirmLabel:en ? 'Enable':'开启',cancelLabel:en ? 'Disable':'关闭'}))
        const group = item.type === 'checkbox' ? item.group:undefined
        const checked = state.choices[group ?? key]?.includes(item.type === 'checkbox' ? item[GENUI_CHECKBOX_VALUE] ?? item.label:item.label) ?? item.checked ?? false
        return markEffective(labeled(`${item.label} · ${checked ? en ? 'On':'已开启':en ? 'Off':'已关闭'}`,{type:'confirm',id:action(item,key),confirmLabel:en ? 'Enable':'开启',cancelLabel:en ? 'Disable':'关闭'}))
      }
      case 'tabs': {
        if (surface !== 'panel') return panelOnly(key)
        if (item.tabs.length > 8) return unsupported(key,'tabs option limit','tabs_limit')
        const selected = state.tabs[key] ?? 0, tab = item.tabs[selected] ?? item.tabs[0]
        return markEffective(stack([{type:'options',id:action(item,key,'tab'),options:item.tabs.map((t,i) => ({label:t.label,value:String(i)})),selected:[String(selected)]},...children(tab?.items ?? [],`${key}.t${selected}`)]))
      }
      case 'accordion': {
        if (surface !== 'panel') return panelOnly(key)
        if (item.items.length > 8) return unsupported(key,'accordion option limit','accordion_limit')
        const selected = state.choices[key] ?? []
        return markEffective(stack([{type:'options',id:action(item,key,'accordion'),multi:true,selected,options:item.items.map((s,i) => ({label:s.title,value:String(i)}))},...item.items.flatMap((s,i) => selected.includes(String(i)) ? [text(s.title),...children(s.items,`${key}.a${i}`)]:[])]))
      }
      case 'copy': return surface === 'fence' ? markEffective(text(item.text.length > 400 ? `${item.text.slice(0,400)}…`:item.text)) : surface !== 'panel' ? panelOnly(key):!item.text.length ? unsupported(key,en ? 'no content to copy':'没有可复制的内容','copy_empty'):item.text.length > 8000 ? unsupported(key,'clipboard limit','clipboard_limit'):markEffective({type:'actions',items:[{label:item.label ?? (en ? 'Copy':'复制'),action:action(item,key)}]})
      case 'link': {
        if (!item.href) return markEffective(text(item.label))
        if (surface === 'tool') return panelOnly(key)
        try {const url = new URL(item.href);if (url.protocol !== 'https:' || url.username || url.password || item.href.length > 2048) return unsupported(key,'link scheme/credentials','link_invalid')} catch {return unsupported(key,'link URL','link_invalid')}
        if (surface === 'fence') return markEffective(text(item.label))
        return markEffective({type:'actions',items:[{label:item.label,action:action(item,key)}]})
      }
      case 'image':
        // A model card cannot embed a bitmap; say what the picture was.
        if (surface === 'fence') return markEffective(text([item.alt ?? item.caption ?? (en ? 'image':'图片'),en ? '(image in the web client)':'(图片请在网页版查看)'].join(' · ')))
        if (!/^data:image\/(?:png|jpeg|gif|webp);base64,[A-Za-z0-9+/]+={0,2}$/u.test(item.src) || item.src.length > 65536) return unsupported(key,'image needs embedded PNG/JPEG/GIF/WebP','image_unsupported')
        return markEffective({type:'image',src:item.src,...(item.alt ? {alt:item.alt}:{}),...(item.caption ? {caption:item.caption}:{})})
      case 'qrcode':
        // The native card has no QR renderer; name the code so siblings stay usable.
        return markEffective(text([item.alt ?? item.caption ?? (en ? 'QR code':'二维码'),en ? '(scan in the web client)':'(请在网页版扫码)'].join(' · ')))
      case 'image-group': return stack(item.items.map((i,n) => node({type:'image',...i},`${key}.${n}`)))
      case 'submit': {
        if (surface !== 'panel') return panelOnly(key)
        const {registry,resolved:submission} = nativeSubmission(spec,state,item.groups)
        const members = (item.groups ?? [...registry.members.keys()]).flatMap(k => registry.members.get(k) ? [registry.members.get(k)!]:[])
        if (item.groups && members.some(m => m.kind === 'field' && m.fieldType !== 'select' && m.fieldType !== 'segmented-control')) return unsupported(key,en ? 'this form requires an input the native App does not provide':'此表单需要原生界面尚未提供的输入项','submit_unsupported_input')
        if (!item.action && !submission.localGradeEligible) return markEffective(text(item.label))
        return markEffective(state.feedback[key] ? stack([...feedbackBlocks(state.feedback[key]!),{type:'actions',items:[{label:en ? 'Try again':'重新作答',action:action(item,key,'reset')}]}]):{type:'actions',items:[{label:item.label ?? (en ? 'Submit':'提交'),action:action(item,key)}]})
      }
      case 'quiz': {
        if (surface !== 'panel') return panelOnly(key)
        const selected = state.choices[key] ?? [], answer = selected[0] === undefined ? undefined:item.options[Number(selected[0])]
        return markEffective(stack([text(item.question),{type:'options',id:action(item,key),options:item.options.map((o,i) => ({label:o.label,value:String(i)})),selected},...(answer ? [{type:'callout',tone:answer.correct ? 'good':'warn',text:answer.feedback ?? item.explanation ?? (answer.correct ? en ? 'Correct':'回答正确':en ? 'Try again':'再想一想')}]:[])]))
      }
      case 'x-post': {
        const handle = item.author.handle ? ` @${item.author.handle.replace(/^@+/u,'')}`:''
        const limit = item.limit ?? X_POST_LIMIT
        return markEffective(stack([text(`${item.author.name}${handle}`),...item.posts.map((post,i) => {
          const s = xCharStatus(post.text,limit)
          return stack([text(post.text.slice(0,2000)),{type:'text',tone:'muted',text:`${item.posts.length > 1 ? `${i+1}/${item.posts.length} · `:''}${s.weightedLength}/${limit}${s.level === 'over' || s.level === 'invalid' ? en ? ' · X would reject this post':' · X 会拒绝这条帖子':''}`}])
        })]))
      }
      case 'linkedin-post': {
        const fold = linkedInFold(item.text,item.device ?? 'desktop')
        return markEffective(stack([text([item.author.name,item.author.headline].filter(Boolean).join(' · ')),text(item.text.slice(0,2000)),{type:'text',tone:'muted',text:fold.truncated ? en ? `≈ First ${fold.visibleChars} of ${fold.totalChars} characters visible before "see more" (estimate; LinkedIn doesn't publish the cut-off)`:`≈ “see more”前可见 ${fold.totalChars} 字符中的前 ${fold.visibleChars} 个（估算；LinkedIn 未公布折叠位置）`:en ? `≈ No "see more" fold (estimate; LinkedIn doesn't publish the cut-off)`:'≈ 全文可见，无“see more”（估算；LinkedIn 未公布折叠位置）'}]))
      }
      case 'entity-card': {
        const parts: NativeView[] = [text(truncateText(item.name, 2000))]
        if (item.image) {
          parts.push(node({type:'image',src:item.image,...(item.imageAlt ? {alt:item.imageAlt}:{})},`${key}.image`))
        }
        if (item.description) parts.push(text(truncateText(item.description, 2000)))
        if (item.metadata?.length) {
          const pairs = item.metadata.slice(0, 24)
          if (surface === 'fence') {
            parts.push(text(truncateText(pairs.map(m => `${m.label}: ${m.value}`).join('\n'), 2000)))
          } else {
            parts.push({type:'keyValue',items:pairs.map(m => [truncateText(m.label, 200), truncateText(m.value, 200)])})
          }
        }
        if (item.href) {
          parts.push(node({type:'link',label:truncateText(item.sourceLabel ?? item.href, 200),href:item.href},`${key}.href`))
        } else if (item.sourceLabel) {
          parts.push(note(truncateText(item.sourceLabel, 2000), truncateText(item.sourceLabel, 2000)))
        }
        if (item.actions?.length) {
          if (surface === 'panel') {
            for (const [i, act] of item.actions.slice(0, 4).entries()) {
              parts.push(node({type:'button',label:act.label,action:act.action,...(act.tone ? {tone:act.tone}:{})},`${key}.a${i}`))
            }
          } else {
            parts.push(panelOnly(`${key}.actions`))
          }
        }
        return markEffective(stack(parts))
      }
      case 'compare': {
        const parts: NativeView[] = []
        if (item.title) parts.push(text(truncateText(item.title, 2000)))
        const appendPanel = (panel: GenuiComparePanel, fallbackLabel: string, panelKey: string): void => {
          parts.push(text(truncateText(panel.label ?? fallbackLabel, 2000)))
          const img = node({
            type: 'image',
            src: panel.src,
            ...(panel.alt ? { alt: panel.alt } : {}),
            ...(panel.caption ? { caption: panel.caption } : {}),
          }, panelKey)
          parts.push(img)
          if (img.type !== 'image' && panel.caption && panel.alt) {
            parts.push(text(truncateText(panel.caption, 2000)))
          }
        }
        appendPanel(item.before, en ? 'Before' : '对比前', `${key}.before`)
        appendPanel(item.after, en ? 'After' : '对比后', `${key}.after`)
        if (item.mode === 'slider') {
          parts.push(note('（滑块拖动对比请在网页版查看）', '(Interactive slider comparison is available in the web client)'))
        }
        return markEffective(stack(parts))
      }
      case 'diff': return markEffective(stack(formatDiffSummary(item.diffs, surface, en)))
      case 'file-tree': return markEffective(stack(formatFileTree(item.items, surface, en)))
      case 'code': return markEffective(text(item.code))
      case 'visual': return labeled(item.title, unsupported(key, en ? 'open this visual in the web conversation' : '请在网页版对话中查看自由展示区', 'visual_web_only'))
      case 'json': return markEffective(text(JSON.stringify(item.value,null,2)))
      case 'avatar': return markEffective(text(item.name))
      case 'breadcrumb': return markEffective(text(item.items.join(' › ')))
      case 'icon': return markEffective(text(item.label ?? item.name))
      case 'arrow': return markEffective(text([item.dir === 'right' ? '→':'↓',item.label].filter(Boolean).join(' ')))
      default: return unmapped(key,item)
    }
  }
  const resolved = spec.computed?.length ? resolveComputedSpec(spec,evaluateComputed(spec,state.fields)):spec
  return {view:{...stack(children(resolved.items,'n')),...(spec.title ? {title:spec.title}:{})},actions,issues,degradations,identity,hasEffectiveContent:effectiveNodes > 0}
}

/** The published native budgets; refuse truncation of meaningful content. */
export function fitsNativeView(view: NativeView,surface: NativeSurface): boolean {
  let count = 0
  const panel = surface === 'panel'
  const visit = (v: NativeView,depth: number): boolean => {
    if (++count > (panel ? 120:40) || depth > (panel ? 8:6)) return false
    for (const [key,value] of Object.entries(v)) if (typeof value === 'string' && value.length > (key === 'src' ? 65536:key === 'text' ? 2000:key === 'title' ? 80:200)) return false
    if (v.type === 'stack' || v.type === 'row') {const c = v.children as NativeView[];if (!c.length || c.length > (panel ? 32:16) || !c.every(p => visit(p,depth+1))) return false}
    if (v.type === 'chart') {const c = v.categories as string[],s = v.series as {name?:string}[];if (c.length > 60 || c.some(l => l.length > 200) || s.length > 6 || s.some(i => (i.name?.length ?? 0) > 200)) return false}
    if (v.type === 'table') {const c = v.columns as string[],r = v.rows as unknown[][];if (c.length > 8 || c.some(l => l.length > 200) || r.length > 50 || r.some(row => row.length !== c.length || row.some(v => String(v).length > 200))) return false}
    if (v.type === 'steps') {const a = v.items as {label:string;detail?:string}[];if (a.length > 12 || a.some(i => i.label.length > 200 || (i.detail?.length ?? 0) > 200)) return false}
    if (v.type === 'keyValue') {const a = v.items as string[][];if (a.length > 24 || a.some(p => p.some(v => v.length > 200))) return false}
    if (v.type === 'list') {const a = v.items as {title:string;subtitle?:string}[];if (a.length > 50 || a.some(i => i.title.length > 200 || (i.subtitle?.length ?? 0) > 200)) return false}
    if (v.type === 'options') {const a = v.options as {label:string;value?:string;description?:string}[];if (a.length > 8 || a.some(i => !i.label.trim() || i.label.length > 80 || (i.description?.length ?? 0) > 200 || (i.value?.length ?? 0) > 200)) return false}
    if (v.type === 'compare') {const a = v.items as {title:string;badge?:string;rows:string[][]}[];if (a.length < 2 || a.length > 4 || a.some(i => i.title.length > 40 || (i.badge?.length ?? 0) > 12 || i.rows.length > 8 || i.rows.some(row => row[0]!.length > 40 || row[1]!.length > 80))) return false}
    if (v.type === 'actions') {const a = v.items as {label:string;action:string}[];if (a.length > 4 || a.some(i => i.label.length > 200 || i.action.length > 64)) return false}
    if ((v.type === 'options' || v.type === 'confirm') && typeof v.id === 'string' && v.id.length > 64) return false
    return true
  }
  return visit(view,1) && new TextEncoder().encode(JSON.stringify(view)).length <= (panel ? 32768:surface === 'fence' ? 16384:8192)
}

/** Fixed stack root is deliberately unknown to the web component vocabulary. */
export function compileDualNativeFence(spec: GenuiSpec): DualNativeFenceResult {
  if (spec.panel || spec.append) return { dual: null, degradations: [], skipReason: 'panel_or_append' }
  const r = compileDshGo(spec, 'fence')
  if (r.issues.length) return { dual: null, degradations: r.degradations, skipReason: 'blocking_issues' }
  if (!fitsNativeView(r.view, 'fence')) {
    return { dual: null, degradations: r.degradations, skipReason: 'budget_exceeded' }
  }
  // The App settles the whole model card after one visible reply.
  const answers = (v: NativeView): number => Number(v.type === 'options' || v.type === 'confirm') + ((v.children ?? []) as NativeView[]).reduce((sum, c) => sum + answers(c), 0)
  if (answers(r.view) > 1) return { dual: null, degradations: r.degradations, skipReason: 'multiple_controls' }
  const dual = { ...spec, ...r.view }
  if (new TextEncoder().encode(JSON.stringify(dual)).length > 16384) {
    return { dual: null, degradations: r.degradations, skipReason: 'dual_size_exceeded' }
  }
  return { dual, degradations: r.degradations }
}

export function dualNativeFence(spec: GenuiSpec): Record<string,unknown> | null {
  return compileDualNativeFence(spec).dual
}
