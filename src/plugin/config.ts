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
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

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
import { DEFAULT_QR_SCAN_TTL_MS } from '../shared/qr-config.ts'
import { DEFAULT_SKILL_MODE, SKILL_MODES, type SkillMode } from '../shared/skill-mode.ts'
import {
  DEFAULT_VISUAL_MODE,
  DEFAULT_VISUAL_SUBDIR,
  MAX_VISUAL_DIR_CHARS,
  isVisualMode,
  type VisualMode,
} from '../shared/visual.ts'

export const NATIVE_FENCE_PROJECTION_MODES = ['auto', 'on', 'off'] as const
export type NativeFenceProjectionMode = (typeof NATIVE_FENCE_PROJECTION_MODES)[number]
export const DEFAULT_NATIVE_FENCE_PROJECTION: NativeFenceProjectionMode = 'auto'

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

  /** Previous local counting preference, if explicitly configured. */
  usageStats?: boolean
  /** Previous sharing preference, if explicitly configured. */
  usageReporting?: boolean

  /**
   * 是否注册 render_ui 模型工具。默认开启，设置为 false 时关闭；不影响 validate_dsh_ui 和 dsh-ui 围栏渲染。
   */
  renderUiTool?: boolean

  /**
   * 围栏提示档位：full（默认）主动用于适合的任务，minimal 只教语法，strict
   * 要求可图形化的逻辑默认出围栏，false 关闭该提示段。
   */
  fenceSection?: FenceSection

  /**
   * 内置 genui Skill 的正文版本：full（默认，完整参考）或 compact（常用组件速查，
   * 低频组件和 Computed 仍需按需读取完整 SKILL.md）。
   */
  skillMode?: SkillMode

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
  /**
   * 扫码二维码中编码链接的对外 origin（如 `https://dsh.example.com`）。
   * 留空时从渲染该二维码的浏览器请求 origin 推导；`localhost` 地址无法被手机访问。
   */
  publicOrigin?: string

  /** 扫码令牌有效期（毫秒），默认 10 分钟。 */
  qrScanTtlMs?: number

  /**
   * 是否在 validate_dsh_ui 中启用 dsh-go 原生双格式投影：
   * auto（默认，仅在宿主注入 dshGo 服务时开启）、on（强制开启）或 off（关闭）。
   */
  nativeFenceProjection?: NativeFenceProjectionMode | boolean

  /**
   * 本插件根相对地址（`/plugins/.../assets`、`/api/genui/*`）的前缀，留空保持现状。
   * 相对值（不带前导斜杠，如 `ws-1`）在浏览器按 `document.baseURI` 解析；以 `/` 开头的值会被拒绝，
   * 因为它会锚到 origin 根并静默丢掉网关前缀。文档基址本身已带前缀时用 `.`，即直接继承文档基址。
   * 绝对 http(s) 值原样使用，并在宿主生成的扫码链接上优先于 `publicOrigin`。
   * 浏览器端经宿主 `configForms` 读取，绑定生效前发出的请求仍是根相对路径。
   */
  baseUrl?: string

  /**
   * visual 节点的书写模式：file（默认，模型把 HTML 片段写成文件、围栏引用文件名）
   * 或 inline（沿用直接内联 html 的旧方式）。渲染端始终两种都接受。
   */
  visualMode?: VisualMode

  /**
   * 文件模式的可视化目录。空字符串表示默认的 `<DSH_HOME>/dsh-genui/visuals`
   * （通常为 `~/.dsh/dsh-genui/visuals`）；支持 `~` 展开与相对 DSH_HOME 的路径。
   */
  visualDir?: string
}

/** Fully resolved configuration in effect for one read. */
export interface ResolvedGenuiConfig {
  readonly fenceSection: FenceSection
  readonly skillMode: SkillMode
  readonly renderUiTool: boolean
  readonly fenceFeedback: boolean
  readonly usageMode: 'default' | 'off' | 'local' | 'on'
  readonly customPrompt: string
  readonly promptMode: PromptMode
  readonly mermaidHeightMode: MermaidHeightMode
  readonly mermaidHeight: number
  readonly mermaidOverflow: MermaidOverflowMode
  readonly mermaidMaxWidth: number
  readonly publicOrigin: string
  readonly qrScanTtlMs: number
  readonly nativeFenceProjection: NativeFenceProjectionMode
  readonly baseUrl: string
  readonly visualMode: VisualMode
  /** Original directory used to budget custom text in the settings UI. */
  readonly configuredVisualDir: string
  /** Absolute directory the Host serves file-backed visuals from. */
  readonly visualDir: string
}

/** Resolve the DSH home: explicit DSH_HOME wins, then `~/.dsh`. */
export function dshHomeDir(): string {
  const fromEnv = process.env.DSH_HOME?.trim()
  return fromEnv ? resolve(fromEnv) : join(homedir(), '.dsh')
}

/** Default visual directory: `<DSH_HOME>/dsh-genui/visuals`. */
export function defaultVisualDir(): string {
  return join(dshHomeDir(), ...DEFAULT_VISUAL_SUBDIR)
}

function expandHome(value: string): string {
  if (value === '~') return homedir()
  if (value.startsWith('~/') || value.startsWith('~\\')) return resolve(homedir(), value.slice(2))
  return value
}

/** Resolve a configured directory to an absolute path; blank falls back to the default. */
export function resolveVisualDir(raw?: string): string {
  const value = typeof raw === 'string' ? raw.trim().slice(0, MAX_VISUAL_DIR_CHARS) : ''
  if (value === '') return defaultVisualDir()
  return resolve(dshHomeDir(), expandHome(value))
}

/** Schemastery schema for the plugin row, exported as `Config` for the host. */
export const Config = z.object({
  fenceSection: z.union([z.const('full'), z.const('minimal'), z.const('strict'), z.const(false)]).default(DEFAULT_FENCE_SECTION).volatile(),
  skillMode: z.union([z.const('full'), z.const('compact')]).default(DEFAULT_SKILL_MODE).volatile(),
  renderUiTool: z.boolean().default(true).volatile(),
  usageReporting: z.boolean().volatile(),
  usageStats: z.boolean().volatile(),
  fenceFeedback: z.boolean().default(true).volatile(),
  customPrompt: z.string().max(MAX_CUSTOM_PROMPT_CHARS).default('').volatile(),
  promptMode: z.union([z.const('append'), z.const('override')]).default(DEFAULT_PROMPT_MODE).volatile(),
  mermaidHeightMode: z.union([z.const('auto'), z.const('fixed')]).default(DEFAULT_MERMAID_HEIGHT_MODE).volatile(),
  mermaidHeight: z.number().min(MIN_MERMAID_HEIGHT).max(MAX_MERMAID_HEIGHT).default(DEFAULT_MERMAID_HEIGHT).volatile(),
  mermaidOverflow: z.union([z.const('scroll'), z.const('scale')]).default(DEFAULT_MERMAID_OVERFLOW).volatile(),
  mermaidMaxWidth: z.number().min(MIN_MERMAID_MAX_WIDTH).max(MAX_MERMAID_MAX_WIDTH).default(DEFAULT_MERMAID_MAX_WIDTH).volatile(),
  publicOrigin: z.string().default('').volatile(),
  qrScanTtlMs: z.natural().min(1).default(DEFAULT_QR_SCAN_TTL_MS).volatile(),
  nativeFenceProjection: z.union([z.const('auto'), z.const('on'), z.const('off')]).default(DEFAULT_NATIVE_FENCE_PROJECTION).volatile(),
  baseUrl: z.string().default('').volatile(),
  visualMode: z.union([z.const('file'), z.const('inline')]).default(DEFAULT_VISUAL_MODE).volatile(),
  visualDir: z.string().max(MAX_VISUAL_DIR_CHARS).default('').volatile(),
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
  const local = readField(source.usageStats, undefined)
  const share = readField(source.usageReporting, undefined)
  const rawSection = readField(source.fenceSection, DEFAULT_FENCE_SECTION)
  const fenceSection = (FENCE_SECTIONS as readonly unknown[]).includes(rawSection)
    ? rawSection as FenceSection
    : DEFAULT_FENCE_SECTION
  const rawSkillMode = readField(source.skillMode, DEFAULT_SKILL_MODE)
  const skillMode = (SKILL_MODES as readonly unknown[]).includes(rawSkillMode)
    ? rawSkillMode as SkillMode
    : DEFAULT_SKILL_MODE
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
  const rawOrigin = readField(source.publicOrigin, '')
  const publicOrigin = typeof rawOrigin === 'string' ? rawOrigin.trim() : ''
  const rawTtl = readField(source.qrScanTtlMs, DEFAULT_QR_SCAN_TTL_MS)
  const qrScanTtlMs = typeof rawTtl === 'number' && Number.isFinite(rawTtl) && rawTtl > 0 ? rawTtl : DEFAULT_QR_SCAN_TTL_MS
  const rawNativeProjection = readField(source.nativeFenceProjection, DEFAULT_NATIVE_FENCE_PROJECTION)
  const nativeFenceProjection: NativeFenceProjectionMode = rawNativeProjection === true
    ? 'on'
    : rawNativeProjection === false
      ? 'off'
      : (NATIVE_FENCE_PROJECTION_MODES as readonly unknown[]).includes(rawNativeProjection)
        ? rawNativeProjection as NativeFenceProjectionMode
        : DEFAULT_NATIVE_FENCE_PROJECTION
  const rawBase = readField(source.baseUrl, '')
  const baseUrl = typeof rawBase === 'string' ? rawBase.trim() : ''
  const rawVisualMode = readField(source.visualMode, DEFAULT_VISUAL_MODE)
  const rawVisualDir = readField(source.visualDir, '')
  return {
    fenceSection,
    skillMode,
    renderUiTool: readField(source.renderUiTool, true) !== false,
    // An unset field in the pre-0.20 schema is distinct from an explicit opt-out.
    usageMode: local === true ? (share === true ? 'on' : 'local')
      : local === undefined && share === undefined ? 'default' : 'off',
    fenceFeedback: readField(source.fenceFeedback, true) !== false,
    customPrompt,
    promptMode,
    mermaidHeightMode: mermaid.mode,
    mermaidHeight: mermaid.height,
    mermaidOverflow: mermaid.overflow,
    mermaidMaxWidth: mermaid.maxWidth,
    publicOrigin,
    qrScanTtlMs,
    nativeFenceProjection,
    baseUrl,
    visualMode: isVisualMode(rawVisualMode) ? rawVisualMode : DEFAULT_VISUAL_MODE,
    configuredVisualDir: typeof rawVisualDir === 'string' ? rawVisualDir.trim() : '',
    visualDir: resolveVisualDir(typeof rawVisualDir === 'string' ? rawVisualDir : ''),
  }
}

/** Default values used by the settings page before the host answers. */
export const DEFAULT_GENUI_CONFIG: ResolvedGenuiConfig = {
  fenceSection: DEFAULT_FENCE_SECTION,
  skillMode: DEFAULT_SKILL_MODE,
  renderUiTool: true,
  fenceFeedback: true,
  usageMode: 'default',
  customPrompt: '',
  promptMode: DEFAULT_PROMPT_MODE,
  mermaidHeightMode: DEFAULT_MERMAID_HEIGHT_MODE,
  mermaidHeight: DEFAULT_MERMAID_HEIGHT,
  mermaidOverflow: DEFAULT_MERMAID_OVERFLOW,
  mermaidMaxWidth: DEFAULT_MERMAID_MAX_WIDTH,
  publicOrigin: '',
  qrScanTtlMs: DEFAULT_QR_SCAN_TTL_MS,
  nativeFenceProjection: DEFAULT_NATIVE_FENCE_PROJECTION,
  baseUrl: '',
  visualMode: DEFAULT_VISUAL_MODE,
  configuredVisualDir: '',
  visualDir: defaultVisualDir(),
}
