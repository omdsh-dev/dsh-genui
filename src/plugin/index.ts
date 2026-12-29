/**
 * GenUI plugin: teaches the model the ```dsh-ui fence syntax for emitting
 * declarative UI components inline in its reply. The browser half renders the
 * fence through GenuiBlock (ui-primitives); this host half only tells the
 * model the language exists, so a session without the plugin simply never
 * emits fences and nothing changes.
 *
 * The section uses the host's centrally allocated structured-output placement.
 * @module @changfenhuang/dsh-genui
 */

import { USAGE_PATH, type CountHost } from '../shared/usage.ts'
import { distribution } from './usage-source.ts'
import { createUsage } from './usage.ts'
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-settings'
import type {} from '@deepseek-ai/dsh-system-prompt'
import type {} from '@deepseek-ai/dsh-tools'
import type { SkillProvider } from '@deepseek-ai/dsh-skill'
import type SkillRegistry from '@deepseek-ai/dsh-skill'
import type ToolRuntime from '@deepseek-ai/dsh-tools'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import { fromMarkdown } from 'mdast-util-from-markdown'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { createHash } from 'node:crypto'
import { constants as fsConstants } from 'node:fs'
import { open, readFile, stat } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

type WorkingDirectoryService = {
  ensure(agent: Agent, signal?: AbortSignal): Promise<string>
}
import { createRenderUiTool, createValidateDshUiTool } from './tool.ts'
import { createWriteVisualFileTool } from './visual-file-tool.ts'
import { ensureVisualDir, resolveVisualTarget } from './visual-file-store.ts'
import { installFenceFeedback } from './fence-feedback.ts'
import { installDshGoNative } from './dsh-go-native.ts'
import {
  GENUI_MINIMAL_SECTION_TEXT,
  GENUI_QUICK_REFERENCE,
  GENUI_REFERENCE_RULES,
  GENUI_SECTION_TEXT,
  GENUI_STRICT_SECTION_TEXT,
  LOAD_GENUI_SKILL,
  RENDER_UI_TOOL_GUIDANCE,
  composeFenceText,
  composeReferenceText,
} from '../shared/fence-prompt.ts'
import { Config, resolveConfig, type GenuiPluginConfig } from './config.ts'
import { GENUI_PROMPT_ORDER } from './prompt-order.ts'
import { DEFAULT_SKILL_MODE, type SkillMode } from '../shared/skill-mode.ts'
import {
  QR_MINT_ROUTE_PATH,
  QR_SCAN_ROUTE_PREFIX,
  QrScanTokenStore,
  createQrMintHandler,
  createQrScanHandler,
  deliverQrScanMessage,
  type QrScanRecord,
} from './qr-scan.ts'
import { MAX_VISUAL_FILE_BYTES, VISUAL_ROUTE_PATH, isVisualFileName } from '../shared/visual.ts'

export {
  Config,
  GENUI_MINIMAL_SECTION_TEXT,
  GENUI_QUICK_REFERENCE,
  GENUI_REFERENCE_RULES,
  GENUI_SECTION_TEXT,
  GENUI_STRICT_SECTION_TEXT,
  LOAD_GENUI_SKILL,
  RENDER_UI_TOOL_GUIDANCE,
}
export type { GenuiPluginConfig, ResolvedGenuiConfig } from './config.ts'

/* ---------------- lazy engine asset route ---------------- */

/**
 * The mermaid/three engines ship as standalone IIFE bundles under
 * `lib/assets/` and are fetched by the client ONLY when a spec needs them.
 * This route serves them from the plugin's own package directory through the
 * host webserver service — the longest-prefix rule lets it win over the
 * generic `/plugins` bundle route, and no host source change is needed. The
 * service is optional at this plugin's start time, so a dependency fiber owns
 * the registration and follows the webserver through late binding, replacement,
 * and plugin reloads.
 */

/** Route prefix under /plugins; anything under it is this plugin's asset. */
const ASSET_ROUTE_PATH = '/plugins/@changfenhuang/dsh-genui/assets'

/** Safe flat file names only: no slashes, no traversal, js assets only. */
const ASSET_FILE_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*\.js$/

/** Strong validator for one asset: its content hash (assets are built output and fixed per release). */
export function assetEtag(body: Uint8Array): string {
  return `"${createHash('sha1').update(body).digest('hex').slice(0, 20)}"`
}

/** Whether an `If-None-Match` header already names `etag` (comma list, `*`, or weak `W/` forms). */
export function etagMatches(header: string | string[] | undefined, etag: string): boolean {
  const raw = Array.isArray(header) ? header.join(',') : header
  if (raw === undefined) return false
  return raw.split(',').some((candidate) => {
    const value = candidate.trim().replace(/^W\//, '')
    return value === '*' || value === etag
  })
}

interface CachedAsset {
  size: number
  mtimeMs: number
  etag: string
  body: Buffer
}

const MAX_ASSET_CACHE_ENTRIES = 64
const assetCache = new Map<string, CachedAsset>()
const assetLoads = new Map<string, Promise<CachedAsset>>()

/** The handler itself (registered via the optional webServer probe). */
export async function serveGenuiAsset(
  req: IncomingMessage,
  res: ServerResponse,
  assetDirectory?: string,
): Promise<void> {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405)
    res.end()
    return
  }
  let url: URL
  let pathname: string
  try {
    url = new URL(req.url ?? '/', 'http://x')
    pathname = decodeURIComponent(url.pathname)
  } catch {
    res.writeHead(400)
    res.end()
    return
  }
  const rel = pathname.startsWith(`${ASSET_ROUTE_PATH}/`) ? pathname.slice(ASSET_ROUTE_PATH.length) : null
  if (rel === null) {
    res.writeHead(404)
    res.end()
    return
  }
  const file = rel.slice(1)
  if (!ASSET_FILE_RE.test(file)) {
    res.writeHead(404)
    res.end()
    return
  }
  // lib/index.js → ./assets/ = <pkg>/lib/assets/ (the tsdown asset outDir).
  const dir = assetDirectory ?? fileURLToPath(new URL('./assets/', import.meta.url))
  const fullPath = join(dir, file)
  try {
    const info = await stat(fullPath)
    if (!info.isFile()) {
      assetCache.delete(fullPath)
      res.writeHead(404)
      res.end()
      return
    }
    const cached = assetCache.get(fullPath)
    let asset: CachedAsset
    if (cached !== undefined && cached.size === info.size && cached.mtimeMs === info.mtimeMs) {
      assetCache.delete(fullPath)
      assetCache.set(fullPath, cached)
      asset = cached
    } else {
      const loadKey = `${fullPath}\0${info.size}\0${info.mtimeMs}`
      let loading = assetLoads.get(loadKey)
      if (!loading) {
        loading = readFile(fullPath).then((body) => {
          const entry: CachedAsset = {
            size: info.size,
            mtimeMs: info.mtimeMs,
            etag: assetEtag(body),
            body,
          }
          if (assetCache.has(fullPath)) {
            assetCache.delete(fullPath)
          } else if (assetCache.size >= MAX_ASSET_CACHE_ENTRIES) {
            const oldest = assetCache.keys().next().value
            if (oldest !== undefined) assetCache.delete(oldest)
          }
          assetCache.set(fullPath, entry)
          return entry
        }).finally(() => {
          assetLoads.delete(loadKey)
        })
        assetLoads.set(loadKey, loading)
      }
      asset = await loading
    }
    // The client always asks for `?rev=<bundle rev>`, which changes with every rebuild, so a given URL names
    // one content: cache it for a year. Requests without a rev (older clients, hand-typed URLs) still revalidate
    // cheaply through the ETag, so they can never be served stale.
    const versioned = url.searchParams.has('rev')
    const headers = {
      'content-type': 'text/javascript; charset=utf-8',
      'cache-control': versioned ? 'public, max-age=31536000, immutable' : 'no-cache',
      etag: asset.etag,
    }
    if (etagMatches(req.headers['if-none-match'], asset.etag)) {
      res.writeHead(304, headers)
      res.end()
      return
    }
    res.writeHead(200, headers)
    res.end(req.method === 'HEAD' ? undefined : asset.body)
  } catch {
    // Missing asset (old build) — clear any stale cache entry and return a loud 404.
    assetCache.delete(fullPath)
    res.writeHead(404)
    res.end()
  }
}

/* ---------------- file-backed visual route ---------------- */

export { ensureVisualDir } from './visual-file-store.ts'

/**
 * Serve one flat `.html`/`.htm` fragment from the configured visual directory.
 * The route exists so file-backed visuals can be read by the browser renderer;
 * every request resolves the live directory, so changing `visualDir` in the
 * settings page takes effect without restarting the Host.
 */
export async function serveGenuiVisual(
  req: IncomingMessage,
  res: ServerResponse,
  directory: string,
): Promise<void> {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405)
    res.end()
    return
  }
  let pathname: string
  try {
    pathname = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname)
  } catch {
    res.writeHead(400)
    res.end()
    return
  }
  const prefix = `${VISUAL_ROUTE_PATH}/`
  if (!pathname.startsWith(prefix)) {
    res.writeHead(404)
    res.end()
    return
  }
  const file = pathname.slice(prefix.length)
  if (!isVisualFileName(file)) {
    res.writeHead(404)
    res.end()
    return
  }
  // Direct navigation must never execute the fragment in the host origin:
  // serve text/plain with a locked-down CSP and only the renderer's fetch reads it.
  const headers = {
    'content-type': 'text/plain; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'content-security-policy': "default-src 'none'; sandbox",
    'x-frame-options': 'DENY',
    'referrer-policy': 'no-referrer',
    'cross-origin-resource-policy': 'same-origin',
  }
  try {
    // Resolve symlinks, then require the real target to stay inside the real
    // visual directory before opening it without following a final symlink.
    const target = await resolveVisualTarget(directory, file)
    const handle = await open(target, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0))
    try {
      const info = await handle.stat()
      if (!info.isFile()) {
        res.writeHead(404)
        res.end()
        return
      }
      if (info.size > MAX_VISUAL_FILE_BYTES) {
        res.writeHead(413, headers)
        res.end()
        return
      }
      if (req.method === 'HEAD') {
        res.writeHead(200, { ...headers, 'content-length': String(info.size) })
        res.end()
        return
      }
      const body = await handle.readFile()
      res.writeHead(200, headers)
      res.end(body)
    } finally {
      await handle.close()
    }
  } catch {
    res.writeHead(404)
    res.end()
  }
}

const COMPONENT_REFERENCE_PLACEHOLDER = 'dsh-genui:component-reference'

/**
 * Register the GenUI output-language section and the render_ui tool.
 * @param ctx - cordis context.
 */
// `tools` is intentionally NOT injected: the service is optional for this
// plugin — hosts without tool access keep the fence channel working. Cordis
// inject entries are hard requirements, so the registry is probed at runtime
// instead (see apply).
export const name = '@changfenhuang/dsh-genui'
export const inject = ['systemPrompt']

const BUNDLED_SKILL_RANK = 600
const BUNDLED_SKILL_PROVIDER = 'dsh-genui'
const BUNDLED_SKILL_INVOCATION = { modelInvocable: true, userInvocable: true } as const

/**
 * The frontmatter field the routing description comes from.
 *
 * A second copy of this sentence in code drifted from SKILL.md unnoticed, and the
 * panel showed the code copy while the model read the same string — so an edit to
 * the skill's own frontmatter changed nothing. The file is the only source.
 */
function frontmatterField(front: string, key: string): string | undefined {
  const line = new RegExp('^\\s*' + key + '\\s*:\\s*(.+?)\\s*$', 'mu').exec(front)
  return line?.[1]?.replace(/^['"]|['"]$/gu, '')
}

/** 获取随插件发布的 GenUI Skill 路径；compact 与完整版位于同一资源目录。 */
function bundledSkillPath(mode: SkillMode = DEFAULT_SKILL_MODE): string {
  const moduleDirectory = dirname(fileURLToPath(new URL(import.meta.url)))
  const filename = mode === 'compact' ? 'SKILL.compact.md' : 'SKILL.md'
  return basename(moduleDirectory) === 'plugin'
    ? resolve(moduleDirectory, '../../', filename)
    : resolve(moduleDirectory, '../', filename)
}

/** 递归提取 mdast 节点内的纯文本（含 inlineCode 等子节点）。 */
function mdastText(node: unknown): string {
  if (node === null || typeof node !== 'object') return ''
  const record = node as { value?: unknown; children?: unknown[] }
  if (typeof record.value === 'string') return record.value
  if (Array.isArray(record.children)) return record.children.map(mdastText).join('')
  return ''
}

/** 归一化自然语言空白、Markdown 排版符号与标点，用于降低措辞/排版微调导致的旧版 skill 误判。 */
function normalizeForComparison(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/^\s*#{1,6}\s+/gm, '')
    .replace(/^\s*(?:[-*+]|\d+\.)\s+/gm, '')
    .replace(/[`*]/g, '')
    .replace(/[，。、；：！？“”‘’（）【】《》,.!?;:'"()[\]—–]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
}

/** 检测用户覆盖版 Skill 是否基于精简版 SKILL.compact.md 结构。 */
function isCompactSkillContent(content: string): boolean {
  const normalized = normalizeForComparison(content)
  return normalized.includes('genui 精简技能')
    || normalized.includes('高频字段速查')
    || normalized.includes('skillmode compact')
    || normalized.includes('docs/skill-shards')
}

const REFERENCE_SECTION_MATCHERS: ReadonlyArray<{
  readonly id: string
  readonly matches: (normalizedHeading: string) => boolean
}> = [
  { id: '组件词汇', matches: h => h.includes('组件词汇') },
  { id: '行内富文本', matches: h => h.includes('行内富文本') },
  { id: 'Computed', matches: h => h.includes('computed') },
  { id: '地图 map', matches: h => h.includes('地图') && h.includes('map') },
]

interface BundledSkillData {
  path: string
  raw: string
  content: string
  description: string
}

interface ComponentReferenceSection {
  heading: string
  parts: readonly string[]
}

const bundledSkillCache = new Map<SkillMode, Promise<BundledSkillData>>()
const bundledReferenceSectionsCache = new Map<SkillMode, Promise<readonly ComponentReferenceSection[]>>()

/** 异步读取并按模式缓存随插件发布的 GenUI Skill，并发首读共享同一 Promise，失败时不固化缓存。 */
function readBundledSkill(mode: SkillMode): Promise<BundledSkillData> {
  let pending = bundledSkillCache.get(mode)
  if (!pending) {
    pending = (async () => {
      const path = bundledSkillPath(mode)
      const raw = await readFile(path, 'utf8')
      const end = raw.indexOf('\n---\n', 4)
      if (!raw.startsWith('---\n') || end < 0) throw new Error('genui SKILL.md has invalid frontmatter')
      const description = frontmatterField(raw.slice(4, end), 'description')
      if (description === undefined) throw new Error('genui SKILL.md frontmatter has no description')
      return { path, raw, content: raw.slice(end + 5), description }
    })().catch((error) => {
      bundledSkillCache.delete(mode)
      throw error
    })
    bundledSkillCache.set(mode, pending)
  }
  return pending
}

/** 解析内置 Skill 的组件参考章节并切分原文片段（仅在首次需要补丁比对时执行一次）。 */
function extractComponentReferenceSections(raw: string): ComponentReferenceSection[] {
  const nodes = fromMarkdown(raw).children
  const source = (node: ReturnType<typeof fromMarkdown>['children'][number]) => raw.slice(node.position?.start.offset, node.position?.end.offset)
  const extractAt = (index: number): ComponentReferenceSection => {
    const heading = nodes[index]!
    if (heading.type !== 'heading' || heading.position?.start.offset === undefined) return { heading: '', parts: [] }
    const remaining = nodes.slice(index + 1)
    const nextIndex = remaining.findIndex(node => node.type === 'heading' && node.depth <= heading.depth)
    const section = nextIndex < 0 ? remaining : remaining.slice(0, nextIndex)
    // Skip code fences and subheadings (e.g. `### 布局`) so renaming subheadings
    // or formatting tweaks never trigger false-positive reference injections.
    const selected = section
      .filter(node => node.type !== 'code' && node.type !== 'heading')
      .flatMap(node => node.type === 'list' ? node.children : [node])
    return { heading: source(heading), parts: selected.map(source) }
  }
  const matched = REFERENCE_SECTION_MATCHERS.map(({ id, matches }) => {
    const index = nodes.findIndex(node => node.type === 'heading' && matches(normalizeForComparison(mdastText(node))))
    return { id, index }
  })
  const hasAnyMatch = matched.some(({ index }) => index >= 0)
  if (!hasAnyMatch) {
    // Compact skill uses `## 布局` / `## 展示与数据` / `## 图表与自由展示` / `## 交互（本地优先）` etc.
    return nodes.flatMap((node, index) => (node.type === 'heading' && node.depth === 2 ? [extractAt(index)] : []))
  }
  return matched.map(({ id, index }) => {
    if (index < 0) {
      console.warn(`[dsh-genui] bundled SKILL.md missing reference section: ${id}`)
      return { heading: '', parts: [] }
    }
    return extractAt(index)
  })
}

/** 异步获取并缓存内置 Skill 的组件参考章节切片（按 skillMode 区分）。 */
function readBundledReferenceSections(mode: SkillMode = DEFAULT_SKILL_MODE): Promise<readonly ComponentReferenceSection[]> {
  let pending = bundledReferenceSectionsCache.get(mode)
  if (!pending) {
    pending = readBundledSkill(mode)
      .then(({ raw }) => extractComponentReferenceSections(raw))
      .catch((error) => {
        bundledReferenceSectionsCache.delete(mode)
        throw error
      })
    bundledReferenceSectionsCache.set(mode, pending)
  }
  return pending
}

/** 从缓存的组件参考章节中筛选用户 Skill 缺失的字段与结构说明。 */
export function componentReference(input: string | readonly ComponentReferenceSection[], loadedSkill?: string): string {
  const sections = typeof input === 'string' ? extractComponentReferenceSections(input) : input
  const normalizedLoaded = loadedSkill === undefined ? undefined : normalizeForComparison(loadedSkill)
  return sections.map(({ heading, parts }) => {
    const missing = parts.filter(part => normalizedLoaded === undefined || !normalizedLoaded.includes(normalizeForComparison(part)))
    return missing.length === 0 ? '' : [heading, ...missing].join('\n\n')
  }).filter(Boolean).join('\n\n')
}

/** Duck-type check for `@deepseek-ai/dsh-tools` 0.3.0+ `ToolRegistryUnavailableError` without runtime host imports. */
function isToolRegistryUnavailableError(error: unknown): boolean {
  if (!(error instanceof Error)) return false
  return error.name === 'ToolRegistryUnavailableError'
    || (error as { code?: unknown }).code === 'TOOL_REGISTRY_UNAVAILABLE'
}

type ScopedToolsService = Pick<ToolRuntime, 'get'> & {
  /** Host 0.2.3-alpha.3 replaced `schemas()` with `getAll()`. */
  getAll?: (scope?: unknown) => readonly ToolDefinition[]
  schemas?: (scope?: unknown) => readonly ToolDefinition[]
}

/** Safely probe scoped tools without letting a missing/unloaded root registry abort prompt assembly. */
function probeScopedTools(
  tools: ScopedToolsService | undefined,
  scope: unknown,
): {
  readonly registryAvailable: boolean
  readonly scopedSkillTool: ToolDefinition | undefined
  readonly schemas: readonly ToolDefinition[]
} {
  if (tools === undefined) {
    return { registryAvailable: false, scopedSkillTool: undefined, schemas: [] }
  }
  try {
    const scopedSkillTool = tools.get('skill', scope as never)
    const schemas = tools.getAll?.(scope) ?? tools.schemas?.(scope) ?? []
    return { registryAvailable: true, scopedSkillTool, schemas }
  } catch (error) {
    if (isToolRegistryUnavailableError(error)) {
      return { registryAvailable: false, scopedSkillTool: undefined, schemas: [] }
    }
    throw error
  }
}

/** Recognize the callable loader contract in the agent's view, including preset-owned tools. */
function isSkillLoader(tool: ToolDefinition | undefined): boolean {
  const record = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value)
  const input = tool?.parameters?.properties
  const output = tool?.output?.schema
  return record(input) && record(input.name) && input.name.type === 'string'
    && record(output) && record(output.properties) && record(output.properties.content)
    && output.properties.content.type === 'string'
}

/**
 * Register through the provider path so source=bundled also gets bundled precedence.
 * Resolve the variant per read: the registry caches list() results, while get()
 * still runs for each loaded skill, so changing skillMode takes effect without a remount.
 */
function bundledSkillProvider(
  skillMode: () => SkillMode = () => DEFAULT_SKILL_MODE,
  count?: CountHost,
): SkillProvider {
  return {
    name: BUNDLED_SKILL_PROVIDER,
    list: async () => {
      const { path, description } = await readBundledSkill(skillMode())
      return [{
        name: 'genui',
        description,
        invocation: BUNDLED_SKILL_INVOCATION,
        source: 'bundled',
        provider: BUNDLED_SKILL_PROVIDER,
        path,
        resourceBase: { kind: 'directory', path: dirname(path) },
        rank: BUNDLED_SKILL_RANK,
        locator: path,
      }]
    },
    get: async () => {
      const mode = skillMode()
      const { path, content, description } = await readBundledSkill(mode)
      count?.(mode === 'compact' ? 'settings.skill_compact' : 'settings.skill_full')
      return {
        name: 'genui',
        description,
        invocation: BUNDLED_SKILL_INVOCATION,
        source: 'bundled',
        provider: BUNDLED_SKILL_PROVIDER,
        path,
        resourceBase: { kind: 'directory', path: dirname(path) },
        content,
      }
    },
  }
}

/** 注册 GenUI 围栏提示词、工具及可选宿主能力。 */
export function apply(ctx: Context, config?: GenuiPluginConfig): void {
  // Every field is read through resolveConfig on each assembly so volatile
  // config references edited by the host settings service take effect on the
  // next model step without remounting the plugin.
  const live = () => resolveConfig(config)
  const fenceSectionEnabled = () => live().fenceSection !== false
  const genuiActive = () => live().fenceSection !== false || live().renderUiTool
  const usage = createUsage({
    mode: () => live().usageMode,
    origin: () => distribution((ctx.get('profileContext') as { dir?: string } | undefined)?.dir),
    blocked: process.env.DO_NOT_TRACK === '1' || !!process.env.VITEST || /^(1|true)$/i.test(process.env.CI ?? ''),
  })
  ctx.effect(() => () => usage.close(), 'dsh-genui: usage store')
  installDshGoNative(ctx, fenceSectionEnabled, usage.count, genuiActive)
  const qrStore = new QrScanTokenStore(() => live().qrScanTtlMs)
  const qrDeps = {
    store: qrStore,
    publicOrigin: () => live().publicOrigin,
    baseUrl: () => live().baseUrl,
    agentIdOf: (sessionId: string): string | undefined => {
      const agents = ctx.get('agents') as { get?(id: string): { id?: string } | undefined } | undefined
      const agent = agents?.get?.(sessionId)
      return typeof agent?.id === 'string' ? agent.id : undefined
    },
    deliver: async (record: QrScanRecord): Promise<void> => {
      try {
        await deliverQrScanMessage(ctx, record)
        usage.count('qr.delivered')
      } catch (error) {
        usage.count('qr.failed')
        throw error
      }
    },
  }
  const qrMintHandler = createQrMintHandler(qrDeps)
  const qrScanHandler = createQrScanHandler(qrDeps)
  // File-backed visuals need their directory to exist before the model writes
  // into it. Unwritable paths switch guidance back to inline at assembly time.
  ensureVisualDir(live().visualDir)
  ctx.systemPrompt.section({
    name: 'genui:reference',
    order: GENUI_PROMPT_ORDER,
    interpolate: false,
    text: () => COMPONENT_REFERENCE_PLACEHOLDER,
  })
  // Always registered so a live switch from `false` to a tier takes effect
  // without remounting; the assemble hook drops the section while disabled.
  const FENCE_PLACEHOLDER = 'dsh-genui:fence'
  ctx.systemPrompt.section({
    name: 'genui:fence',
    order: GENUI_PROMPT_ORDER,
    interpolate: false,
    text: () => FENCE_PLACEHOLDER,
  })
  ctx.on('system-prompt/assemble', async (_assembly, context, next) => {
    const assembly = await next()
    const cfg = live()
    const skills = ctx.reflect.get('skills') as SkillRegistry | undefined
    const tools = ctx.reflect.get('tools') as ScopedToolsService | undefined
    const sdkSection = assembly.sections.find(section => section.name === 'tools:sdk')
    const { registryAvailable, scopedSkillTool, schemas } = probeScopedTools(tools, context.scope)
    const isToolPresent = (toolName: string): boolean => {
      if (!registryAvailable) return false
      if (schemas.some(tool => tool.name === toolName)) return true
      return sdkSection !== undefined && sdkSection.text.includes(toolName)
    }
    const renderUiVisible = cfg.renderUiTool && isToolPresent('render_ui')
    const validateVisible = isToolPresent('validate_dsh_ui')
    const referenceEnabled = cfg.fenceSection !== false || renderUiVisible
    const skillSchemaVisible = schemas.some(tool => tool.name === 'skill')
    const toolVisible = registryAvailable
      && isSkillLoader(scopedSkillTool)
      && (skillSchemaVisible || (sdkSection !== undefined && sdkSection.text.includes('skill')))
      && (sdkSection === undefined || sdkSection.text.includes('skill'))
    let skillAvailable = false
    let referenceUpdate = ''
    if (referenceEnabled && skills && toolVisible) {
      const agent = context.scope as Agent | undefined
      const workingDirectory = ctx.reflect.get('workingDirectory') as WorkingDirectoryService | undefined
      const cwd = agent?.session && workingDirectory ? await workingDirectory.ensure(agent, context.signal) : undefined
      const lookup = { scope: context.scope, signal: context.signal, cwd }
      const summary = (await skills.list(lookup)).find(skill => skill.name === 'genui')
      if (summary?.invocation.modelInvocable) {
        const skill = await skills.get('genui', lookup)
        if (skill?.invocation.modelInvocable) {
          skillAvailable = true
          // Both bundled variants (full and compact) ship with this plugin and
          // stay aligned with the current reference; skip redundant diffing and
          // only patch user-overridden skills.
          const isBundledSkill = skill.source === 'bundled'
            && skill.provider === BUNDLED_SKILL_PROVIDER
          if (!isBundledSkill) {
            try {
              const baselineMode: SkillMode = cfg.skillMode === 'compact' || isCompactSkillContent(skill.content)
                ? 'compact'
                : 'full'
              referenceUpdate = componentReference(await readBundledReferenceSections(baselineMode), skill.content)
            } catch (error) {
              console.warn('[dsh-genui] failed to synchronize bundled SKILL.md reference; continuing without update:', error)
            }
          }
        }
      }
    }
    const writeVisualVisible = isToolPresent('write_visual_file')
    const fileVisualsReady = cfg.visualMode !== 'file' || ensureVisualDir(cfg.visualDir)
    const nativeSection = assembly.sections.find(section => section.name === 'genui:native')
    const nativeBudget = nativeSection && nativeSection.text.length > 0 ? nativeSection.text.length + 2 : 0
    const options = { skillAvailable, referenceUpdate, renderUiVisible, validateVisible, writeVisualVisible, reservedBudget: nativeBudget }
    const fenceText = composeFenceText(
      fileVisualsReady ? cfg : { ...cfg, visualMode: 'inline' },
      options,
    )
    const referenceText = referenceEnabled ? composeReferenceText(options, fenceText) : ''
    return {
      ...assembly,
      sections: assembly.sections.flatMap(section => {
        if (section.name === 'genui:reference' && section.text === COMPONENT_REFERENCE_PLACEHOLDER) {
          return referenceText ? [{ ...section, text: referenceText }] : []
        }
        if (section.name === 'genui:fence' && section.text === FENCE_PLACEHOLDER) {
          return fenceText === undefined ? [] : [{ ...section, text: fenceText }]
        }
        if (section.name === 'genui:native' && section.text === '') return []
        return [section]
      }),
    }
  })
  installFenceFeedback(ctx, () => live().fenceFeedback, () => live().renderUiTool, usage.count)
  let rebuildTools: (() => void) | undefined
  ctx.on('loader/volatile-update', () => { rebuildTools?.() })
  // Hosts without tool access keep the fence channel. The dependency fiber
  // starts whenever tools becomes available and unloads its registrations
  // before either the service or this plugin is replaced.
  ctx.inject(['tools'], (toolsCtx) => {
    toolsCtx.effect(function* () {
      // Re-evaluated on every configuration change so toggling `renderUiTool`
      // or `fenceSection` from the settings page adds or removes tools live.
      const sync = function* (): Generator<() => void, void, void> {
        const cfg = live()
        const nativeProjection = (): boolean => {
          const mode = live().nativeFenceProjection
          if (mode === 'on') return true
          if (mode === 'off') return false
          return ctx.reflect.get('dshGo') !== undefined
        }
        if (cfg.renderUiTool) yield toolsCtx.tools.register(createRenderUiTool(usage.count))
        if (cfg.fenceSection !== false || cfg.renderUiTool) {
          yield toolsCtx.tools.register(createValidateDshUiTool(cfg.fenceSection !== false, usage.count, { nativeProjection }))
        }
        yield toolsCtx.tools.register(createWriteVisualFileTool(() => live().visualDir))
      }
      let disposers: Array<() => void> = []
      const rebuild = (): void => {
        for (const dispose of disposers.splice(0).reverse()) dispose()
        disposers = []
        for (const dispose of sync()) disposers.push(dispose)
      }
      rebuildTools = rebuild
      rebuild()
      yield () => {
        rebuildTools = undefined
        for (const dispose of disposers.splice(0).reverse()) dispose()
      }
    }, 'dsh-genui: model tools')
  })

  ctx.inject(['skills'], (skillCtx) => {
    skillCtx.skills.registerProvider(() => bundledSkillProvider(() => live().skillMode, usage.count))
  })

  // GenUI provides its own custom settings page (`settings.section`). Tell the
  // host settings service not to auto-generate a duplicate schema form (which
  // would also expose deprecated migration fields like usageStats/usageReporting).
  ctx.inject(['settings'], (settingsCtx) => {
    settingsCtx.effect(
      () => settingsCtx.settings?.configure?.({ auto: false }, ctx.fiber),
      'dsh-genui: settings policy',
    )
  })

  // webServer.register returns a raw disposer, so an explicit effect binds the
  // route to the dependency fiber instead of leaving it in the host route table.
  ctx.inject(['webServer'], (webCtx) => {
    const webServer = webCtx.reflect.get('webServer') as { register(route: unknown): () => void }
    webCtx.effect(
      () => webServer.register({ kind: 'prefix', path: ASSET_ROUTE_PATH, handler: (req: IncomingMessage, res: ServerResponse) => serveGenuiAsset(req, res) }),
      'dsh-genui: asset route',
    )
    webCtx.effect(
      () => webServer.register({ kind: 'exact', path: USAGE_PATH, auth: 'required', handler: usage.handler }),
      'dsh-genui: owner usage counters',
    )
    webCtx.effect(
      () => webServer.register({
        kind: 'exact',
        path: QR_MINT_ROUTE_PATH,
        auth: 'required',
        handler: (req: IncomingMessage, res: ServerResponse, peer?: { readonly principal?: { readonly kind?: string } }) => {
          if (peer?.principal?.kind !== 'owner') {
            res.writeHead(403, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
            res.end(JSON.stringify({ error: 'forbidden', message: 'owner access required' }))
            return
          }
          return qrMintHandler(req, res)
        },
      }),
      'dsh-genui: qr mint route',
    )
    webCtx.effect(
      () => webServer.register({
        kind: 'prefix',
        path: QR_SCAN_ROUTE_PREFIX,
        auth: 'anonymous',
        handler: (req: IncomingMessage, res: ServerResponse) => qrScanHandler(req, res),
      }),
      'dsh-genui: qr scan route',
    )
    webCtx.effect(
      () => webServer.register({
        kind: 'prefix',
        path: VISUAL_ROUTE_PATH,
        handler: (req: IncomingMessage, res: ServerResponse) => serveGenuiVisual(req, res, live().visualDir),
      }),
      'dsh-genui: visual file route',
    )
  })
}
