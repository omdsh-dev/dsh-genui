/**
 * The `render_ui` tool: a model-facing channel that renders a GenUI spec as
 * an interactive card in the conversation TOOL ROW (route A of the design
 * doc). The ```dsh-ui fence channel renders inline in the reply; this tool
 * renders in the tool row and rides the harness's result `meta` projection:
 * `presentationMeta` stores the repaired spec, the browser toolview
 * (`src/client/toolview.tsx`) reads it from the result node and renders.
 *
 * Zero runtime harness imports, deliberately: an external plugin's node half
 * must not depend on the harness module graph at runtime (the profile
 * resolves only the plugin package itself). The definition is therefore a
 * plain `ToolDefinition` object — the exact shape `defineTool` returns — with
 * the arguments schema authored as JSON Schema (the harness validates args
 * and output with the same JSON Schema validator defineTool uses). Deep
 * validation, deterministic repair, and resource limits live in the shared
 * guard (`src/client/guard.ts`), which the schema deliberately stays loose
 * enough to reach.
 * @module @changfenhuang/dsh-genui/plugin/tool
 */

import type { CountHost } from '../shared/usage.ts'
import type { ContentBlock } from '@deepseek-ai/dsh-llm'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import type { GenericCallView, GenericResultView, JsonSchemaNode, ToolDefinition } from '@deepseek-ai/dsh-tools'
import {
  isRenderableProcess, processGenuiSpec,
} from '../client/guard.ts'
import type { GenuiProcessResult } from '../client/guard.ts'
import { completeFenceJson, repairFenceJson, stripOuterMarkdownFence, type FenceJsonRepair } from '../shared/fence-repair.ts'
import { bracketDiagnostic, COMMON_CAUSES, droppedNodeFailure, trailingContentGuidance } from './genui-diagnostic.ts'
import { collectInlineContentWarnings } from './inline-content-diagnostic.ts'
import { collectEfficiencyWarnings } from './efficiency-diagnostic.ts'
import type { GenuiSpec } from '../client/spec.ts'
import { compileDshGoView, countNativeDegradations } from './dsh-go-view.ts'
import { compileDualNativeFence } from './dsh-go-compiler.ts'
import type { DualNativeFenceResult } from './dsh-go-compiler.ts'

/**
 * Arguments schema: an open `spec` slot. The schema must NOT reject anything
 * the guard could repair — the model's component trees are imperfect by
 * nature, and the guard heals them; argument validation would only strand
 * them. `additionalProperties: false` keeps the call shape honest.
 *
 * `spec` IS typed `object` on purpose: the guard can only repair plain
 * records (a serialized JSON string, array, or scalar root is unusable), so
 * argument validation rejecting non-objects loses nothing repairable — and
 * it stops the model from double-encoding the tree as a string (observed
 * twice in the wild), failing fast with a clear schema error instead.
 */
const RENDER_UI_PARAMETERS: Record<string, unknown> = {
  type: 'object',
  properties: {
    spec: {
      type: 'object',
      description: [
      'Render a GenUI spec in the tool row. Follow the current usage preference in the system prompt and the user request.',
      'Use the component vocabulary and fields in the genui skill or system prompt reference.',
      'Deep-validated and repaired by the renderer. Pass the spec as a JSON OBJECT — never as a serialized JSON string (a string fails argument validation).',
    ].join(' '),
      // Structural hints for the tool-call bridge. A bare `object` here was
      // observed to make some bridge layers stringify the whole spec into an
      // OpenAI-style `{ arguments: "<JSON>" }` wrapper (and to corrupt long
      // specs mid-stream). Declaring the known top-level fields gives the
      // bridge a concrete shape to serialize directly, while the schema stays
      // deliberately open (unknown keys tolerated, `items` elements are free
      // objects) so the guard — not the schema — remains the repair authority.
      properties: {
        title: { type: 'string', description: 'Short title shown as the card banner.' },
        gap: { type: 'number', description: 'Vertical gap between root items in px.' },
        panel: { type: 'boolean', description: 'Panel-only: renders into the session panel dock instead of the message flow.' },
        items: {
          type: 'array',
          description: 'Root component list (white-listed vocabulary).',
          items: { type: 'object' },
        },
      },
    },
  },
  required: ['spec'],
  additionalProperties: false,
}

/** The tool's canonical value is a short model-facing summary string. */
const RENDER_UI_OUTPUT_SCHEMA: JsonSchemaNode = { type: 'string', description: 'One-line human-readable render summary for the model.' }

type ParsedRenderInput =
  | { readonly kind: 'value'; readonly value: unknown }
  | { readonly kind: 'unconsumed'; readonly raw: string; readonly unconsumedText: string }
  | { readonly kind: 'invalid_json'; readonly raw: string; readonly detail: string }

/**
 * Read the `spec` argument defensively (presenters run on replayed args).
 *
 * The harness tool-call bridge has been observed to deliver arguments in
 * shapes other than the authored `{ spec: <object> }`:
 * - `{ spec: "<JSON string>" }` — spec serialized to text;
 * - `{ arguments: "<JSON string>" }` / `{ arguments: <object> }` — a
 *   double-encoded wrapper from the SDK tool-call bridge (seen live in the
 *   web GUI: small specs arrived wrapped this way, large specs arrived with
 *   their JSON corrupted mid-stream);
 * - a bare JSON string (double-encoded root).
 * Each shape is unwrapped here so the guard can repair the actual tree.
 */
function resolveRenderInput(args: unknown, logFailure = false): ParsedRenderInput {
  if (typeof args === 'string') {
    return parseSpecJson(args, 'bare-string', logFailure)
  }
  if (typeof args !== 'object' || args === null) return { kind: 'value', value: undefined }
  const record = args as Record<string, unknown>
  if ('spec' in record) {
    const s = record.spec
    if (typeof s === 'string') return parseSpecJson(s, 'spec-string', logFailure)
    return unwrapSpec(s, 'spec', logFailure)
  }
  if ('arguments' in record) {
    const a = record.arguments
    if (typeof a === 'string') return parseSpecJson(a, 'arguments-string', logFailure)
    if (typeof a === 'object' && a !== null) return unwrapSpec(a, 'arguments', logFailure)
  }
  return { kind: 'value', value: undefined }
}

function specOf(args: unknown): unknown {
  const resolved = resolveRenderInput(args, false)
  return resolved.kind === 'value' ? resolved.value : undefined
}

/**
 * Peel nested `{ spec: ... }` wrapper layers. Observed bridge shapes nest the
 * authored `spec` object one or more levels deep (e.g. the serialized text
 * inside `{ arguments: "..." }` is itself `{ spec: { title, gap, items } }`),
 * so unwrapping stops only at a value that carries no `spec` key.
 */
function unwrapSpec(value: unknown, shape: string, logFailure = false): ParsedRenderInput {
  if (typeof value === 'object' && value !== null) {
    const record = value as Record<string, unknown>
    if ('spec' in record) {
      const s = record.spec
      if (typeof s === 'string') return parseSpecJson(s, `${shape}/spec-string`, logFailure)
      return unwrapSpec(s, `${shape}/spec`, logFailure)
    }
  }
  return { kind: 'value', value }
}

/** Try to decode a serialized spec (stripping outer Markdown fences and applying completeFenceJson when lossless). */
function parseSpecJson(raw: string, shape: string, logFailure = false): ParsedRenderInput {
  const candidate = stripOuterMarkdownFence(raw)
  try {
    return unwrapSpec(JSON.parse(candidate), shape, logFailure)
  } catch (error: unknown) {
    const detail = error instanceof Error ? error.message : String(error)
    const repaired = completeFenceJson(candidate)
    if (repaired?.unconsumedText !== undefined) {
      if (logFailure) {
        const pos = /position (\d+)/.exec(detail)?.[1] ?? '?'
        console.error(`[genui-tool] spec wrapped as ${shape} has unconsumed trailing content (${raw.length} bytes, error at ${pos})`)
      }
      return { kind: 'unconsumed', raw: candidate, unconsumedText: repaired.unconsumedText }
    }
    if (repaired !== null) {
      try {
        const reparsed = JSON.parse(repaired.text) as unknown
        const unwrapped = unwrapSpec(reparsed, shape, logFailure)
        const isEmptyCompletedShell = unwrapped.kind === 'value'
          && typeof unwrapped.value === 'object'
          && unwrapped.value !== null
          && !Array.isArray(unwrapped.value)
          && Array.isArray((unwrapped.value as Record<string, unknown>).items)
          && ((unwrapped.value as Record<string, unknown>).items as unknown[]).length === 0
          && repairFenceJson(candidate) === null
        if (!isEmptyCompletedShell) return unwrapped
      } catch {
        // Fall through to invalid_json diagnostic.
      }
    }
    if (logFailure) {
      const pos = /position (\d+)/.exec(detail)?.[1] ?? '?'
      console.error(`[genui-tool] spec wrapped as ${shape} but its JSON is broken (${raw.length} bytes, error at ${pos}); cannot recover — bytes lost in transit`)
    }
    return { kind: 'invalid_json', raw: candidate, detail }
  }
}

/** Process a raw tool value once for all render-time decisions. */
function processRenderableValue(value: unknown): GenuiProcessResult {
  return processGenuiSpec(value)
}

type ProtocolHeader = '[genui-validation]' | '[genui-render]'
type FixNextAction = 'fix_and_revalidate' | 'fix_and_retry'

/** Wrap model-facing protocol fields in a stable GenUI envelope. */
function formatProtocol(header: ProtocolHeader, lines: readonly string[]): string {
  return [header, ...lines, 'reply_language=conversation'].join('\n')
}

/** Wrap model-facing validation fields in the stable GenUI protocol envelope. */
function validationProtocol(lines: readonly string[]): string {
  return formatProtocol('[genui-validation]', lines)
}

/** Render process diagnostics as stable model-facing warning fields. */
function formatProcessWarnings(processed: GenuiProcessResult): string[] {
  return processed.warnings.map(warning => {
    if (warning.kind === 'alias' && warning.canonical !== undefined) {
      const separator = warning.path.lastIndexOf('.')
      const canonicalPath = `${separator < 0 ? '' : warning.path.slice(0, separator + 1)}${warning.canonical}`
      return warning.message.includes('ignored')
        ? `warning=alias_ignored path=${warning.path} canonical=${canonicalPath}`
        : `warning=alias_normalized path=${warning.path} canonical=${canonicalPath}`
    }
    if (warning.kind === 'unknown-field') {
      return `warning=unknown_field path=${JSON.stringify(warning.path)} detail=${JSON.stringify(warning.message)}`
    }
    if (warning.kind === 'truncated') {
      return `warning=policy_truncated path=${JSON.stringify(warning.path)} detail=${JSON.stringify(warning.message)}`
    }
    return `warning=process detail=${JSON.stringify(warning.message)}`
  })
}

/** 将行内字段的块级 Markdown 诊断写入稳定的验证协议。 */
function formatInlineContentWarnings(spec: GenuiSpec): string[] {
  return collectInlineContentWarnings(spec).map(warning =>
    `warning=block_markdown path=${warning.path} kind=${warning.kind} replacement=${warning.replacement}`)
}

/** 将轻量呈现效率提醒写入验证协议（非阻断，不影响 status 或 next）。 */
function formatEfficiencyWarnings(spec: GenuiSpec): string[] {
  return collectEfficiencyWarnings(spec).map(warning =>
    `warning=efficiency kind=${warning.kind} path=${warning.path} detail=${JSON.stringify(warning.detail)}`)
}

/** Format chart-specific process errors while keeping other schema errors generic. */
function formatProcessFailure(
  processed: GenuiProcessResult,
  extraLines: readonly string[] = [],
  header: ProtocolHeader = '[genui-validation]',
  nextAction: FixNextAction = 'fix_and_revalidate',
): string | undefined {
  const chartErrors = processed.errors.filter(error => /(?:variant is unsupported|kind must be bars, line, or donut|requires data or series|(?:data|series) is required for|(?:\.data|\.series)(?:\[\d+\])?(?:\.(?:data|label|value|color))? must|series is only supported for bars)/.test(error))
  return chartErrors.length === 0 ? undefined : formatProtocol(header, [
    'status=invalid',
    'error=invalid_chart_fields',
    ...chartErrors.map(error => `diagnostic=${JSON.stringify(error)}`),
    ...extraLines,
    `next=${nextAction}`,
  ])
}

/** Format non-blocking native projection diagnostics for validate_dsh_ui output. */
function formatNativeNoticeLines(result: DualNativeFenceResult): string[] {
  const details = [...new Set(result.degradations.map(d => d.componentType ?? d.reason ?? d.kind))]
  const detailSuffix = details.length > 0 ? ` components=${details.join(',')}` : ''
  if (result.dual === null && result.skipReason !== undefined) {
    if (result.skipReason === 'panel_or_append') return []
    return [`native_notice=fence_skipped reason=${result.skipReason}${detailSuffix}`]
  }
  if (result.degradations.length > 0) {
    return [`native_notice=degraded${detailSuffix}`]
  }
  return []
}

/** Format schema / dropped-node failures consistently across render_ui and validate_dsh_ui. */
function formatInvalidSpec(
  processed: GenuiProcessResult,
  parsed: unknown,
  extraLines: readonly string[],
  header: ProtocolHeader,
  nextAction: FixNextAction,
): string {
  const chartFailure = formatProcessFailure(processed, extraLines, header, nextAction)
  if (chartFailure !== undefined) return chartFailure
  const dropped = droppedNodeFailure(processed, parsed)
  if (dropped !== undefined) {
    return formatProtocol(header, ['status=invalid', ...dropped, ...extraLines, `next=${nextAction}`])
  }
  return formatProtocol(header, [
    'status=invalid',
    'error=invalid_spec',
    ...(processed.errors.length === 0
      ? ['required=items', 'node_types=whitelist']
      : processed.errors.map(error => `diagnostic=${JSON.stringify(error)}`)),
    ...extraLines,
    `next=${nextAction}`,
  ])
}

/** Deep structural JSON equality (ignoring explicit undefined properties). */
function deepEqualJson(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  if (typeof a !== typeof b || a === null || b === null) return false
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false
    for (let i = 0; i < a.length; i++) {
      if (!deepEqualJson(a[i], b[i])) return false
    }
    return true
  }
  if (typeof a === 'object' && typeof b === 'object') {
    const recA = a as Record<string, unknown>
    const recB = b as Record<string, unknown>
    const keysA = Object.keys(recA).filter(k => recA[k] !== undefined)
    const keysB = Object.keys(recB).filter(k => recB[k] !== undefined)
    if (keysA.length !== keysB.length) return false
    for (const key of keysA) {
      if (!Object.hasOwn(recB, key) || !deepEqualJson(recA[key], recB[key])) return false
    }
    return true
  }
  return false
}

/** Tool-call title shared by the pending and completed presentations. */
function cardTitle(args: unknown): string | undefined {
  const processed = processRenderableValue(specOf(args))
  if (!isRenderableProcess(processed) || processed.spec === null) return undefined
  return `渲染 UI：${processed.spec.title ?? '未命名'}`
}

// A malformed outer arguments object fails in the provider, before either
// tool runs. Keep the guidance visible without the fence prompt (#482).
const SPEC_SIZE_GUIDANCE = ' Keep table cells short. Put long explanations in prose and split large independent sections into separate calls. Keep linked controls together.'

/**
 * Build the render_ui tool definition. Registered by the plugin node half;
 * `ctx.tools.register` consumes it exactly like a `defineTool` result.
 */
export function createRenderUiTool(count?: CountHost): ToolDefinition {
  return {
    name: 'render_ui',
    description:
      'Render an interactive UI card in the conversation tool row by passing a GenUI spec (a white-listed component tree; see the genui skill or the system prompt reference). '
      + 'Use it for a standalone UI in the tool result; use a dsh-ui fence for inline reply content, or panel:true for the session panel. Both channels preserve interaction state; choose by placement. Follow the current usage preference and user request. '
      + 'The card is interactive client-side (tabs, buttons, inputs, switches); components carrying an "action" field send [genui-action] back to you when the user interacts, and you should re-render the updated UI.'
      + SPEC_SIZE_GUIDANCE,
    parameters: RENDER_UI_PARAMETERS,
    output: {
      schema: RENDER_UI_OUTPUT_SCHEMA,
      render(_args: unknown, value: JsonValue): ContentBlock[] {
        return [{ type: 'text', text: String(value) }]
      },
      presentationMeta(args: unknown): JsonValue {
        // The browser toolview reads the repaired spec from result meta. The
        // spec is JSON-safe by construction (only string/number/boolean/array
        // fields after repair), so the widening cast is lossless.
        const processed = processRenderableValue(specOf(args))
        if (!isRenderableProcess(processed) || processed.spec === null) return null
        const native = compileDshGoView(processed.spec)
        // Keep the original root fields for existing web clients and replay.
        // dsh-go reads only the namespaced, read-only native projection.
        return (native.view === null ? processed.spec : {
          ...processed.spec, 'dsh-go/view': native.view,
        }) as unknown as JsonValue
      },
    },
    async execute(args: unknown): Promise<JsonValue> {
      const resolved = resolveRenderInput(args, true)
      if (resolved.kind === 'unconsumed') {
        count?.('render_ui.invalid')
        return formatProtocol('[genui-render]', [
          'status=invalid',
          'error=unconsumed_content',
          ...bracketDiagnostic(resolved.raw),
          ...trailingContentGuidance(resolved.unconsumedText),
          'next=fix_and_retry',
        ])
      }
      if (resolved.kind === 'invalid_json') {
        count?.('render_ui.invalid')
        return formatProtocol('[genui-render]', [
          'status=invalid',
          'error=invalid_json',
          `detail=${JSON.stringify(resolved.detail)}`,
          ...bracketDiagnostic(resolved.raw),
          'repair=failed',
          COMMON_CAUSES,
          'next=fix_and_retry',
        ])
      }
      const processed = processRenderableValue(resolved.value)
      if (processed.spec === null || !isRenderableProcess(processed)) {
        count?.('render_ui.invalid')
        return formatInvalidSpec(processed, resolved.value, [], '[genui-render]', 'fix_and_retry')
      }
      count?.('render_ui.valid')
      const spec = processed.spec
      const native = compileDshGoView(spec)
      countNativeDegradations(native.degradations, count)
      if (native.degradations.length > 0) count?.('native.degraded')
      if (native.view === null && !spec.panel && !spec.append) count?.('native.tool_null')
      const warnings = [
        ...formatProcessWarnings(processed),
        ...formatInlineContentWarnings(spec),
        ...formatEfficiencyWarnings(spec),
      ]
      return [
        '[genui-render]',
        'status=rendered',
        ...(spec.title === undefined ? [] : [`title=${JSON.stringify(spec.title)}`]),
        `rendered=${processed.renderedCount}`,
        'action_feedback=[genui-action]',
        ...warnings,
        'reply_language=conversation',
      ].join('\n')
    },
    presentCall(args: unknown): GenericCallView | undefined {
      const title = cardTitle(args)
      return title === undefined ? undefined : { card: 'generic', title, kind: 'other' }
    },
    presentResult(args: unknown): GenericResultView | undefined {
      const title = cardTitle(args)
      return title === undefined ? undefined : { card: 'generic', title }
    },
  }
}

/**
 * The `validate_dsh_ui` tool: a model-facing pre-flight check for the
 * ```dsh-ui fence channel. The model calls it with the JSON text it is about
 * to put inside a fence; it reports whether the body parses as a valid GenUI
 * spec, and when it does not, WHERE it breaks and WHAT is likely wrong
 * (bracket counts, common typo classes) so the model can fix and re-validate
 * before emitting — turning "render a red banner after the fact" into
 * "verify before you send". Purely local: no LLM, no network, no DOM.
 */
const VALIDATE_DESCRIPTION =
  'Validate the JSON body of a ```dsh-ui fence BEFORE emitting it — use for non-trivial specs (≥3 nodes or containing a table); skip for trivial ones (≤2 nodes). '
  + 'Pass the exact JSON text you are about to put inside the fence as the "spec" argument (a string). '
  + 'Returns a [genui-validation] protocol block with status, diagnostics, next action, and reply_language=conversation. '
  + 'When invalid JSON is repairable, repaired_json contains the normalized fixed body; emit it only with next=emit_repaired_fence. '
  + 'With next=emit_fence: if emit=original_spec is returned, emit your original checked JSON directly; if native_fence_json or validated_json is returned, MUST copy it verbatim into the fence without re-authoring. '
  + 'A warning=unknown_field is non-blocking (the field was stripped from the returned JSON). '
  + 'A warning=block_markdown requires the indicated replacement node and another validation call. '
  + 'When native_fence_json is returned, emit that exact JSON: it keeps the web items and adds the existing dsh-go native projection. Native [dsh-ui reply] messages carry visible choices, not hidden action payloads.'

const VALIDATE_PARAMETERS: Record<string, unknown> = {
  type: 'object',
  properties: {
    spec: {
      type: 'string',
      description: 'The exact JSON text of the dsh-ui fence body to validate.',
    },
  },
  required: ['spec'],
  additionalProperties: false,
}

const VALIDATE_SPEC_PARAMETERS: Record<string, unknown> = {
  type: 'object',
  properties: {
    spec: {
      type: 'string',
      description: 'The exact JSON text of the GenUI spec to validate.',
    },
  },
  required: ['spec'],
  additionalProperties: false,
}

/** Read the fence-body text from the call args (string preferred, object serialized defensively). */
function fenceTextOf(args: unknown): string | null {
  if (typeof args === 'string') return stripOuterMarkdownFence(args)
  if (typeof args !== 'object' || args === null) return null
  const record = args as Record<string, unknown>
  const s = 'spec' in record ? record.spec : 'arguments' in record ? record.arguments : undefined
  if (typeof s === 'string') return stripOuterMarkdownFence(s)
  if (typeof s === 'object' && s !== null) return JSON.stringify(s)
  return null
}

/** Options controlling validate_dsh_ui behavior. */
export interface ValidateDshUiOptions {
  /** Whether to compute and attach dsh-go `native_fence_json` dual projections (defaults to false). */
  readonly nativeProjection?: boolean | (() => boolean)
}

/** 统一处理直接解析或语法修复后的规格校验与诊断输出。 */
function validateParsedSpec(
  parsed: unknown,
  fenceEnabled: boolean,
  nativeProjection: boolean,
  count?: CountHost,
  repairContext?: { raw: string; detail: string; repaired: FenceJsonRepair },
): string {
  const processed = processRenderableValue(parsed)
  const repairLines = repairContext === undefined
    ? []
    : [...bracketDiagnostic(repairContext.raw), 'repair=applied', `repair_count=${repairContext.repaired.repairs}`]
  const rawRepairedBlock = repairContext === undefined
    ? ''
    : `\nrepaired_json:\n\`\`\`\n${repairContext.repaired.text}\n\`\`\``

  if (processed.spec === null || processed.errors.length > 0) {
    count?.('validate.invalid')
    return `${formatInvalidSpec(processed, parsed, repairLines, '[genui-validation]', 'fix_and_revalidate')}${rawRepairedBlock}`
  }

  const warnings = [...formatProcessWarnings(processed), ...formatEfficiencyWarnings(processed.spec)]
  const inlineWarnings = formatInlineContentWarnings(processed.spec)
  const requiresCorrection = inlineWarnings.length > 0
  const nativeResult = !requiresCorrection && nativeProjection ? compileDualNativeFence(processed.spec) : null
  if (nativeResult !== null) {
    countNativeDegradations(nativeResult.degradations, count)
    if (nativeResult.degradations.length > 0) count?.('native.degraded')
    if (nativeResult.dual === null && nativeResult.skipReason !== undefined && nativeResult.skipReason !== 'panel_or_append') {
      count?.('native.fence_skipped')
    }
  }
  const nativeNotices = nativeResult === null ? [] : formatNativeNoticeLines(nativeResult)
  const native = nativeResult?.dual ?? null
  if (repairContext !== undefined) {
    count?.('validate.repaired')
    const normalizedRepaired = JSON.stringify(native ?? processed.spec)
    return `${validationProtocol([
      'status=invalid',
      'error=invalid_json',
      `detail=${JSON.stringify(repairContext.detail)}`,
      ...bracketDiagnostic(repairContext.raw),
      ...warnings,
      ...inlineWarnings,
      ...nativeNotices,
      'repair=applied',
      `repair_count=${repairContext.repaired.repairs}`,
      requiresCorrection ? 'next=fix_and_revalidate' : 'next=emit_repaired_fence',
    ])}\nrepaired_json:\n\`\`\`\n${normalizedRepaired}\n\`\`\``
  }

  count?.(requiresCorrection ? 'validate.warning' : 'validate.valid')
  const unchanged = processed.warnings.length === 0 && deepEqualJson(parsed, processed.spec)
  const emitOriginal = !requiresCorrection && native === null && fenceEnabled && unchanged
  const verdict = validationProtocol([
    'status=valid',
    `rendered=${processed.renderedCount}`,
    ...warnings,
    ...inlineWarnings,
    ...nativeNotices,
    requiresCorrection ? 'next=fix_and_revalidate' : 'next=emit_fence',
    ...(emitOriginal ? ['emit=original_spec'] : []),
  ])
  if (native !== null) return `${verdict}\nnative_fence_json:\n\`\`\`\n${JSON.stringify(native)}\n\`\`\``
  if (!requiresCorrection && fenceEnabled && !unchanged) {
    return `${verdict}\nvalidated_json:\n\`\`\`\n${JSON.stringify(processed.spec)}\n\`\`\``
  }
  return verdict
}

/** Build the validate_dsh_ui tool definition (registered alongside render_ui). */
export function createValidateDshUiTool(
  fenceEnabled = true,
  count?: CountHost,
  options?: ValidateDshUiOptions,
): ToolDefinition {
  const isNativeProjectionEnabled = (): boolean => {
    const flag = options?.nativeProjection
    return typeof flag === 'function' ? flag() : flag ?? false
  }
  return {
    name: 'validate_dsh_ui',
    description: (fenceEnabled ? VALIDATE_DESCRIPTION : 'Validate a GenUI spec and return diagnostics and repair suggestions. Fix block_markdown warnings and invalid fields, then validate again.') + SPEC_SIZE_GUIDANCE,
    parameters: fenceEnabled ? VALIDATE_PARAMETERS : VALIDATE_SPEC_PARAMETERS,
    output: {
      schema: { type: 'string', description: 'Validation verdict for the model.' },
      render(_args: unknown, value: JsonValue): ContentBlock[] {
        return [{ type: 'text', text: String(value) }]
      },
    },
    async execute(args: unknown): Promise<JsonValue> {
      const raw = fenceTextOf(args)
      const invalid = (verdict: string) => {
        count?.('validate.invalid')
        return verdict
      }
      if (raw === null || raw.trim() === '') {
        return invalid(validationProtocol(['status=invalid', 'error=missing_spec', 'next=provide_spec']))
      }
      const nativeProjection = isNativeProjectionEnabled()
      let parsed: unknown
      try {
        parsed = JSON.parse(raw)
      } catch (error: unknown) {
        const detail = error instanceof Error ? error.message : String(error)
        // Pre-emission, both repair tiers are safe (no streaming half exists
        // in a validation call). When the repair succeeds, hand the model the
        // FIXED JSON instead of asking it to re-author the fix — re-writing
        // the whole fence by hand is where the next typo comes from.
        const repaired = completeFenceJson(raw)
        if (repaired?.unconsumedText !== undefined) {
          return invalid(validationProtocol([
            'status=invalid', 'error=unconsumed_content', ...bracketDiagnostic(raw),
            ...trailingContentGuidance(repaired.unconsumedText), 'next=fix_and_revalidate',
          ]))
        }
        if (repaired !== null) {
          const repairedValue = JSON.parse(repaired.text) as unknown
          return validateParsedSpec(repairedValue, fenceEnabled, nativeProjection, count, { raw, detail, repaired })
        }
        return invalid(validationProtocol([
          'status=invalid',
          'error=invalid_json',
          `detail=${JSON.stringify(detail)}`,
          ...bracketDiagnostic(raw),
          'repair=failed',
          COMMON_CAUSES,
          'next=fix_and_revalidate',
        ]))
      }
      return validateParsedSpec(parsed, fenceEnabled, nativeProjection, count)
    },
    presentCall(): GenericCallView | undefined {
      return { card: 'generic', title: '验证 dsh-ui 围栏', kind: 'other' }
    },
    presentResult(): GenericResultView | undefined {
      return { card: 'generic', title: '验证 dsh-ui 围栏' }
    },
  }
}
