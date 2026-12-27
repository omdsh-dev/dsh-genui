/**
 * GenUI 节点诊断共享逻辑。
 * @module @changfenhuang/dsh-genui/plugin/genui-diagnostic
 */

import { errorNodePath, nodeSlotAt, type GenuiProcessResult } from '../client/guard.ts'
import { COMPONENT_SCHEMAS } from '../client/genui-runtime/schema.ts'
import { isComponentRoot, wrapSingleComponentRoot } from '../client/spec.ts'
import { isComponentTail } from '../shared/fence-repair.ts'

/** 常见 JSON 语法错因列表，供校验工具与同回合围栏自修共享。 */
export const COMMON_CAUSES = 'likely_causes=unbalanced_delimiters,unescaped_quote,trailing_comma,unterminated_string,unescaped_backslash,unescaped_newline,unescaped_control_char'

/** 统计字符串字面量之外的结构括号数量。 */
function bracketCounts(raw: string): { '{': number; '}': number; '[': number; ']': number } {
  const counts = { '{': 0, '}': 0, '[': 0, ']': 0 }
  let inString = false
  let escaped = false
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]!
    if (escaped) {
      escaped = false
      continue
    }
    if (inString) {
      if (ch === '\\') escaped = true
      else if (ch === '"') inString = false
      continue
    }
    if (ch === '"') {
      inString = true
      continue
    }
    if (ch === '{') counts['{'] += 1
    else if (ch === '}') counts['}'] += 1
    else if (ch === '[') counts['['] += 1
    else if (ch === ']') counts[']'] += 1
  }
  return counts
}

/** 为非法 JSON 正文生成稳定的括号计数与增删建议字段。 */
export function bracketDiagnostic(raw: string): string[] {
  const c = bracketCounts(raw)
  const fields = [`braces_open=${c['{']}`, `braces_close=${c['}']}`, `brackets_open=${c['[']}`, `brackets_close=${c[']']}`]
  if (c['{'] !== c['}']) {
    const d = c['{'] - c['}']
    fields.push(`brace_delta=${d}`, `brace_action=${d > 0 ? `add:${d}` : `remove:${-d}`}`)
  }
  if (c['['] !== c[']']) {
    const d = c['['] - c[']']
    fields.push(`bracket_delta=${d}`, `bracket_action=${d > 0 ? `add:${d}` : `remove:${-d}`}`)
  }
  return fields
}

/** Keep tool validation and same-turn correction instructions consistent (#488). */
export function trailingContentGuidance(tail: string): string[] {
  return [
    ...(isComponentTail(tail) ? [
      'required=put_all_components_in_one_root_items_array',
      'example={"items":[{"type":"text","content":"A"},{"type":"callout","content":"B"}]}',
      'do_not_echo_diagnostics=true',
    ] : ['required=close_fence_before_following_content']),
    'preserve_unconsumed_content=true',
  ]
}

/** 获取指定组件类型已知字段，保持提示顺序稳定。 */
function knownFieldsOf(type: string): string[] {
  const schema = COMPONENT_SCHEMAS[type]
  if (schema === undefined) return []
  return [...schema.required, ...Object.keys(schema.optional)]
}

/** 根据节点路径读取模型声明的节点对象（支持嵌套容器与裸单组件根）。 */
function declaredNodeAt(value: unknown, path: string): Record<string, unknown> | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const root = (isComponentRoot(value) ? wrapSingleComponentRoot(value) : value) as Record<string, unknown> | null
  if (root === null) return undefined
  const slot = nodeSlotAt(root, path)
  if (slot === undefined) return undefined
  const current = slot.array[slot.index]
  return typeof current === 'object' && current !== null && !Array.isArray(current)
    ? current as Record<string, unknown>
    : undefined
}

/** 将校验错误转换为固定协议字段。 */
function fieldSymptom(error: string, path: string, type: string): string {
  const rest = error.slice(path.length)
  const unknown = /^\.([A-Za-z0-9_-]+): unknown field\b/.exec(rest)
  if (unknown !== null) {
    const known = knownFieldsOf(type)
    return [`error=unknown_field`, `field=${unknown[1]}`, ...(known.length === 0 ? [] : [`allowed=${known.join(',')}`])].join('\n')
  }
  const missing = /requires ([A-Za-z0-9_-]+)/.exec(rest)
  if (missing !== null) return `error=missing_required_field\nfield=${missing[1]}`
  const detail = rest.replace(/^[:.]\s*/, '').slice(0, 120)
  return `error=validation_error\ndetail=${JSON.stringify(detail)}`
}

/** 获取校验错误中声明的组件类型。 */
function errorTypeOf(error: string): string | undefined {
  return /type '([^']+)'/.exec(error)?.[1]
}

/** 生成报错声明节点的路径、类型和字段诊断。 */
function droppedNodeDiagnosis(processed: GenuiProcessResult, raw: unknown): string[] {
  const byPath = new Map<string, string[]>()
  for (const error of processed.errors) {
    const path = errorNodePath(error)
    if (path === null) continue
    const bucket = byPath.get(path)
    if (bucket === undefined) byPath.set(path, [error])
    else bucket.push(error)
  }
  const lines: string[] = []
  for (const [path, errors] of byPath) {
    const node = declaredNodeAt(raw, path)
    const type = (typeof node?.type === 'string' ? node.type : undefined)
      ?? errors.map(errorTypeOf).find(candidate => candidate !== undefined)
    const emitted = node === undefined ? [] : Object.keys(node).filter(key => key !== 'type')
    const symptoms = [...new Set(errors.map(error => fieldSymptom(error, path, type ?? 'unknown')))]
    lines.push([
      `node=${path}`,
      `type=${type ?? 'unknown'}`,
      ...symptoms,
      ...(emitted.length === 0 ? [] : [`written=${emitted.join(',')}`]),
    ].join('\n'))
  }
  return lines
}

/** 组装被丢弃/裁除节点的统一诊断协议字段。 */
function formatDroppedFailure(processed: GenuiProcessResult, raw: unknown, renderedNativeCount: number): string[] {
  const dropped = processed.declaredNativeCount - renderedNativeCount
  const diagnosis = droppedNodeDiagnosis(processed, raw)
  return [
    `declared=${processed.declaredNativeCount}`,
    `rendered=${renderedNativeCount}`,
    `dropped=${dropped}`,
    ...diagnosis.flatMap(line => [line, '']),
    ...processed.errors.map(error => `diagnostic=${JSON.stringify(error)}`),
  ]
}

/**
 * 报告被丢弃的组件，并保留模型可以直接修正的字段信息。
 *
 * @param processed - 节点处理结果。
 * @param raw - 节点处理使用的原始值。
 * @returns 可嵌入调用方协议的诊断字段；没有节点被丢弃时返回 undefined。
 */
export function droppedNodeFailure(processed: GenuiProcessResult, raw: unknown): string[] | undefined {
  if (!processed.errors.some(error => error.startsWith('repair dropped '))) return undefined
  return formatDroppedFailure(processed, raw, processed.renderedNativeCount)
}

/**
 * 报告在部分修复（partialRepairGenuiSpec）中被裁除的原生组件。
 *
 * 适用于 repair 阶段保留了节点（未产生 `repair dropped` 错误），但校验失败后
 * 被 `partialRepairGenuiSpec` 裁除的场景（如空数据 `chart`）。
 *
 * @param processed - 原始规格处理结果。
 * @param raw - 节点处理使用的原始值。
 * @param renderedNativeCount - 局部修复后实际保留的原生节点数。
 * @returns 可嵌入调用方协议的诊断字段；未发生原生节点裁除时返回 undefined。
 */
export function prunedNodeFailure(
  processed: GenuiProcessResult,
  raw: unknown,
  renderedNativeCount: number,
): string[] | undefined {
  const dropped = droppedNodeFailure(processed, raw)
  if (dropped !== undefined) return dropped
  if (renderedNativeCount >= processed.declaredNativeCount) return undefined
  return formatDroppedFailure(processed, raw, renderedNativeCount)
}
