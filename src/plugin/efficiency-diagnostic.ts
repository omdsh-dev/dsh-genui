import type { GenuiNode, GenuiSpec } from '../client/spec.ts'

export type EfficiencyWarningKind =
  | 'single_child_card'
  | 'dual_focal_point'
  | 'repeated_computed_field'

export interface EfficiencyWarning {
  readonly kind: EfficiencyWarningKind
  readonly path: string
  readonly detail: string
}

const COMPUTED_PLACEHOLDER_RE = /\{\{([A-Za-z_][A-Za-z0-9_]*)\}\}/g

/** 自带外框/边界的组件，不应用无语义底色的带标题单卡再包一层。 */
const SELF_BOUNDED_CHILD_TYPES = new Set([
  'table',
  'echart',
  'plot',
  'gantt',
  'schedule',
  'choices',
])

/** 从任意值中收集对 computed 字段的引用（`{{id}}` 或 `{"$computed":"id"}`）。 */
function collectComputedRefs(value: unknown, out: Set<string>): void {
  if (typeof value === 'string') {
    for (const match of value.matchAll(COMPUTED_PLACEHOLDER_RE)) {
      if (match[1]) out.add(match[1])
    }
    return
  }
  if (Array.isArray(value)) {
    for (const item of value) collectComputedRefs(item, out)
    return
  }
  if (value !== null && typeof value === 'object') {
    const record = value as Record<string, unknown>
    if (typeof record.$computed === 'string' && record.$computed.length > 0) {
      out.add(record.$computed)
      return
    }
    for (const [key, entry] of Object.entries(record)) {
      if (key === 'items' || key === 'tabs' || key === 'details') continue
      collectComputedRefs(entry, out)
    }
  }
}

/**
 * 收集轻量、非阻断的呈现效率提醒：
 * 1. `single_child_card`：非语义风险列表的 `card` 仅包裹单个子节点；
 * 2. `dual_focal_point`：同一规格同时包含 `hero` 与 `text(size:"display")`（或 `stat(size:"hero")`）；
 * 3. `repeated_computed_field`：同一 `computed` 字段在 3 种及以上不同展示组件类型中重复出现。
 */
export function collectEfficiencyWarnings(spec: GenuiSpec): EfficiencyWarning[] {
  const warnings: EfficiencyWarning[] = []
  let heroPath: string | undefined
  let displayPath: string | undefined
  const computedFieldComponents = new Map<string, Set<string>>()

  function visit(node: GenuiNode, path: string): void {
    if (node.type === 'hero' && heroPath === undefined) {
      heroPath = path
    }
    if (node.type === 'text' && node.size === 'display' && displayPath === undefined) {
      displayPath = path
    }
    if (node.type === 'stat' && node.size === 'hero' && displayPath === undefined) {
      displayPath = path
    }

    if (node.type === 'card' && !node.tone && node.items.length === 1) {
      const onlyChild = node.items[0]
      if (onlyChild) {
        if (!node.title && !['grid', 'row', 'col'].includes(onlyChild.type)) {
          warnings.push({
            kind: 'single_child_card',
            path,
            detail: `card wraps a single ${onlyChild.type} child; consider placing it directly without an extra card wrapper`,
          })
        } else if (node.title && SELF_BOUNDED_CHILD_TYPES.has(onlyChild.type)) {
          warnings.push({
            kind: 'single_child_card',
            path,
            detail: `titled card wraps a single self-bounded ${onlyChild.type}; use an h3 heading and spacing instead of an extra card wrapper`,
          })
        }
      }
    }

    // 统计计算字段在不同展示组件类型中的重复使用
    if (spec.computed && spec.computed.length > 0 && node.type !== 'card' && node.type !== 'grid' && node.type !== 'row' && node.type !== 'col' && node.type !== 'tabs' && node.type !== 'accordion' && node.type !== 'carousel') {
      const refs = new Set<string>()
      collectComputedRefs(node, refs)
      for (const fieldId of refs) {
        let kinds = computedFieldComponents.get(fieldId)
        if (!kinds) {
          kinds = new Set<string>()
          computedFieldComponents.set(fieldId, kinds)
        }
        kinds.add(node.type)
      }
    }

    // 递归遍历子节点
    switch (node.type) {
      case 'card':
      case 'row':
      case 'col':
      case 'grid':
      case 'carousel':
        node.items.forEach((child, i) => visit(child, `${path}.items[${i}]`))
        break
      case 'tabs':
        node.tabs.forEach((tab, i) => {
          // Mutually exclusive pages do not compete for the same focal point.
          for (const warning of collectEfficiencyWarnings({ ...spec, items: tab.items })) {
            warnings.push({ ...warning, path: `${path}.tabs[${i}].${warning.path}` })
          }
        })
        break
      case 'accordion':
        node.items.forEach((item, i) => {
          item.items.forEach((child, j) => visit(child, `${path}.items[${i}].items[${j}]`))
        })
        break
      case 'list':
        node.items.forEach((item, i) => {
          if (typeof item === 'object' && item !== null && 'type' in item && typeof item.type === 'string') {
            visit(item as GenuiNode, `${path}.items[${i}]`)
          }
        })
        break
      case 'table':
        node.details?.forEach((detail, i) => {
          detail?.forEach((child, j) => visit(child, `${path}.details[${i}][${j}]`))
        })
        break
    }
  }

  spec.items.forEach((node, i) => visit(node, `items[${i}]`))

  if (heroPath !== undefined && displayPath !== undefined) {
    warnings.push({
      kind: 'dual_focal_point',
      path: displayPath,
      detail: `spec combines ${heroPath} (hero) with ${displayPath}; keep a single visual focal point`,
    })
  }

  if (spec.computed && spec.computed.length > 0) {
    const declared = new Set(spec.computed.map(item => item.id))
    for (const [fieldId, componentTypes] of computedFieldComponents) {
      if (declared.has(fieldId) && componentTypes.size >= 3) {
        const list = [...componentTypes].sort().join(',')
        warnings.push({
          kind: 'repeated_computed_field',
          path: `computed.${fieldId}`,
          detail: `computed field '${fieldId}' is repeated across ${componentTypes.size} component types (${list}); prefer a single primary representation`,
        })
      }
    }
  }

  return warnings
}
