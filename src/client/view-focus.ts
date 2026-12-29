import { evaluateWhen, type ConditionState } from './conditions.ts'
import type { ViewFocusContext } from './interaction-store.ts'
import type { GenuiChartDatum, GenuiNode, GenuiSpec } from './spec.ts'
import { isTableGroupHeaderRow, tableRowsForDetails } from './table-details.ts'
import { tableCellText } from './table-export.ts'
import { walkGenuiNodes } from './walk-spec.ts'

/** Test the selected item itself. A patch can keep the node id and replace its data. */
function containsFocus(node: GenuiNode, focus: ViewFocusContext): boolean {
  const label = focus.label.trim()
  switch (node.type) {
    case 'chart':
    case 'echart': {
      // Arbitrary ECharts options can generate names at runtime.
      if (node.type === 'echart' && node.option !== undefined) return true
      if (node.type === 'echart' && node.links?.some(link => link.from === label || link.to === label)) return true
      const matches = (d: GenuiChartDatum) => d.label.trim() === label
        && (focus.value === undefined || String(d.value) === focus.value)
      return Boolean(node.data?.some(matches) || node.series?.some(s => s.data.some(matches)))
    }
    case 'table':
      return tableRowsForDetails(node).some(row => Array.isArray(row) && !isTableGroupHeaderRow(row, node.types)
        && tableCellText(row[node.selectColumn ?? 0] ?? row[0]).trim() === label)
    case 'diagram':
      return node.nodes.some(item => item.id === (focus.value ?? label) && (item.label ?? item.id).trim() === label)
    default:
      return false
  }
}

export function isCurrentViewFocus(spec: GenuiSpec, focus: ViewFocusContext, state: ConditionState): boolean {
  if (typeof focus.label !== 'string' || !focus.label.trim()) return false
  if (focus.nodeId !== undefined && state.conditionHidden?.has(focus.nodeId)) return false
  let found = false
  walkGenuiNodes(spec, (node, _path, ancestors) => {
    if (found || node.type !== focus.nodeType || node.id !== focus.nodeId) return
    if (node.when && !evaluateWhen(node.when, state)) return
    if (ancestors.some(a => !evaluateWhen(a.condition, state))) return
    found = containsFocus(node, focus)
  })
  return found
}
