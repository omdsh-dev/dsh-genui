import { currentLocale } from '../i18n/index.ts'
import { processGenuiSpec } from '../guard.ts'
import type { BlockInteractionState } from '../interaction-store.ts'
import { restoreVisualStates } from '../blocks/visual-state.ts'
import type { GenuiNode, GenuiSpec } from '../spec.ts'
import { GenuiExportError, GENUI_ARTIFACT_FORMAT, GENUI_ARTIFACT_VERSION, type CreateGenuiArtifactOptions, type GenuiArtifactTheme, type GenuiArtifactV1 } from './types.ts'

/** 复制 durable 状态并移除密码字段，同时过滤超限或畸形的 visualStates 与 quizAnswers。 */
function safeState(state: BlockInteractionState | undefined, secretIds: Set<string>): BlockInteractionState | undefined {
  if (state === undefined) return undefined
  const fields = Object.fromEntries(Object.entries(state.fields ?? {}).filter(([id]) => !secretIds.has(id)))
  const visualStates = restoreVisualStates(state.visualStates)
  const quizAnswers = state.quizAnswers === undefined
    ? {}
    : Object.fromEntries(
      Object.entries(state.quizAnswers).filter(([, idx]) => typeof idx === 'number' && Number.isSafeInteger(idx) && idx >= 0),
    )
  return {
    ...(state.answers === undefined ? {} : { answers: { ...state.answers } }),
    ...(state.multiAnswers === undefined ? {} : { multiAnswers: Object.fromEntries(Object.entries(state.multiAnswers).map(([id, values]) => [id, [...values]])) }),
    ...(state.locked === undefined ? {} : { locked: state.locked }),
    ...(Object.keys(fields).length === 0 ? {} : { fields }),
    ...(Object.keys(visualStates).length === 0 ? {} : { visualStates }),
    ...(Object.keys(quizAnswers).length === 0 ? {} : { quizAnswers }),
  }
}

/** 在已克隆的节点树上原地递归移除密码默认值。 */
function sanitizeNode(item: unknown, secretIds: Set<string>): void {
  if (typeof item !== 'object' || item === null) return
  const node = item as GenuiNode & Record<string, unknown>
  if (node.type === 'input' && node.inputType === 'password') {
    if (typeof node.id === 'string') secretIds.add(node.id)
    delete node.value
  }
  if (Array.isArray(node.items)) {
    if (node.type === 'list') {
      for (const child of node.items) {
        if (typeof child === 'object' && child !== null && 'type' in child) {
          sanitizeNode(child, secretIds)
        }
      }
    } else {
      for (const child of node.items) sanitizeNode(child, secretIds)
    }
  }
  if (Array.isArray(node.tabs)) {
    for (const tab of node.tabs) {
      if (typeof tab === 'object' && tab !== null && Array.isArray((tab as Record<string, unknown>).items)) {
        sanitizeNodes((tab as { items: GenuiNode[] }).items, secretIds)
      }
    }
  }
  if (node.type === 'table' && Array.isArray(node.details)) {
    for (const row of node.details) {
      if (Array.isArray(row)) sanitizeNodes(row, secretIds)
    }
  }
}

/** 在已克隆的节点数组上原地递归移除密码默认值。 */
function sanitizeNodes(items: GenuiNode[], secretIds: Set<string>): GenuiNode[] {
  for (const item of items) sanitizeNode(item, secretIds)
  return items
}

/** 创建规范化 artifact，并清除密码默认值及对应的持久化字段。 */
export function createGenuiArtifact(
  spec: GenuiSpec,
  state?: BlockInteractionState,
  options: CreateGenuiArtifactOptions = {},
): GenuiArtifactV1 {
  // 导出内容必须是完整文档，不能包含尚未合并的面板追加项。
  const processed = processGenuiSpec(spec)
  if (processed.spec === null || processed.errors.length > 0) throw new GenuiExportError('artifact-invalid', 'invalid GenUI spec')
  const { panel: _panel, append: _append, ...portableSpec } = processed.spec
  const secretIds = new Set<string>()
  const clonedItems = JSON.parse(JSON.stringify(portableSpec.items)) as GenuiNode[]
  const sanitizedSpec = { ...portableSpec, items: sanitizeNodes(clonedItems, secretIds) }
  const theme: GenuiArtifactTheme = options.theme ?? (typeof document !== 'undefined' && document.body.hasAttribute('data-ds-dark-theme') ? 'dark' : 'light')
  const sanitizedState = safeState(state, secretIds)
  return {
    format: GENUI_ARTIFACT_FORMAT,
    version: GENUI_ARTIFACT_VERSION,
    spec: sanitizedSpec,
    ...(sanitizedState === undefined ? {} : { state: sanitizedState }),
    presentation: { locale: options.locale ?? currentLocale(), theme },
  }
}
