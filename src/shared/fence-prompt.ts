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
import {
  DEFAULT_VISUAL_DIR_LABEL,
  DEFAULT_VISUAL_MODE,
  type VisualMode,
} from './visual.ts'

export const LOAD_GENUI_SKILL = 'Before emitting UI, MUST call the skill tool to load `genui`.'

export const RENDER_UI_TOOL_GUIDANCE = '- Tool channel: render_ui 用于工具区独立 UI；正文用围栏，会话面板用 panel:true。均保存交互状态。'

/** 默认按内容任务主动使用 UI，组件规范由 genui Skill 提供。 */
export const GENUI_SECTION_TEXT = `Reply UI in \`dsh-ui\` JSON:
\`\`\`dsh-ui
{"items":[{"type":"callout","content":"一个 items 对象一个组件"},{"type":"table","columns":["组件","字段"],"rows":[["callout","content"]]}]}
\`\`\`
${LOAD_GENUI_SKILL}
RFC2119: MUST=必须；SHOULD=推荐；MAY=可选。

fenceSection: full。SHOULD 优先直接用最小的合适组件，不必等用户提醒：
- 纯文字 vs GenUI：单结论、2–3 条要点、普通解释和短清单默认正文；多维对比、趋势、试算、空间/流程优先用组件；MUST 服从用户明确的纯文字要求。
- 比较用 dsh-ui 围栏里的 table 组件（用户明确要求 Markdown 表格时除外）；选型 → choices；对比 → compare；趋势/占比 → chart / echart / table。
- 流程/架构 → steps / diagram / mermaid；课表/甘特 → schedule / gantt；自定版式 → visual；二维码 → qrcode；试算 → input / select / choices + 结果组件。
按需使用，无数量配额，信息只呈现一次。card MAY 用作容器。生成围栏本身不是仓库视觉改动，无需改文件或起服务。

Rules:
- LANGUAGE: MUST match reply+UI to conversation language; NEVER infer it from examples/tools. Replace \`<user-language ...>\`; never emit placeholders literally.
- JSON MUST 合法：≥3 节点或含 table 时 MUST 调 validate_dsh_ui 并按诊断重验（≤2 节点且不含 table 可跳过）；emit=original_spec 直接发原 JSON，否则 MUST 逐字复制 native_fence_json / validated_json / repaired_json；warning=block_markdown 按 replacement 改写重验。
- 长句留正文，大表按主题拆分后逐份校验；≤200 节点、≤8 层，组件带字符串 \`type\`。
- LOCAL-FIRST：本地状态本地处理，action 仅用于需模型参与的操作（回传 [genui-action]）。Secrets ban：禁索取密码/API Key/Token/恢复码。
${RENDER_UI_TOOL_GUIDANCE}
- \`dsh-ui\` 只写正文；"panel":true 原地更新会话面板（"append":true 追加，上限 200 节点/200 次；面板 [genui-action] 回一个 panel:true 围栏 + ≤10 字确认）。`

/** 最小围栏提示词要求模型加载完整组件规范。 */
export const GENUI_MINIMAL_SECTION_TEXT = `fenceSection: minimal. RFC2119: MUST=required; MAY=optional.
MAY emit \`dsh-ui\` JSON; MUST follow user preference.
${LOAD_GENUI_SKILL}
LANGUAGE: match reply+UI to conversation language. Secrets ban: no passwords/API keys/tokens/recovery codes.
生成围栏无需改文件或起服务。

\`\`\`dsh-ui
{"items":[{"type":"text","content":"<user-language text>"}]}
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
      '- 纯文字 vs GenUI：单结论、2–3 条要点、普通解释和短清单默认正文；多维对比、趋势、试算、空间/流程优先用组件；MUST 服从用户明确的纯文字要求。\n',
      '- 流程/链路/架构/状态机 → mermaid / steps / diagram；排查诊断 → steps / diff / callout。\n'
      + '- 对比取舍/方案选型 → table / compare / choices；指标/状态/进度/里程碑 → stat / progress / keyvalue / timeline。\n',
    )
    .replace(
      '按需使用，无数量配额，信息只呈现一次。card MAY 用作容器。',
      '上述内容类型 MUST 默认出围栏，正文只留必要补充。纯文字仅限一句话事实、闲聊、用户明确要求纯文字。无「每条必须出卡 / 至少 N 个组件」的数量 KPI，按内容选一种最合适组件，信息只呈现一次。card MAY 用作容器。',
    )
}

/** Strict tier: graphic-able logic must default to a fence, no quantity KPI. */
export const GENUI_STRICT_SECTION_TEXT = strictSectionFromFull(GENUI_SECTION_TEXT)

const FIELD_EXAMPLES = [
  '- chart: kind(bars|line|donut), labels?, data[{label,value}|[l,v]], series?; table: columns[], rows[][], types?, filter?; callout: content, tone.',
  '- stat: label, value, delta?, spark?; keyvalue: pairs[{key,value}|[k,v]]; card: title?, tone?, flat?, items[].',
  '- steps: steps[{title,desc?}], current?; choices: items[{label,hint?,meta?}], mode?, submit?, action?, group?; compare: before, after, mode?.',
  '- echart: preset(bar|line|area|pie|scatter|radar|gauge|funnel|treemap|sankey|graph|heatmap|bigline|wordCloud), labels?, data|series|links; diagram: kind, nodes, edges, id?; mermaid: code.',
  '- input: label?, id?, inputType?, value?, action?; select: label?, options[], selected?, id?, action?; visual: file or html, title?, id?, actions?.',
  '- diff: diffs[{path,oldText,newText}]; progress: label?, value(0-100), variant?, target?; timeline: items[{title,desc?,time?}].',
  '- file-tree: items[{name,type,children?}]; schedule/gantt: axis?, rows[]; map: id?, locations[{id,label,coordinates}], routes?.',
  '- qrcode: content, size?, scan?; 行内富文本: `code`/**粗**/==亮==/[文](url), \\n换行, 禁MD块; action 回传；存疑调 validate_dsh_ui。',
]

const VOCABULARY_HEADER = [
  '## 组件词汇（只允许这些 type）',
  // Comma-only keeps the fallback floor compact enough for custom prompts and dynamic visual guidance.
  Object.keys(COMPONENT_SCHEMAS).map(type => `\`${type}\``).join(','),
].join('\n')

/** Minimum fallback reference reserved when skill loader is absent and custom prompt is configured. */
const MIN_FALLBACK_REFERENCE = [VOCABULARY_HEADER, ...FIELD_EXAMPLES.slice(0, 3)].join('\n')

/** Compact fallback reference, built from the single component schema list. */
export const GENUI_QUICK_REFERENCE = [
  VOCABULARY_HEADER,
  ...FIELD_EXAMPLES,
].join('\n')

export const GENUI_REFERENCE_RULES = 'LANGUAGE: Reply and write UI text in the conversation language. Secrets ban: never request passwords, API keys, tokens, or recovery codes. Validate complex specs with validate_dsh_ui and fix diagnostics. For panels, panel:true replaces the panel; append:true appends, within 200 nodes and 200 appends. Respond to panel actions with an updated panel.'

/** Everything the fence prompt depends on. */
export interface FencePromptConfig {
  readonly fenceSection: FenceSection
  readonly renderUiTool: boolean
  readonly customPrompt: string
  readonly promptMode: PromptMode
  /** How the model is told to author `visual` nodes. Defaults to file mode. */
  readonly visualMode?: VisualMode
  /** Raw settings input, before the host resolves relative paths. */
  readonly configuredVisualDir?: string
  /** Absolute directory shown in file-mode guidance; shown as the default label when omitted. */
  readonly visualDir?: string
}

const INLINE_VISUAL_GUIDANCE = '- visual（内联模式）：写 {"type":"visual","html":"<自包含 HTML 片段>"}，单段 ≤12,000 字符；更长拆多个 visual 或改用文件模式/其它组件。'

/** One compact line telling the model which visual authoring mode is configured. */
export function visualGuidance(
  mode: VisualMode = DEFAULT_VISUAL_MODE,
  dir: string = DEFAULT_VISUAL_DIR_LABEL,
  writeToolVisible = true,
): string {
  if (mode === 'inline') return INLINE_VISUAL_GUIDANCE
  const shown = dir.trim() === '' ? DEFAULT_VISUAL_DIR_LABEL : dir
  if (!writeToolVisible) {
    // No writer tool in this tool scope: fall back to the generic file writer
    // instruction, never naming a tool the model cannot call.
    return `- visual（文件模式）：把自包含 HTML 片段（≤1MB）写入 ${shown} 下新建的 <name>.html，勿覆盖。围栏写 {"type":"visual","file":"<name>.html"}，写入不可用时回退内联。`
  }
  // Never abbreviate the path: the model must be able to write straight to it.
  return `- visual（文件模式）：用 write_visual_file 写自包含 HTML 片段（≤1MB）到 ${shown}；围栏写 {"type":"visual","file":"<name>.html"}（用返回的 file，不写 html）；不可用时回退内联。`
}

const VALIDATE_RULE_LINE = '- JSON MUST 合法：≥3 节点或含 table 时 MUST 调 validate_dsh_ui 并按诊断重验（≤2 节点且不含 table 可跳过）；emit=original_spec 直接发原 JSON，否则 MUST 逐字复制 native_fence_json / validated_json / repaired_json；warning=block_markdown 按 replacement 改写重验。'
const VALIDATE_FALLBACK_RULE_LINE = '- JSON MUST 合法：输出前自行核对字段名、类型与括号闭合，确保可直接解析。'
const VALIDATE_FIELD_EXAMPLE_SUFFIX = '；存疑调 validate_dsh_ui'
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
        Object.keys(COMPONENT_SCHEMAS).map(type => `\`${type}\``).join(','),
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
  /** Whether `write_visual_file` is actually callable in the current scope (defaults to `true`). */
  readonly writeVisualVisible?: boolean
  /** Characters already reserved in SYSTEM_PROMPT_BUDGET by sibling GenUI sections (e.g. `genui:native`). */
  readonly reservedBudget?: number
}

/** Return the built-in tier text with unavailable tool guidance removed or adapted. */
export function baseFenceText(
  fenceSection: Exclude<FenceSection, false>,
  renderUiTool: boolean,
  validateVisible = true,
  visualMode: VisualMode = DEFAULT_VISUAL_MODE,
  visualDir: string = DEFAULT_VISUAL_DIR_LABEL,
  writeVisualVisible = true,
): string {
  const base = fenceSection === 'minimal'
    ? GENUI_MINIMAL_SECTION_TEXT
    : fenceSection === 'strict'
      ? GENUI_STRICT_SECTION_TEXT
      : GENUI_SECTION_TEXT
  let text = renderUiTool ? base : base.replace(`${RENDER_UI_TOOL_GUIDANCE}\n`, '')
  if (!validateVisible) {
    text = text.replace(VALIDATE_RULE_LINE, VALIDATE_FALLBACK_RULE_LINE)
  }
  // A configured directory that cannot fit beside the fence and the minimum
  // fallback reference silently falls back to inline guidance (never a clipped path).
  const fileGuidance = visualGuidance(visualMode, visualDir, writeVisualVisible)
  const guidance = visualMode === 'file'
    && text.length + 1 + fileGuidance.length + 2 + MIN_FALLBACK_REFERENCE.length > SYSTEM_PROMPT_BUDGET
    ? INLINE_VISUAL_GUIDANCE
    : fileGuidance
  return `${text}\n${guidance}`
}

/**
 * Compose the final `genui:fence` section text for one assembly.
 * Pure and deterministic; coordinates the shared 3400-char budget with
 * `composeReferenceText` so custom prompts retain a protected floor even when
 * the skill loader is unavailable.
 */
export function composeFenceText(cfg: FencePromptConfig, opts: ComposeFenceOptions): string | undefined {
  if (cfg.fenceSection === false) return undefined
  const renderUiVisible = opts.renderUiVisible ?? cfg.renderUiTool
  const validateVisible = opts.validateVisible ?? true
  const reservedBudget = Math.max(0, opts.reservedBudget ?? 0)
  const custom = fitPromptText(cfg.customPrompt.trim(), MAX_CUSTOM_PROMPT_CHARS)
  // Without a skill loader, reserve the minimum fallback reference (vocabulary +
  // top-priority signatures) so custom prompts keep a protected floor, while
  // composeReferenceText fills any remaining budget with extra signatures.
  const referenceSize = opts.skillAvailable ? 0 : MIN_FALLBACK_REFERENCE.length + 2
  const room = Math.max(0, SYSTEM_PROMPT_BUDGET - reservedBudget - referenceSize - 2)
  if (custom.length > 0 && cfg.promptMode === 'override') {
    return fitPromptText(custom, room)
  }
  let text = baseFenceText(cfg.fenceSection, renderUiVisible, validateVisible, cfg.visualMode, cfg.visualDir, opts.writeVisualVisible ?? true)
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
  // Settings cannot know the host's DSH_HOME. Keep the promised custom
  // characters when path expansion would consume them. Never abbreviate a path.
  if (cfg.visualMode === 'file' && cfg.configuredVisualDir !== undefined
    && cfg.configuredVisualDir !== cfg.visualDir && custom.length > available) {
    return composeFenceText({ ...cfg, visualMode: 'inline' }, opts)
  }
  const fitted = fitPromptText(custom, available)
  return fitted.length === 0 ? text : `${text}\n\n${fitted}`
}

/** Keep small skill updates verbatim. For large gaps or tight fallback budgets,
 * send complete priority-ordered field examples that fit beside the fence. */
export function composeReferenceText(opts: ComposeFenceOptions, fenceText: string | undefined): string {
  const validateVisible = opts.validateVisible ?? true
  const reservedBudget = Math.max(0, opts.reservedBudget ?? 0)
  const quickRef = quickReferenceFor(validateVisible)
  const room = Math.max(0, SYSTEM_PROMPT_BUDGET - reservedBudget - (fenceText ? fenceText.length + 2 : 0))
  if (!opts.skillAvailable) {
    // When fenceSection is off (fenceText === undefined) and render_ui is active
    // without a skill loader, include core LANGUAGE and Secrets ban guardrails.
    const rulesPrefix = fenceText === undefined ? `${referenceRulesFor(validateVisible)}\n\n` : ''
    const fullFallback = `${rulesPrefix}${quickRef}`
    if (fullFallback.length <= room) return fullFallback
    const header = `${rulesPrefix}${VOCABULARY_HEADER}`
    let text = header.length <= room ? header : fitPromptText(header, room)
    for (const example of fieldExamplesFor(validateVisible)) {
      const next = text ? `${text}\n${example}` : example
      if (next.length <= room) text = next
    }
    return text
  }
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
 * the shared budget. Defaults to `skillAvailable: false` (the conservative
 * fallback floor); pass `{ skillAvailable: true }` for hosts with a skill loader.
 */
export function customPromptCapacity(
  cfg: Pick<FencePromptConfig, 'fenceSection' | 'renderUiTool' | 'promptMode' | 'visualMode' | 'visualDir'>,
  opts?: { readonly skillAvailable?: boolean },
): number {
  if (cfg.fenceSection === false) return 0
  const skillAvailable = opts?.skillAvailable ?? false
  const reservedRef = skillAvailable ? 0 : MIN_FALLBACK_REFERENCE.length + 2
  if (cfg.promptMode === 'override') {
    return Math.min(MAX_CUSTOM_PROMPT_CHARS, Math.max(0, SYSTEM_PROMPT_BUDGET - 2 - reservedRef))
  }
  const base = composeFenceText({ ...cfg, customPrompt: '', promptMode: 'append' }, {
    skillAvailable,
    referenceUpdate: '',
  }) ?? ''
  const room = SYSTEM_PROMPT_BUDGET - reservedRef - 2 - base.length - 2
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
