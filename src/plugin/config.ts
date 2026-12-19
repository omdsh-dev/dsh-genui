/**
 * Plugin configuration schema and normalization.
 *
 * Every field is declared `.volatile()` so the host's `settings` service can
 * expose it to a graphical settings page and edits apply without remounting the
 * plugin. Values are read through {@link resolveConfig}, which accepts both a
 * plain object (older hosts and direct `apply()` calls) and the volatile
 * references newer Cordis Loaders hand to `apply()`.
 */

import z from '@deepseek-ai/schemastery'

// Type-only declaration so `ctx.on('loader/volatile-update', ...)` type-checks
// against Cordis 4.0 without depending on the Loader's runtime package.
declare module '@deepseek-ai/cordis' {
  interface Events {
    'loader/volatile-update'(paths: readonly (readonly string[])[]): void
  }
}
import {
  DEFAULT_FENCE_SECTION,
  DEFAULT_PROMPT_MODE,
  FENCE_SECTIONS,
  MAX_CUSTOM_PROMPT_CHARS,
  PROMPT_MODES,
  type FenceSection,
  type PromptMode,
} from '../shared/prompt-limits.ts'
import { fitPromptText } from '../shared/fence-prompt.ts'
import {
  DEFAULT_MERMAID_HEIGHT,
  DEFAULT_MERMAID_HEIGHT_MODE,
  DEFAULT_MERMAID_MAX_WIDTH,
  DEFAULT_MERMAID_OVERFLOW,
  MAX_MERMAID_HEIGHT,
  MAX_MERMAID_MAX_WIDTH,
  MIN_MERMAID_HEIGHT,
  MIN_MERMAID_MAX_WIDTH,
  normalizeMermaidSize,
  type MermaidHeightMode,
  type MermaidOverflowMode,
} from '../shared/mermaid-size.ts'

/**
 * Plugin config as passed by the host or written in `cordis.patch.yml`.
 * Unknown values are tolerated at runtime and fall back to safe defaults.
 */
export interface GenuiPluginConfig {
  /**
   * 在最终 dsh-ui 围栏无法渲染的回合中请求模型发送一次修正版（issue #160）。
   * 默认开启，设置为 false 可以关闭同回合围栏修正。
   */
  fenceFeedback?: boolean

  /**
   * 是否注册 render_ui 模型工具。默认开启，设置为 false 时关闭；不影响 validate_dsh_ui 和 dsh-ui 围栏渲染。
   */
  renderUiTool?: boolean

  /**
   * 围栏提示档位：full（默认）主动用于适合的任务，minimal 只教语法，strict
   * 要求可图形化的逻辑默认出围栏，false 关闭该提示段。
   */
  fenceSection?: FenceSection

  /** 追加/覆盖 genui:fence 提示段的自定义提示词文本（上限 1200 字符）。 */
  customPrompt?: string

  /** 自定义提示词的注入方式：append（默认，追加在基础段后）或 override（整段替换）。 */
  promptMode?: PromptMode

  /** Mermaid 卡片高度模式：auto（默认，不限制高度，完整展示整图）或 fixed（固定高度视口）。 */
  mermaidHeightMode?: MermaidHeightMode
  /** auto 时为显示高度上限（超出等比缩小），fixed 时为固定视口高度；范围 200–2000，默认 520。 */
  mermaidHeight?: number
  /** 仅 fixed 模式生效：scroll（卡片内滚动条，默认）或 scale（整图缩小塞进视口）。 */
  mermaidOverflow?: MermaidOverflowMode
  /** Mermaid 卡片最大显示宽度；窄图保持自然尺寸，不放大。范围 240–1600，默认 720。 */
  mermaidMaxWidth?: number
}

/** Fully resolved configuration in effect for one read. */
export interface ResolvedGenuiConfig {
  readonly fenceSection: FenceSection
  readonly renderUiTool: boolean
  readonly fenceFeedback: boolean
  readonly customPrompt: string
  readonly promptMode: PromptMode
  readonly mermaidHeightMode: MermaidHeightMode
  readonly mermaidHeight: number
  readonly mermaidOverflow: MermaidOverflowMode
  readonly mermaidMaxWidth: number
}

/** Schemastery schema for the plugin row, exported as `Config` for the host. */
export const Config = z.object({
  fenceSection: z.union([z.const('full'), z.const('minimal'), z.const('strict'), z.const(false)]).default(DEFAULT_FENCE_SECTION).volatile(),
  renderUiTool: z.boolean().default(true).volatile(),
  fenceFeedback: z.boolean().default(true).volatile(),
  customPrompt: z.string().max(MAX_CUSTOM_PROMPT_CHARS).default('').volatile(),
  promptMode: z.union([z.const('append'), z.const('override')]).default(DEFAULT_PROMPT_MODE).volatile(),
  mermaidHeightMode: z.union([z.const('auto'), z.const('fixed')]).default(DEFAULT_MERMAID_HEIGHT_MODE).volatile(),
  mermaidHeight: z.number().min(MIN_MERMAID_HEIGHT).max(MAX_MERMAID_HEIGHT).default(DEFAULT_MERMAID_HEIGHT).volatile(),
  mermaidOverflow: z.union([z.const('scroll'), z.const('scale')]).default(DEFAULT_MERMAID_OVERFLOW).volatile(),
  mermaidMaxWidth: z.number().min(MIN_MERMAID_MAX_WIDTH).max(MAX_MERMAID_MAX_WIDTH).default(DEFAULT_MERMAID_MAX_WIDTH).volatile(),
})

interface VolatileRef<T> { get(): T }

function isRef<T = unknown>(value: unknown): value is VolatileRef<T> {
  return typeof value === 'object' && value !== null && typeof (value as { get?: unknown }).get === 'function'
}

function readField(value: unknown, fallback: unknown): unknown {
  if (isRef(value)) {
    try {
      const current = value.get()
      return current === undefined ? fallback : current
    } catch {
      return fallback
    }
  }
  return value === undefined ? fallback : value
}

/**
 * Resolve the live configuration. Reads volatile references on every call so
 * edits committed by the Loader take effect on the next prompt assembly.
 */
export function resolveConfig(config?: GenuiPluginConfig | Record<string, unknown>): ResolvedGenuiConfig {
  const source = (config ?? {}) as Record<string, unknown>
  const rawSection = readField(source.fenceSection, DEFAULT_FENCE_SECTION)
  const fenceSection = (FENCE_SECTIONS as readonly unknown[]).includes(rawSection)
    ? rawSection as FenceSection
    : DEFAULT_FENCE_SECTION
  const rawMode = readField(source.promptMode, DEFAULT_PROMPT_MODE)
  const promptMode = (PROMPT_MODES as readonly unknown[]).includes(rawMode)
    ? rawMode as PromptMode
    : DEFAULT_PROMPT_MODE
  const rawPrompt = readField(source.customPrompt, '')
  const customPrompt = typeof rawPrompt === 'string' ? fitPromptText(rawPrompt, MAX_CUSTOM_PROMPT_CHARS) : ''
  const mermaid = normalizeMermaidSize({
    mermaidHeightMode: readField(source.mermaidHeightMode, DEFAULT_MERMAID_HEIGHT_MODE),
    mermaidHeight: readField(source.mermaidHeight, DEFAULT_MERMAID_HEIGHT),
    mermaidOverflow: readField(source.mermaidOverflow, DEFAULT_MERMAID_OVERFLOW),
    mermaidMaxWidth: readField(source.mermaidMaxWidth, DEFAULT_MERMAID_MAX_WIDTH),
  })
  return {
    fenceSection,
    renderUiTool: readField(source.renderUiTool, true) !== false,
    fenceFeedback: readField(source.fenceFeedback, true) !== false,
    customPrompt,
    promptMode,
    mermaidHeightMode: mermaid.mode,
    mermaidHeight: mermaid.height,
    mermaidOverflow: mermaid.overflow,
    mermaidMaxWidth: mermaid.maxWidth,
  }
}

/** Default values used by the settings page before the host answers. */
export const DEFAULT_GENUI_CONFIG: ResolvedGenuiConfig = {
  fenceSection: DEFAULT_FENCE_SECTION,
  renderUiTool: true,
  fenceFeedback: true,
  customPrompt: '',
  promptMode: DEFAULT_PROMPT_MODE,
  mermaidHeightMode: DEFAULT_MERMAID_HEIGHT_MODE,
  mermaidHeight: DEFAULT_MERMAID_HEIGHT,
  mermaidOverflow: DEFAULT_MERMAID_OVERFLOW,
  mermaidMaxWidth: DEFAULT_MERMAID_MAX_WIDTH,
}
