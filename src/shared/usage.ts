/** v1 is a closed counter vocabulary. Neither side accepts arbitrary dimensions. */
import { GENUI_NATIVE_TYPES } from '../client/genui-runtime/schema.ts'

export const USAGE_PATH = '/api/genui/usage'
export const RETENTION_DAYS = 30

export const BUILTIN_TEMPLATE_IDS = [
  'dashboard', 'compare', 'steps', 'quiz', 'computed', 'echart',
  'tabs', 'choices', 'gantt', 'diagram', '3d', 'x-post',
] as const
export type BuiltinTemplateId = typeof BUILTIN_TEMPLATE_IDS[number]

export const NATIVE_UNSUPPORTED_REASONS = [
  'options_limit',
  'panel_only',
  'table_details_or_graphic',
  'table_cell_value',
  'chart_stacked',
  'chart_labels_or_values',
  'chart_multiple_donut',
  'choices_none_selectable',
  'tabs_limit',
  'accordion_limit',
  'copy_empty',
  'clipboard_limit',
  'link_invalid',
  'image_unsupported',
  'submit_unsupported_input',
  'visual_web_only',
] as const
export type NativeUnsupportedReason = typeof NATIVE_UNSUPPORTED_REASONS[number]

const V1_CLIENT_METRICS = [
  'effect.visible', 'effect.streamed', 'effect.actionable', 'effect.used', 'effect.result',
  'outcome.copy', 'outcome.table_copy', 'outcome.copy_failed', 'outcome.quiz', 'outcome.graded',
  'outcome.form_sent', 'outcome.form_failed', 'outcome.form_unavailable',
  'client.start', 'client.dropped',
  'fence.inline', 'fence.panel', 'fence.invalid_json', 'fence.invalid_spec', 'fence.trailing',
  'fence.syntax_recovered', 'fence.partial', 'fence.warning',
  'card.inline', 'card.tool', 'card.sidechat', 'card.viewed', 'card.interacted', 'render.error',
  'panel.replace', 'panel.append', 'panel.patch', 'panel.rejected', 'panel.shown', 'panel.expand', 'panel.collapse',
  'panel.clear', 'panel.command', 'panel.instruction', 'template.open', 'template.insert',
  'achievements.open', 'settings.saved', 'settings.failed',
  'action.inline', 'action.sidechat', 'action.panel', 'action.sent', 'action.failed', 'action.unavailable',
  'action.lt250ms', 'action.lt1s', 'action.lt5s', 'action.gte5s', 'action.other',
  'export.html', 'export.json', 'export.html_failed', 'export.json_failed',
  'qr.link_ready', 'qr.link_failed', 'mermaid.preview', 'mermaid.ready', 'mermaid.failed',
  ...Array.from(GENUI_NATIVE_TYPES, type => 'component.' + type),
  ...Array.from(GENUI_NATIVE_TYPES, type => 'control.' + type),
] as const

const V1_HOST_METRICS = [
  'distribution.registry', 'distribution.github', 'distribution.git', 'distribution.archive',
  'distribution.local', 'distribution.unknown', 'entry.script', 'version.upgrade',
  'onboarding.first_seen', 'onboarding.upgrade',
  'assistant.message', 'assistant.with_fence', 'assistant.fences',
  'validate.valid', 'validate.warning', 'validate.repaired', 'validate.invalid',
  'render_ui.valid', 'render_ui.invalid', 'feedback.repair', 'feedback.delivery', 'feedback.failed',
  'qr.delivered', 'qr.failed', 'native.action', 'native.followup',
] as const

/** Keys accepted by the existing remote v1 collector endpoint. */
export const REMOTE_V1_METRICS = new Set<string>([
  ...V1_CLIENT_METRICS,
  ...V1_HOST_METRICS,
])

export const CLIENT_METRICS = new Set<string>([
  ...V1_CLIENT_METRICS,
  // Lightweight chart image export & preview closure (Solution 1)
  'export.png', 'export.svg', 'export.png_failed', 'export.svg_failed', 'chart.zoom',
  // Local high-frequency interaction breakdown (Solution 3)
  'local.table_sort', 'local.table_filter', 'local.table_expand',
  'local.slider_adjust', 'local.compare_drag', 'local.computed_update', 'local.when_toggle',
  // Built-in template insertion distribution (Solutions 2 & 3)
  ...BUILTIN_TEMPLATE_IDS.map(id => 'template.insert.' + id),
  // Component-level render error attribution (Solution 3)
  ...Array.from(GENUI_NATIVE_TYPES, type => 'render.error.' + type),
])

export const HOST_METRICS = [
  ...V1_HOST_METRICS,
  // Config tier daily flags (Solution 3)
  'config.fence.full', 'config.fence.minimal', 'config.fence.strict', 'config.fence.false',
  'config.skill.full', 'config.skill.compact',
  // dsh-go native budget exceeded per surface (Solutions 3 & 4)
  'native.budget_exceeded.tool', 'native.budget_exceeded.fence', 'native.budget_exceeded.panel',
  // dsh-go native unsupported reasons (Solutions 3 & 4)
  ...NATIVE_UNSUPPORTED_REASONS.map(reason => `native.unsupported.${reason}` as const),
  // Component-level validation & native unmapped attribution (Solutions 3 & 4)
  ...Array.from(GENUI_NATIVE_TYPES, type => `validate.invalid.${type}` as const),
  ...Array.from(GENUI_NATIVE_TYPES, type => `validate.repaired.${type}` as const),
  ...Array.from(GENUI_NATIVE_TYPES, type => `native.unmapped.${type}` as const),
] as const

export interface UsageStatus {
  enabled: boolean
  sharing: boolean
  notice: boolean
  upgrade: boolean
  locked: boolean
}
export type HostMetric = typeof HOST_METRICS[number]
export type CountHost = (metric: HostMetric, amount?: number) => void
export interface UsageRow { day: string; metric: string; count: number }

const HOST_METRIC_SET = new Set<string>(HOST_METRICS)
export function isHostMetric(metric: string): metric is HostMetric {
  return HOST_METRIC_SET.has(metric)
}

export function usageCsv(rows: UsageRow[]): string {
  // UTC days, fixed keys and integers only, safe to open directly in spreadsheets.
  return 'day,metric,count\r\n' + rows.map(r => `${r.day},${r.metric},${r.count}\r\n`).join('')
}
