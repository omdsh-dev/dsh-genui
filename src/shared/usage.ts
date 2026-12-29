/**
 * Closed counter vocabulary, split into two layers:
 * - `REMOTE_V1_*`: frozen v1 allowlist accepted by the remote Worker. Never add
 *   new keys here without a coordinated Worker schema bump.
 * - `LOCAL_*`: local-only counters stored in the owner's SQLite and shown in
 *   UsageSummary / CSV / JSON exports, never uploaded to the v1 Worker.
 */
import { GENUI_NATIVE_TYPES } from '../client/genui-runtime/schema.ts'

export const USAGE_PATH = '/api/genui/usage'
export const RETENTION_DAYS = 30

export const REMOTE_V1_CLIENT_METRICS = new Set([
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
])

export const LOCAL_CLIENT_METRICS = new Set([
  'control.quiz-explain',
  'panel.tools_open', 'panel.continue_with_state', 'card.refine',
  'tool.save', 'tool.update', 'tool.open', 'tool.delete', 'tool.undo', 'tool.reset', 'tool.import',
  'visual.state_save', 'visual.action_blocked', 'visual.timeout',
  'export.svg', 'export.png', 'export.svg_failed', 'export.png_failed',
  'settings.skill_compact', 'settings.skill_full',
])

export const CLIENT_METRICS = new Set([
  ...REMOTE_V1_CLIENT_METRICS,
  ...LOCAL_CLIENT_METRICS,
])

export const REMOTE_V1_HOST_METRICS = [
  'distribution.registry', 'distribution.github', 'distribution.git', 'distribution.archive',
  'distribution.local', 'distribution.unknown', 'entry.script', 'version.upgrade',
  'onboarding.first_seen', 'onboarding.upgrade',
  'assistant.message', 'assistant.with_fence', 'assistant.fences',
  'validate.valid', 'validate.warning', 'validate.repaired', 'validate.invalid',
  'render_ui.valid', 'render_ui.invalid', 'feedback.repair', 'feedback.delivery', 'feedback.failed',
  'qr.delivered', 'qr.failed', 'native.action', 'native.followup',
] as const

export const LOCAL_HOST_METRICS = [
  'settings.skill_compact', 'settings.skill_full',
  'native.degraded', 'native.fence_skipped', 'native.tool_null',
  'native.degrade_unmapped', 'native.degrade_unsupported', 'native.degrade_panel_only',
] as const

export const HOST_METRICS = [
  ...REMOTE_V1_HOST_METRICS,
  ...LOCAL_HOST_METRICS,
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

export function usageCsv(rows: UsageRow[]): string {
  // UTC days, fixed keys and integers only, safe to open directly in spreadsheets.
  return 'day,metric,count\r\n' + rows.map(r => `${r.day},${r.metric},${r.count}\r\n`).join('')
}
