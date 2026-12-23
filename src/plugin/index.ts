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

import { USAGE_PATH } from '../shared/usage.ts'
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
import { readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

type WorkingDirectoryService = {
  ensure(agent: Agent, signal?: AbortSignal): Promise<string>
}
import { createRenderUiTool, createValidateDshUiTool } from './tool.ts'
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
  let pathname: string
  try {
    pathname = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname)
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
  try {
    // lib/index.js → ./assets/ = <pkg>/lib/assets/ (the tsdown asset outDir).
    const dir = assetDirectory ?? fileURLToPath(new URL('./assets/', import.meta.url))
    const body = await readFile(join(dir, file))
    const etag = assetEtag(body)
    // The client always asks for `?rev=<bundle rev>`, which changes with every rebuild, so a given URL names
    // one content: cache it for a year. Requests without a rev (older clients, hand-typed URLs) still revalidate
    // cheaply through the ETag, so they can never be served stale.
    const versioned = new URL(req.url ?? '/', 'http://x').searchParams.has('rev')
    const headers = {
      'content-type': 'text/javascript; charset=utf-8',
      'cache-control': versioned ? 'public, max-age=31536000, immutable' : 'no-cache',
      etag,
    }
    if (etagMatches(req.headers['if-none-match'], etag)) {
      res.writeHead(304, headers)
      res.end()
      return
    }
    res.writeHead(200, headers)
    res.end(body)
  } catch {
    // Missing asset (old build) — a loud 404; the client shows its fallback.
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

/** 从 Skill 中提取组件字段和结构说明，供没有 Skill 工具的模型使用。 */
function componentReference(raw: string, loadedSkill?: string): string {
  const nodes = fromMarkdown(raw).children
  const headings = ['组件词汇（只允许这些 type）', '行内富文本（文字类回答的底座）', 'Computed（输入驱动计算）', '地图 ']
  return headings.map(title => {
    const index = nodes.findIndex(node => node.type === 'heading' && node.children[0]?.type === 'text' && node.children[0].value === title)
    if (index < 0) throw new Error(`genui SKILL.md 缺少组件参考章节：${title}`)
    const heading = nodes[index]!
    if (heading.type !== 'heading' || heading.position?.start.offset === undefined) throw new Error(`genui SKILL.md 章节位置无效：${title}`)
    const remaining = nodes.slice(index + 1)
    const nextIndex = remaining.findIndex(node => node.type === 'heading' && node.depth <= heading.depth)
    const section = nextIndex < 0 ? remaining : remaining.slice(0, nextIndex)
    const selected = section.filter(node => node.type !== 'code').flatMap(node => node.type === 'list' ? node.children : [node])
    const source = (node: typeof heading | (typeof selected)[number]) => {
      const start = node.position?.start.offset
      const end = node.position?.end.offset
      if (start === undefined || end === undefined) throw new Error(`genui SKILL.md 章节内容位置无效：${title}`)
      return raw.slice(start, end)
    }
    const missing = selected.map(source).filter(part => loadedSkill === undefined || !loadedSkill.includes(part))
    return missing.length === 0 ? '' : [source(heading), ...missing].join('\n\n')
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
function bundledSkillProvider(skillMode: () => SkillMode = () => DEFAULT_SKILL_MODE): SkillProvider {
  const read = () => {
    const path = bundledSkillPath(skillMode())
    const raw = readFileSync(path, 'utf8')
    const end = raw.indexOf('\n---\n', 4)
    if (!raw.startsWith('---\n') || end < 0) throw new Error('genui SKILL.md has invalid frontmatter')
    const description = frontmatterField(raw.slice(4, end), 'description')
    if (description === undefined) throw new Error('genui SKILL.md frontmatter has no description')
    return { path, raw, end, description }
  }
  return {
    name: BUNDLED_SKILL_PROVIDER,
    list: () => {
      const { path, description } = read()
      return Promise.resolve([{
        name: 'genui',
        description,
        invocation: BUNDLED_SKILL_INVOCATION,
        source: 'bundled',
        provider: BUNDLED_SKILL_PROVIDER,
        path,
        resourceBase: { kind: 'directory', path: dirname(path) },
        rank: BUNDLED_SKILL_RANK,
        locator: path,
      }])
    },
    get: () => {
      const { path, raw, end, description } = read()
      return Promise.resolve({
        name: 'genui',
        description,
        invocation: BUNDLED_SKILL_INVOCATION,
        source: 'bundled',
        provider: BUNDLED_SKILL_PROVIDER,
        path,
        resourceBase: { kind: 'directory', path: dirname(path) },
        content: raw.slice(end + 5),
      })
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
  const usage = createUsage({
    mode: () => live().usageMode,
    origin: () => distribution((ctx.get('profileContext') as { dir?: string } | undefined)?.dir),
    blocked: process.env.DO_NOT_TRACK === '1' || !!process.env.VITEST || /^(1|true)$/i.test(process.env.CI ?? ''),
  })
  ctx.effect(() => () => usage.close(), 'dsh-genui: usage store')
  installDshGoNative(ctx, fenceSectionEnabled, usage.count)
  const qrStore = new QrScanTokenStore(() => live().qrScanTtlMs)
  const qrDeps = {
    store: qrStore,
    publicOrigin: () => live().publicOrigin,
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
  let bundledRaw: string | undefined
  ctx.systemPrompt.section({
    name: 'genui:reference',
    order: ctx.systemPrompt.getSectionOrder('STRUCTURED_OUTPUT'),
    interpolate: false,
    text: () => COMPONENT_REFERENCE_PLACEHOLDER,
  })
  // Always registered so a live switch from `false` to a tier takes effect
  // without remounting; the assemble hook drops the section while disabled.
  const FENCE_PLACEHOLDER = 'dsh-genui:fence'
  ctx.systemPrompt.section({
    name: 'genui:fence',
    order: ctx.systemPrompt.getSectionOrder('STRUCTURED_OUTPUT'),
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
    const skillSchemaVisible = schemas.some(tool => tool.name === 'skill')
    const toolVisible = registryAvailable
      && isSkillLoader(scopedSkillTool)
      && (skillSchemaVisible || (sdkSection !== undefined && sdkSection.text.includes('skill')))
      && (sdkSection === undefined || sdkSection.text.includes('skill'))
    let skillAvailable = false
    let referenceUpdate = ''
    if (skills && toolVisible) {
      const agent = context.scope as Agent | undefined
      const workingDirectory = ctx.reflect.get('workingDirectory') as WorkingDirectoryService | undefined
      const cwd = agent?.session && workingDirectory ? await workingDirectory.ensure(agent, context.signal) : undefined
      const lookup = { scope: context.scope, signal: context.signal, cwd }
      const summary = (await skills.list(lookup)).find(skill => skill.name === 'genui')
      if (summary?.invocation.modelInvocable) {
        const skill = await skills.get('genui', lookup)
        if (skill?.invocation.modelInvocable) {
          skillAvailable = true
          // Compact is a deliberate bundled variant that points back to the full
          // reference on demand. Do not treat its shorter catalog as a stale
          // user skill and re-inject the complete bundled reference every turn.
          const bundledCompact = cfg.skillMode === 'compact'
            && skill.source === 'bundled'
            && skill.provider === BUNDLED_SKILL_PROVIDER
          if (!bundledCompact) {
            referenceUpdate = componentReference(bundledRaw ??= readFileSync(bundledSkillPath(), 'utf8'), skill.content)
          }
        }
      }
    }
    const renderUiVisible = cfg.renderUiTool && isToolPresent('render_ui')
    const validateVisible = isToolPresent('validate_dsh_ui')
    const referenceEnabled = cfg.fenceSection !== false || renderUiVisible
    const options = { skillAvailable, referenceUpdate, renderUiVisible, validateVisible }
    const fenceText = composeFenceText(cfg, options)
    const referenceText = referenceEnabled ? composeReferenceText(options, fenceText) : ''
    return {
      ...assembly,
      sections: assembly.sections.flatMap(section => {
        if (section.name === 'genui:reference' && section.text === COMPONENT_REFERENCE_PLACEHOLDER) return [{ ...section, text: referenceText }]
        if (section.name === 'genui:fence' && section.text === FENCE_PLACEHOLDER) {
          return fenceText === undefined ? [] : [{ ...section, text: fenceText }]
        }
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
      // from the settings page adds or removes the model tool live.
      const sync = function* (): Generator<() => void, void, void> {
        const cfg = live()
        if (cfg.renderUiTool) yield toolsCtx.tools.register(createRenderUiTool(usage.count))
        yield toolsCtx.tools.register(createValidateDshUiTool(cfg.fenceSection !== false, usage.count))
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
    skillCtx.skills.registerProvider(() => bundledSkillProvider(() => live().skillMode))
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
  })
}
