/**
 * The dsh-ui fence render pipeline used by the DOM observer and renderer tests.
 * An unrepairable body returns `null` so the stock code block stays visible,
 * with {@link FenceDiagnostic} mounted above it (issue #158).
 */
import { track, firstObservation } from './usage.ts'
import { Fragment, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type Key, type ReactNode } from 'react'
import { CodeBlock } from '@deepseek-ai/dsh-client-ui-primitives'
import { codeBlockLabels } from './primitive-labels.ts'
import { t, useT } from './i18n/index.ts'
import { ErrorBoundary } from './ErrorBoundary.tsx'
import { ExportableGenuiBlock } from './artifact/ExportableGenuiBlock.tsx'
import { fenceStateKey, fingerprint } from './interaction-store.ts'
import { applyPanelOperation, diagnosePanelBudget, getPanelOperationError, subscribePanel, type PanelOperationStatus } from './panel-store.ts'
import type { GenuiSpec } from './spec.ts'
import type { StreamingPartialScanner } from './parse-partial.ts'
import { describeJsonFailure, isCompleteJson, isComponentTail } from '../shared/fence-repair.ts'
import { resolveFence, resolveFenceSpec, type FenceResolution } from '../shared/fence-resolve.ts'
import { prefetchEnginesForSpec } from './asset-prefetch.ts'

/** Settled fence source identity (data shape, host-independent). */
export interface GenuiFenceSource {
  /** Stable structural id, e.g. `['assistant', seq, block, fence]` or `dom:<anchor>:<i>`. */
  readonly id: string
  /** Three-part order: [messageSeq, textBlockIndex, fenceIndex]. */
  readonly order: readonly [number, number, number]
}

/** Context a fence renderer receives beside the raw source and React key. */
export interface GenuiFenceContext {
  readonly streamed?: boolean
  /** Owning session route; absent outside a session-scoped render. */
  readonly sessionId?: string
  /** Stable mount-instance React key; decouples tree lifetime from source.id changes. */
  readonly mountKey?: Key
  /** Present only for settled/interrupted renders with a stable identity. */
  readonly source?: GenuiFenceSource
  /** Optional per-fence incremental streaming scanner for O(N) DOM sweeps. */
  readonly scanner?: StreamingPartialScanner
}

const FENCE_ERROR_STYLE: CSSProperties = {
  margin: '0 0 10px',
  padding: '6px 10px',
  borderRadius: 6,
  background: 'rgba(239, 68, 68, 0.14)',
  border: '1px solid rgba(239, 68, 68, 0.4)',
  color: 'var(--dsw-alias-label-primary, inherit)',
  fontSize: 12,
  lineHeight: 1.55,
  whiteSpace: 'pre-wrap',
}

/** Format chart-specific process errors without maintaining a second validator. */
function formatChartProcessErrors(errors: string[]): string | null {
  const chartErrors = errors.filter(error => /(?:variant is unsupported|kind must be bars, line, or donut|requires data or series|(?:data|series) is required for|(?:\.data|\.series)(?:\[\d+\])?(?:\.(?:data|label|value|color))? must|series is only supported for bars)/.test(error))
  return chartErrors.length === 0 ? null : chartErrors.join('；')
}

/** Return a semantic/schema diagnostic from the unified fence resolution. */
function processSemanticFailure(resolution: FenceResolution): string | null {
  if (resolution.spec !== null || resolution.processed === null) return null
  const chartErrors = formatChartProcessErrors(resolution.processed.errors)
  return chartErrors === null
    ? t('err.fieldValidation', { errors: resolution.processed.errors.join('；') })
    : t('err.chartValidation', { errors: chartErrors })
}

/**
 * Fallback for a ```dsh-ui fence whose body has no finished component yet.
 * Two very different situations land here and they must not be conflated:
 *
 * 1. **Streaming partial** — the reply is still being written and the JSON
 *    simply is not complete. The host marks the streaming message with
 *    `[data-streaming]` on the AssistantMarkdown root, which is an ancestor
 *    of every fence. While that marker is present, a plain code block is the
 *    correct rendering (partial JSON must never look like an error).
 *
 * 2. **Settled defect** — the message is finished but the body still does
 *    not parse as JSON (a malformed fence like a missing `}`) or violates the
 *    native chart contract. This used to fail silently: the fence degraded to
 *    a code block with no hint, and the author had no way to know the UI never
 *    rendered. Once the streaming marker is gone, surface a compact diagnostic
 *    so the defect is visible instead of silent.
 */
/**
 * Explain why a ```dsh-ui body cannot render, as the one-line message both
 * channels show. Returns null when there is nothing to report (the body is
 * renderable, or it is an empty/streaming half).
 *
 * @param raw - the raw fence body.
 * @param options - whether settled-only structural repair may be used.
 * @returns the diagnostic text, or null.
 */
export function describeFenceFailure(raw: string, options: { settled?: boolean } = {}): string | null {
  const resolution = resolveFence(raw, { settled: options.settled ?? true })
  if (resolution.unconsumedText !== undefined) {
    return isComponentTail(resolution.unconsumedText) ? t('err.fenceExtraComponents') : t('err.fenceTrailingContent')
  }
  if (resolution.spec !== null) return null
  const processDiagnostic = processSemanticFailure(resolution)
  if (processDiagnostic !== null) {
    return t('err.fenceKeptAsCode', { diagnostic: processDiagnostic })
  }
  if (raw.trim() === '') return null
  const parseDiagnostic = describeJsonFailure(raw)
  if (parseDiagnostic === null) return null
  return t('err.fenceParse', { diagnostic: parseDiagnostic })
}

/**
 * The visible diagnostic for a settled, unrenderable ```dsh-ui body.
 *
 * The DOM channel renders this above the host's stock code block. A
 * fence that keeps degrading to raw JSON must say why it degraded — the
 * console-only path left the defect invisible (issues #158/#172).
 *
 * @param raw - the raw fence body.
 * @returns the alert strip, or null when the body has nothing to report.
 */
export function FenceDiagnostic({ raw, settled = false }: { raw: string; settled?: boolean }): ReactNode {
  // Subscribe so a language switch re-renders an already-visible diagnostic.
  useT()
  const message = describeFenceFailure(raw, { settled })
  if (message === null) return null
  return <div style={FENCE_ERROR_STYLE} role="alert">{message}</div>
}

function FenceFallback({ raw, fenceKey }: { raw: string; fenceKey: Key }) {
  // Subscribed for the CodeBlock copy labels below.
  useT()
  const ref = useRef<HTMLDivElement | null>(null)
  const [settled, setSettled] = useState(false)
  useLayoutEffect(() => {
    const node = ref.current
    if (node !== null && node.closest('[data-streaming]') === null) setSettled(true)
  })
  const diagnostic = settled ? <FenceDiagnostic raw={raw} /> : null
  return (
    <div ref={ref}>
      {diagnostic}
      <CodeBlock key={fenceKey} {...codeBlockLabels()} code={`${raw}\n`} lang="dsh-ui" />
    </div>
  )
}

/**
 * Keyed publisher for a settled `panel:true` fence: submits ONE panel
 * operation from the host-provided stable source (id + order), in an
 * effect — never inside the render function. StrictMode's duplicate effects
 * are absorbed by the operation map's per-source dedup, so the panel folds
 * and notifies exactly once per source. Renders nothing.
 */
function FencePanelPublisher({ sessionId, sourceId, order, spec, raw }: {
  sessionId: string
  sourceId: string
  order: readonly [number, number, number]
  spec: GenuiSpec
  raw: string
}) {
  const error = useSyncExternalStore(subscribePanel, () => getPanelOperationError(sessionId, sourceId))
  useT()
  useEffect(() => {
    const mode = spec.patch === true ? 'patch' : spec.append === true ? 'append' : 'replace'
    const status: PanelOperationStatus = applyPanelOperation(sessionId, {
      sourceId,
      order,
      mode,
      spec,
    })
    if (status === 'accepted') track(mode === 'patch' ? 'panel.patch' : mode === 'append' ? 'panel.append' : 'panel.replace')
    if (status === 'invalid' || status === 'overflow') track('panel.rejected')
    if (status === 'overflow') diagnosePanelBudget(sessionId, sourceId)
  }, [sessionId, sourceId, order, spec])
  if (error === null) return null
  return <div>
    <div style={FENCE_ERROR_STYLE} role="alert">{t('err.fieldValidation', { errors: error })}</div>
    <CodeBlock {...codeBlockLabels()} code={`${raw}\n`} lang="dsh-ui" />
  </div>
}

/**
 * Resolve a raw fence body to a guarded spec.
 *
 * - Tier-1 repair (quote escape + trailing commas): safe at any time —
 *   adopted only when the whole body parses, so a still-growing streaming
 *   half keeps falling back to the code block, never flashing a banner.
 * - Tier-2 completion (missing quotes/brackets): settled renders only —
 *   `context.source` exists exclusively once the message finished, so
 *   streaming halves are never completed early.
 * - Tier-2 also runs a SHAPE pass before appending closers: it rewrites a
 *   bracket-balanced but grammatically wrong body (a wrapped member key, a
 *   "Tetris" table) — the same settled-only gate, since a half-typed body
 *   must never be reshaped.
 * - Native chart semantics are checked before repair on every candidate so
 *   aliases, empty collections, or line/donut series cannot repair into a
 *   default/blank chart.
 */
export function resolveGenuiSpec(raw: string, context?: GenuiFenceContext): GenuiSpec | null {
  return resolveFenceSpec(raw, { settled: context?.source !== undefined })
}

/** The inline GenuiBlock tree for a resolved non-panel spec. */
function renderInlineFence(key: Key, context: GenuiFenceContext | undefined, spec: GenuiSpec, truncated = false): ReactNode {
  const sessionId = context?.sessionId
  const serializedSpec = JSON.stringify(spec)
  const streaming = context?.source === undefined
  const stateKey = sessionId === undefined || context?.source === undefined
    ? undefined
    : fenceStateKey(sessionId, context.source.id, serializedSpec, spec.stateId)
  const resetKey = `${stateKey ?? ''}:${fingerprint(serializedSpec)}`
  const boundaryKey = context?.mountKey ?? key
  return (
    // Keep the document slot mounted across streaming→settled; GenuiBlock
    // owns durable-state changes, while a session change resets the tree.
    // Repaired specs render SILENTLY: once the UI renders, no amber note
    // tells the user something was wrong — only an unrecoverable body keeps
    // the red diagnostic.
    <ErrorBoundary key={JSON.stringify([sessionId, boundaryKey])} resetKey={resetKey} label={t('err.boundary.fence')}>
      <ExportableGenuiBlock usageSurface="inline" streamed={context?.streamed === true} streaming={streaming} truncated={!streaming && truncated} spec={spec} sessionId={context?.source ? sessionId : undefined} animateEntrance={streaming} stateKey={stateKey} exportEnabled={!streaming} />
    </ErrorBoundary>
  )
}

/**
 * Resolve and render a fence body, returning both the React node and the
 * underlying {@link FenceResolution} so the DOM channel can pass an
 * incremental {@link StreamingPartialScanner} and skip redundant renders when
 * the cached resolution reference is unchanged.
 */
export function renderResolvedFence(
  raw: string,
  key: Key,
  context?: GenuiFenceContext,
  scanner?: StreamingPartialScanner,
): { node: ReactNode | null; resolution: FenceResolution } {
  const settled = context?.source !== undefined
  const resolution = resolveFence(raw, settled || scanner === undefined ? { settled } : { settled, scanner })
  const { spec, processed } = resolution
  const source = context?.source
  const session = context?.sessionId
  if (source && session && firstObservation('fence', () => fenceStateKey(session, source.id, raw))) {
    if (spec === null) {
      track(resolution.unconsumedText !== undefined ? 'fence.trailing' : processed ? 'fence.invalid_spec' : 'fence.invalid_json')
    } else {
      track(spec.panel ? 'fence.panel' : 'fence.inline')
      if (!isCompleteJson(raw)) track('fence.syntax_recovered')
      if (processed && (processed.errors.length || processed.declaredNativeCount > processed.renderedNativeCount)) track('fence.partial')
      if (processed?.warnings.length) track('fence.warning')
    }
  }
  if (spec === null) return { node: null, resolution }
  prefetchEnginesForSpec(spec)
  if (spec.panel === true) {
    // Publish only with a settled stable source — streaming/identity-less
    // renders keep the panel untouched. Appends additionally gate on a
    // complete body (a settled-but-malformed append never merges partial
    // content).
    if (context !== undefined && context.sessionId !== undefined && context.source !== undefined) {
      if ((spec.append === true || spec.patch === true) && !isCompleteJson(raw)) return { node: <Fragment key={key} />, resolution }
      return {
        node: (
          <FencePanelPublisher
            key={key}
            sessionId={context.sessionId}
            sourceId={context.source.id}
            order={context.source.order}
            spec={spec}
            raw={raw}
          />
        ),
        resolution,
      }
    }
    return { node: <Fragment key={key} />, resolution }
  }
  return { node: renderInlineFence(key, context, spec, resolution.truncated === true), resolution }
}

/**
 * The resolved fence render for the DOM channel: `null` when the body is
 * unrepairable (the stock code block stays visible), otherwise the panel
 * publisher (`panel:true`; renders nothing in the flow — mounted as an empty
 * root so the taken-over block is hidden) or the inline GenuiBlock tree.
 * Shared verbatim by both channels.
 */
export function renderResolvedFenceNode(raw: string, key: Key, context?: GenuiFenceContext): ReactNode | null {
  return renderResolvedFence(raw, key, context, context?.scanner).node
}

/**
 * Render a complete fence body for renderer-level tests.
 */
export function renderGenuiFence(raw: string, key: Key, context?: GenuiFenceContext): ReactNode {
  const resolution = resolveFence(raw, { settled: context?.source !== undefined })
  const spec = resolution.spec
  if (spec === null) return <FenceFallback key={key} fenceKey={key} raw={raw} />
  prefetchEnginesForSpec(spec)
  if (spec.panel === true) {
    if (context !== undefined && context.sessionId !== undefined && context.source !== undefined) {
      if ((spec.append === true || spec.patch === true) && !isCompleteJson(raw)) return null
      return (
        <FencePanelPublisher
          key={key}
          sessionId={context.sessionId}
          sourceId={context.source.id}
          order={context.source.order}
          spec={spec}
          raw={raw}
        />
      )
    }
    return null
  }
  return renderInlineFence(key, context, spec, resolution.truncated === true)
}
