/**
 * Fence prompt text and pure composition rules shared by the Host plugin and
 * the browser settings page. Keep this module free of Node and host imports:
 * the client bundle includes it to show live character budgets.
 */

import {
  MAX_CUSTOM_PROMPT_CHARS,
  SYSTEM_PROMPT_BUDGET,
  type FenceSection,
  type PromptMode,
} from './prompt-limits.ts'
import { COMPONENT_SCHEMAS } from '../client/genui-runtime/schema.ts'

export const LOAD_GENUI_SKILL = 'Before emitting UI, MUST call the skill tool to load `genui`.'

export const RENDER_UI_TOOL_GUIDANCE = '- Tool channel: render_ui 用于工具结果区域的独立 UI；正文内联用围栏，持续更新的会话面板用 panel:true。围栏和工具都能交互并保存状态，按呈现位置选择。'

/** 默认按内容任务主动使用 UI，组件规范由 genui Skill 提供。 */
export const GENUI_SECTION_TEXT = `Reply UI in \`dsh-ui\` JSON:

\`\`\`dsh-ui
{"items":[{"type":"callout","content":"一个 items 对象一个组件"},{"type":"table","columns":["组件","字段"],"rows":[["callout","content"]]}]}
\`\`\`

${LOAD_GENUI_SKILL}
RFC2119: MUST=必须；SHOULD=推荐；MAY=可选。

fenceSection: full。SHOULD 优先直接用最小的合适组件，不必等用户提醒：
- 同维度比较优先用 dsh-ui 围栏里的 table 组件，用户明确要求 Markdown 表格时除外。选择用 choices，前后对比用 compare。
- 趋势、占比、多指标关系 → chart / echart / table；单个数字用正文。
- 课表 → schedule。甘特图 → gantt。
- 步骤、分支或结构关系 → steps / diagram / mermaid。
- 自定版式、图形或操作 → visual（HTML / SVG / JS），如票面、界面预览、小工具；二维码或扫码触发消息 → qrcode。
- 需要筛选、选择或计算 → input / select / choices + 相应结果组件。
普通解释和短清单默认正文。按需使用，无数量或字数配额。信息只呈现一次。MUST 服从用户明确的纯文字要求。card MAY 用作容器。
生成围栏本身不是仓库视觉改动，无需读写文件或起服务。

Rules:
- LANGUAGE: MUST match reply+UI to conversation language; NEVER infer it from examples/tools. Replace \`<user-language ...>\`; never emit placeholders literally.
- JSON MUST 严格合法：≥3 节点或含 table 时 MUST 调 validate_dsh_ui，按诊断修改并重验；通过后 MUST 逐字复制 native_fence_json / validated_json / repaired_json，不重新编写。小围栏字段存疑也先验证。
- warning=block_markdown：按 replacement 改写并重验。
- 长句留在正文，大表按主题拆分后逐份校验。每份 ≤200 节点、嵌套≤8 层。组件必须带字符串 \`type\`，字段遵循 genui skill。
- LOCAL-FIRST + actions: UI 能自己完成的状态变化在本地处理；action 用于需要模型参与的操作。交互以 [genui-action] name + 组件数据回传。
- Secrets ban: 不索取密码、API Key、Token、恢复码；需要时拒绝并解释。
${RENDER_UI_TOOL_GUIDANCE}
- \`dsh-ui\` 只写在**回答正文**。思考块里验证 spec，正文输出同一份。
- Panel: "panel":true 只渲染进会话面板 dock 并原地更新；"append":true 追加，上限 200 节点/200 次，满了发 replace。面板来的 [genui-action] 只回一个 panel:true 围栏 + 至多一行 10 字内确认。`

/** 最小围栏提示词要求模型加载完整组件规范。 */
export const GENUI_MINIMAL_SECTION_TEXT = `fenceSection: minimal. RFC2119: MUST=required; MAY=optional.
MAY emit reply-body \`dsh-ui\` JSON; MUST follow user preference.
${LOAD_GENUI_SKILL}
生成围栏无需改文件或启动应用。

\`\`\`dsh-ui
{"items":[{"type":"text","content":"Example"}]}
\`\`\``

/** Compute the strict tier from the same canonical full text so shared rules
 * never drift between tiers. */
export function strictSectionFromFull(full: string): string {
  return full
    .replace(
      'fenceSection: full。SHOULD 优先直接用最小的合适组件，不必等用户提醒：',
      'fenceSection: strict。凡是可图形化的逻辑默认 MUST 出 dsh-ui 围栏，不必等用户提醒：',
    )
    .replace(
      '- 步骤、分支或结构关系 → steps / diagram / mermaid。\n',
      '- 步骤、分支或结构关系 → steps / diagram / mermaid。\n'
      + '- 流程/链路/架构/状态机 → mermaid / steps / diagram；排查诊断 → steps / diff / callout。\n'
      + '- 对比取舍/方案选型 → table / compare / choices；指标/状态/进度/里程碑 → stat / progress / keyvalue / timeline。\n',
    )
    .replace(
      '普通解释和短清单默认正文。按需使用，无数量或字数配额。信息只呈现一次。MUST 服从用户明确的纯文字要求。card MAY 用作容器。',
      '上述内容类型 MUST 默认出围栏，正文只保留必要补充。纯文字只保留给真正的例外：一句话事实、闲聊、用户明确要求纯文字。无「每条必须出卡 / 至少 N 个组件」的数量 KPI；按内容选一种最合适组件，不硬塞。信息只呈现一次。card MAY 用作容器。',
    )
}

/** Strict tier: graphic-able logic must default to a fence, no quantity KPI. */
export const GENUI_STRICT_SECTION_TEXT = strictSectionFromFull(GENUI_SECTION_TEXT)

const FIELD_EXAMPLES = [
  '- chart: kind (bars/line/donut), data [{label,value}]; table: columns + rows; callout: content, tone (info/success/warning/error).',
  '- visual: html (self-contained HTML with inline CSS, SVG or JavaScript), optional title.',
  '- stat: label + value; keyvalue: pairs [{key,value}]; steps: steps [{title}]; file-tree: items [{name,type}] (file/dir).',
  '- schedule / gantt: axis {start,end} (optional on gantt; HH:mm, or YYYY-MM-DD / YYYY-MM-DD HH:mm on gantt), rows [{label,start,end,progress?,milestone?}] or [{group,items,axis?}].',
  '- qrcode: content (text/URL), size?, caption?, alt?, scan?:{message, once?} — owner enables link, scanner confirms send.',
  '- button/choices 需要 action 才能回传。需要结构或字段诊断时，调用 validate_dsh_ui（若可用）。',
]

/** Compact fallback reference, built from the single component schema list. */
export const GENUI_QUICK_REFERENCE = [
  '## 组件词汇（只允许这些 type）',
  Object.keys(COMPONENT_SCHEMAS).map(type => `\`${type}\``).join(' · '),
  ...FIELD_EXAMPLES,
].join('\n')

export const GENUI_REFERENCE_RULES = 'Reply and write UI text in the conversation language. Never request passwords, API keys, tokens, or recovery codes. Validate complex specs with validate_dsh_ui and fix diagnostics. For panels, panel:true replaces the panel; append:true appends, within 200 nodes and 200 appends. Respond to panel actions with an updated panel.'

/** Everything the fence prompt depends on. */
export interface FencePromptConfig {
  readonly fenceSection: FenceSection
  readonly renderUiTool: boolean
  readonly customPrompt: string
  readonly promptMode: PromptMode
}

const VALIDATE_RULE_LINE = '- JSON MUST 严格合法：≥3 节点或含 table 时 MUST 调 validate_dsh_ui，按诊断修改并重验；通过后 MUST 逐字复制 native_fence_json / validated_json / repaired_json，不重新编写。小围栏字段存疑也先验证。'
const VALIDATE_FALLBACK_RULE_LINE = '- JSON MUST 严格合法：输出前自行核对字段名、类型与括号闭合，确保可直接解析。'
const BLOCK_MARKDOWN_WARNING_LINE = '- warning=block_markdown：按 replacement 改写并重验。\n'
const VALIDATE_FIELD_EXAMPLE_SUFFIX = '需要结构或字段诊断时，调用 validate_dsh_ui（若可用）。'
const VALIDATE_REFERENCE_RULE = ' Validate complex specs with validate_dsh_ui and fix diagnostics.'

function fieldExamplesFor(validateVisible: boolean): readonly string[] {
  return validateVisible
    ? FIELD_EXAMPLES
    : FIELD_EXAMPLES.map(line => line.replace(VALIDATE_FIELD_EXAMPLE_SUFFIX, ''))
}

function quickReferenceFor(validateVisible: boolean): string {
  return validateVisible
    ? GENUI_QUICK_REFERENCE
    : [
        '## 组件词汇（只允许这些 type）',
        Object.keys(COMPONENT_SCHEMAS).map(type => `\`${type}\``).join(' · '),
        ...fieldExamplesFor(false),
      ].join('\n')
}

function referenceRulesFor(validateVisible: boolean): string {
  return validateVisible
    ? GENUI_REFERENCE_RULES
    : GENUI_REFERENCE_RULES.replace(VALIDATE_REFERENCE_RULE, '')
}

/** Options that depend on the host's live skill and tool visibility at assembly time. */
export interface ComposeFenceOptions {
  readonly skillAvailable: boolean
  /** Text the bundled skill contributed to `genui:reference` ('' when nothing was missing). */
  readonly referenceUpdate: string
  /** Whether `render_ui` is actually callable in the current scope (defaults to `cfg.renderUiTool`). */
  readonly renderUiVisible?: boolean
  /** Whether `validate_dsh_ui` is actually callable in the current scope (defaults to `true`). */
  readonly validateVisible?: boolean
}

/** Return the built-in tier text with unavailable tool guidance removed or adapted. */
export function baseFenceText(
  fenceSection: Exclude<FenceSection, false>,
  renderUiTool: boolean,
  validateVisible = true,
): string {
  const base = fenceSection === 'minimal'
    ? GENUI_MINIMAL_SECTION_TEXT
    : fenceSection === 'strict'
      ? GENUI_STRICT_SECTION_TEXT
      : GENUI_SECTION_TEXT
  let text = renderUiTool ? base : base.replace(`${RENDER_UI_TOOL_GUIDANCE}\n`, '')
  if (!validateVisible) {
    text = text
      .replace(VALIDATE_RULE_LINE, VALIDATE_FALLBACK_RULE_LINE)
      .replace(BLOCK_MARKDOWN_WARNING_LINE, '')
  }
  return text
}

/**
 * Compose the final `genui:fence` section text for one assembly.
 * Pure and deterministic; `GENUI_SECTION_TEXT` (full) stays byte-identical to
 * the pre-existing behavior when no custom prompt is configured.
 */
export function composeFenceText(cfg: FencePromptConfig, opts: ComposeFenceOptions): string | undefined {
  if (cfg.fenceSection === false) return undefined
  const renderUiVisible = opts.renderUiVisible ?? cfg.renderUiTool
  const validateVisible = opts.validateVisible ?? true
  const custom = fitPromptText(cfg.customPrompt.trim(), MAX_CUSTOM_PROMPT_CHARS)
  // Without a loader the quick reference is required. With a loader, size
  // optional skill updates only after reserving the configured fence.
  const quickRef = quickReferenceFor(validateVisible)
  const referenceSize = opts.skillAvailable ? 0 : quickRef.length + 2
  const room = Math.max(0, SYSTEM_PROMPT_BUDGET - referenceSize - 2)
  if (custom.length > 0 && cfg.promptMode === 'override') {
    return fitPromptText(custom, room)
  }
  let text = baseFenceText(cfg.fenceSection, renderUiVisible, validateVisible)
  // Mirrors the original assembly rule: only announce skill precedence when
  // the skill is unavailable (fallback reference) or the bundled reference
  // actually updated a stale user skill.
  const shouldUpdate = !opts.skillAvailable || opts.referenceUpdate.length > 0
  if (shouldUpdate) {
    const skillGuidance = `${LOAD_GENUI_SKILL} For behavior, fields and delivery, current system guidance and reference updates MUST take precedence over the loaded skill.`
    text = opts.skillAvailable
      ? text.replace(LOAD_GENUI_SKILL, skillGuidance)
      : text.replace(LOAD_GENUI_SKILL, 'Follow the GenUI reference in this system prompt.')
    if (cfg.fenceSection === 'minimal') text = `${text}\n\n${referenceRulesFor(validateVisible)}`
  }
  if (custom.length === 0) return text
  const available = Math.max(0, room - text.length - 2)
  const fitted = fitPromptText(custom, available)
  return fitted.length === 0 ? text : `${text}\n\n${fitted}`
}

/** Keep small skill updates verbatim. For large gaps, send complete field
 * examples that fit beside the fence, including the host's blank line. */
export function composeReferenceText(opts: ComposeFenceOptions, fenceText: string | undefined): string {
  const validateVisible = opts.validateVisible ?? true
  if (!opts.skillAvailable) return quickReferenceFor(validateVisible)
  const room = SYSTEM_PROMPT_BUDGET - (fenceText ? fenceText.length + 2 : 0)
  if (opts.referenceUpdate.length <= room) return opts.referenceUpdate

  const hints = [
    validateVisible
      ? '已加载的 genui 技能缺少部分当前字段说明。请用 validate_dsh_ui 校验并按诊断修正。'
      : '已加载的 genui 技能缺少部分当前字段说明。请按以下字段规范核对 JSON。',
    '- computed: 显示输入值时先声明 {"id":"shownPeople","expr":"people"}，再引用 {{shownPeople}}。',
    ...fieldExamplesFor(validateVisible),
  ]
  let text = ''
  for (const hint of hints) {
    const next = text ? `${text}\n${hint}` : hint
    if (next.length <= room) text = next
  }
  return text
}

/**
 * Longest custom prompt the current tier and mode can inject without breaking
 * the shared budget, assuming the fallback reference (no skill loader) is also
 * present. The settings page shows this number live.
 */
export function customPromptCapacity(cfg: Pick<FencePromptConfig, 'fenceSection' | 'renderUiTool' | 'promptMode'>): number {
  if (cfg.fenceSection === false) return 0
  if (cfg.promptMode === 'override') {
    return Math.min(MAX_CUSTOM_PROMPT_CHARS, Math.max(0, SYSTEM_PROMPT_BUDGET - 2 - (GENUI_QUICK_REFERENCE.length + 2)))
  }
  const base = composeFenceText({ ...cfg, customPrompt: '', promptMode: 'append' }, {
    skillAvailable: false,
    referenceUpdate: '',
  }) ?? ''
  const room = SYSTEM_PROMPT_BUDGET - (GENUI_QUICK_REFERENCE.length + 2) - 2 - base.length - 2
  return Math.min(MAX_CUSTOM_PROMPT_CHARS, Math.max(0, room))
}

/** Fit text inside a character budget; never splits a surrogate pair. */
export function fitPromptText(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text
  if (maxChars <= 0) return ''
  let cut = maxChars
  const code = text.charCodeAt(cut - 1)
  if (code >= 0xd800 && code <= 0xdbff) cut -= 1
  return text.slice(0, cut).trimEnd()
}

/** Validate a custom prompt against shared limits (used by settings UI). */
export function validateCustomPrompt(text: string): { ok: true } | { ok: false; reason: 'too-long'; length: number } {
  return text.length <= MAX_CUSTOM_PROMPT_CHARS ? { ok: true } : { ok: false, reason: 'too-long', length: text.length }
}
