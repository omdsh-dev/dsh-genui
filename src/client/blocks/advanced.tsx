import { useCardResult } from '../card-result.ts'
/**
 * Advanced family: callout/steps/keyvalue, plot/diff/json/code, tabs and
 * accordion containers (recursing through renderNode), copy, mermaid,
 * scene3d, timeline, file-tree, quiz, breadcrumb.
 * @module @changfenhuang/dsh-genui/client/blocks/advanced
 */
import { memo, useCallback, useContext, useEffect, useId, useMemo, useRef, useState, type CSSProperties, type MouseEvent, type ReactNode } from 'react'
import { CodeBlock, DiffBlock, JsonTree } from '../primitive-adapter.ts'
import { writeCopyText } from '../clipboard.ts'
import { renderInline } from '../inline.ts'
import css from '../GenuiBlock.module.css'
import zoomCss from './mermaid-zoom.module.css'
import { MermaidZoomDialog } from './mermaid-zoom.tsx'
import { exportSvgElementAsPng, exportSvgElementAsSvg } from './chart-export.ts'
import { QuizSummaryContext } from '../quiz-summary-context.ts'
import { useFileLinkOpen } from '../file-link-context.tsx'
import { GENUI_LIMITS } from '../genui-runtime/index.ts'
import { renderMermaid } from '../mermaid-lazy.ts'
import { ErrorNotice } from '../ErrorNotice.tsx'
import { subscribeGenuiBaseUrl } from '../base-url.ts'
import { TabStrip } from '../TabStrip.tsx'
import { PlotBlock } from '../PlotBlock.tsx'
import { collectPlotParams, plotParamFieldKey } from '../plot-params.ts'
import { renderNode } from './render-node.tsx'
import { codeBlockLabels, diffBlockLabels, jsonTreeLabels } from '../primitive-labels.ts'
import { useT } from '../i18n/index.ts'
import { track } from '../usage.ts'
import { useMermaidSizeConfig } from '../mermaid-config.ts'
import { CopyPreviewContext } from '../copy-preview-state.ts'
import { StatusAnnouncer, ViewportControls, useViewportKeyboard } from '../a11y/index.ts'
import type { Scene3DHandle } from '../scene3d-core.ts'
import type { AnswersState, GenuiBlockProps } from './state.ts'
import type {
  GenuiAccordion, GenuiBreadcrumb, GenuiCallout, GenuiCode, GenuiCopy, GenuiDiff, GenuiFileTree, GenuiFileTreeNode,
  GenuiJson, GenuiKeyValue, GenuiMermaid, GenuiPlot, GenuiQuiz, GenuiScene3D, GenuiSteps, GenuiTabs, GenuiTimeline,
} from '../spec.ts'

const CALLOUT_TONES: Record<string, string> = {
  info: css.calloutInfo!, success: css.calloutSuccess!, warning: css.calloutWarning!, error: css.calloutError!,
}

/** Callout: a tinted notice box with an optional heading. */
export const CalloutNode = memo(function CalloutNode({ node }: { node: GenuiCallout }) {
  const tone = node.tone ?? 'info'
  const toneClass = CALLOUT_TONES[tone] ?? css.calloutInfo
  return (
    <div className={`${css.callout} ${toneClass}`} data-genui-callout>
      {node.title !== undefined && <div className={css.calloutTitle}>{renderInline(node.title)}</div>}
      <div className={css.calloutBody}>{renderInline(node.content)}</div>
    </div>
  )
})

/** Steps: a vertical progress checklist with an optional current index. */
export const StepsNode = memo(function StepsNode({ steps }: { steps: GenuiSteps }) {
  const list = steps.steps.slice(0, GENUI_LIMITS.maxSteps)
  const current = steps.current
  return (
    <ol className={css.steps}>
      {list.map((step, i) => {
        const done = current !== undefined && i < current
        const active = i === current
        return (
          <li key={i} className={`${css.step} ${done ? css.stepDone : ''} ${active ? css.stepActive : ''}`}>
            <span className={css.stepMarker}>{done ? '✓' : String(i + 1)}</span>
            <span className={css.stepContent}>
              <span className={css.stepTitle}>{renderInline(step.title)}</span>
              {step.desc !== undefined && <span className={css.stepDesc}>{renderInline(step.desc)}</span>}
            </span>
          </li>
        )
      })}
    </ol>
  )
})

/** KeyValue: a definition list for configs and metadata. */
export const KeyValueNode = memo(function KeyValueNode({ node }: { node: GenuiKeyValue }) {
  const pairs = node.pairs.slice(0, GENUI_LIMITS.maxKeyValuePairs)
  return (
    <dl className={css.keyvalue}>
      {pairs.map((pair, i) => (
        <div key={i} className={css.kvRow}>
          <dt className={css.kvKey}>{renderInline(pair.key)}</dt>
          <dd className={css.kvValue}>{renderInline(pair.value)}</dd>
        </div>
      ))}
    </dl>
  )
})

/** Plot: SVG function plot over the SafeMath evaluator. The series mapping
 * is memoized on the stable spec node and only this plot's persisted parameter
 * values are forwarded, so unrelated sibling-state changes still skip re-renders. */
export const PlotNode = memo(function PlotNode({ plot, answers, path = 'items[0]' }: {
  plot: GenuiPlot
  answers?: AnswersState | undefined
  path?: string | undefined
}) {
  const series = useMemo(
    () => plot.series.slice(0, GENUI_LIMITS.maxPlotSeries)
      .map(s => ({
        expr: s.expr,
        label: s.label,
        color: s.color,
        kind: s.kind,
        params: s.params?.map(p => ({
          ...p,
          value: typeof p.value === 'number' && Number.isFinite(p.value) ? p.value : 0,
        })),
      })),
    [plot],
  )
  const descriptors = useMemo(() => collectPlotParams(plot, path), [plot, path])
  const fields = answers?.fields
  const persistedSignature = descriptors.map(d => {
    const raw = fields !== undefined && Object.hasOwn(fields, d.key) ? fields[d.key] : undefined
    return `${d.seriesIndex}:${d.paramName}=${raw ?? ''}`
  }).join('|')
  const persistedParams = useMemo(() => {
    if (fields === undefined) return undefined
    const map: Record<string, number> = {}
    for (const d of descriptors) {
      if (!Object.hasOwn(fields, d.key)) continue
      const raw = fields[d.key]
      if (raw === undefined || raw.trim() === '') continue
      const parsed = Number(raw)
      if (Number.isFinite(parsed)) map[`${d.seriesIndex}:${d.paramName}`] = parsed
    }
    return map
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [persistedSignature, descriptors, fields !== undefined])

  const setField = answers?.setField
  const onParamChange = useCallback((seriesIndex: number, paramName: string, value: number) => {
    setField?.(plotParamFieldKey(path, seriesIndex, paramName), String(value))
  }, [path, setField])
  const onParamClear = useCallback((seriesIndex: number, paramName: string) => {
    setField?.(plotParamFieldKey(path, seriesIndex, paramName), '')
  }, [path, setField])
  const onParamsReset = useCallback(() => {
    if (setField === undefined) return
    for (const d of descriptors) {
      setField(d.key, '')
    }
  }, [descriptors, setField])

  return (
    <PlotBlock
      series={series}
      xMin={plot.xMin} xMax={plot.xMax} yMin={plot.yMin} yMax={plot.yMax} title={plot.title}
      persistedParams={persistedParams}
      onParamChange={setField !== undefined ? onParamChange : undefined}
      onParamClear={setField !== undefined ? onParamClear : undefined}
      onParamsReset={setField !== undefined ? onParamsReset : undefined}
    />
  )
})

/** Diff: 收编 dsh DiffBlock (same path/oldText/newText shape as DiffHunk). */
export const DiffNode = memo(function DiffNode({ node }: { node: GenuiDiff }) {
  useT()
  return <DiffBlock diffs={node.diffs} labels={diffBlockLabels()} />
})

/** Json: 收编 dsh JsonTree. */
export const JsonNode = memo(function JsonNode({ node }: { node: GenuiJson }) {
  useT()
  const data = node.value
  if (typeof data !== 'object' || data === null) {
    return <div className={css.jsonScalar}>{String(data)}</div>
  }
  return <JsonTree data={data as object | unknown[]} label="JSON" labels={jsonTreeLabels()} copyable />
})

/** Code: 收编 dsh CodeBlock with explicit language. */
export const CodeNode = memo(function CodeNode({ node }: { node: GenuiCode }) {
  useT()
  return <CodeBlock {...codeBlockLabels()} code={node.code.slice(0, GENUI_LIMITS.maxCode)} lang={node.lang} />
})

export function TabsNode({ tabs, onAction, depth = 0, answers, path = '' }: {
  tabs: GenuiTabs
  onAction?: GenuiBlockProps['onAction']
  depth?: number
  answers?: AnswersState | undefined
  path?: string
}) {
  const t = useT()
  const [active, setActive] = useState(0)
  const uid = useId()
  const list = tabs.tabs.slice(0, GENUI_LIMITS.maxTabs)
  const safeActive = Math.min(active, Math.max(0, list.length - 1))
  const current = list[safeActive]
  useEffect(() => {
    if (safeActive !== active) setActive(safeActive)
  }, [active, safeActive])
  return (
    <div className={css.tabs}>
      <TabStrip uid={uid} list={list} active={safeActive} onSelect={setActive} label={t('block.tabs.aria')} />
      {current !== undefined && (
        <div className={css.col} role="tabpanel" id={`${uid}-panel`} aria-labelledby={`${uid}-tab-${safeActive}`}>
          {current.items.map((c, i) => renderNode(c, i, onAction, depth + 1, answers, `${path}.tabs[${safeActive}].items[${i}]`))}
        </div>
      )}
    </div>
  )
}

// Keep the most recently opened section when a streaming update switches
// the accordion from multi-open to single-open.
export function AccordionNode({ node, onAction, depth = 0, answers, path = '' }: {
  node: GenuiAccordion
  onAction?: GenuiBlockProps['onAction']
  depth?: number
  answers?: AnswersState | undefined
  path?: string
}) {
  const [open, setOpen] = useState([0])
  const uid = useId()
  const items = node.items.slice(0, GENUI_LIMITS.maxAccordionItems)
  const single = node.multiple === false
  const visible = single ? open.slice(-1) : open
  useEffect(() => {
    setOpen(prev => {
      const valid = prev.filter(i => i < items.length)
      if (single && valid.length > 1) return valid.slice(-1)
      return valid.length === prev.length ? prev : valid
    })
  }, [single, items.length])

  function toggle(i: number): void {
    setOpen(prev => prev.includes(i) ? prev.filter(j => j !== i) : single ? [i] : [...prev, i])
  }
  return (
    <div className={css.accordion}>
      {items.map((item, i) => (
        <div key={i} className={css.accItem}>
          <button
            type="button"
            className={css.accHead}
            id={`${uid}-head-${i}`}
            aria-expanded={visible.includes(i)}
            aria-controls={`${uid}-body-${i}`}
            onClick={() => toggle(i)}
          >
            <span className={css.accTitle}>{renderInline(item.title, false)}</span>
            <span className={css.accChevron} data-open={visible.includes(i)} aria-hidden>▸</span>
          </button>
          {visible.includes(i) && (
            <div className={css.accBody} id={`${uid}-body-${i}`} role="region" aria-labelledby={`${uid}-head-${i}`}>
              {item.items.map((c, ci) => renderNode(c, ci, onAction, depth + 1, answers, `${path}.items[${i}].items[${ci}]`))}
            </div>
          )}
        </div>
      ))}
    </div>
  )
}

/** Keep the first N logical preview lines without normalizing line endings. */
function firstCopyLines(text: string, lines: number): string {
  let remaining = lines
  for (const match of text.matchAll(/\r\n|\r|\n/g)) {
    if (--remaining === 0) return text.slice(0, match.index)
  }
  return text
}

/** Copy: a one-click copy chip, with an opt-in plain-text preview. The live region is a visually-hidden SIBLING
 * (not inside the button) — button content is atomic to screen readers, so a
 * live region inside it would never announce. */
export const CopyNode = memo(function CopyNode({ node, path }: { node: GenuiCopy; path?: string }) {
  const t = useT()
  const [copied, setCopied] = useState(false)
  const outcome = useCardResult()
  const [localExpanded, setLocalExpanded] = useState(false)
  const previewState = useContext(CopyPreviewContext)
  const expanded = path === undefined || previewState === undefined ? localExpanded : previewState.expanded.has(path)
  const previewId = useId()
  const chip = (
    <>
      <button
        type="button"
        className={`${css.copyChip} ${copied ? css.copyChipDone : ''}`}
        onClick={() => {
          void writeCopyText(node.text).then((ok) => {
            outcome(ok ? 'copy' : 'copy_failed')
            if (ok) {
              setCopied(true)
              setTimeout(() => setCopied(false), 1500)
            }
          })
        }}
      >
        {copied ? t('label.copiedShort') : renderInline(node.label ?? t('label.copy'), false)}
      </button>
      <span className={css.visuallyHidden} role="status">{copied ? t('label.copiedToClipboard') : ''}</span>
    </>
  )
  // Keep legacy markup and clipboard behavior identical unless explicitly enabled.
  if (node.expandable !== true) return chip
  const lines = Math.max(0, Math.min(GENUI_LIMITS.maxCopyPreviewLines, Math.trunc(node.previewLines ?? 0)))
  const bounded = Array.from(node.text).slice(0, GENUI_LIMITS.maxCopyPreview).join('')
  const preview = expanded ? bounded : lines > 0 ? firstCopyLines(bounded, lines) : ''
  const visible = expanded || lines > 0
  return (
    <div className={css.copyExpandable}>
      <div className={css.copyControls}>
        {chip}
        <button
          type="button"
          className={css.copyChip}
          aria-expanded={expanded}
          aria-controls={previewId}
          onClick={() => {
            if (path === undefined || previewState === undefined) setLocalExpanded(value => !value)
            else previewState.toggle(path)
          }}
        >
          {expanded ? t('label.copyHideText') : t('label.copyViewText')}
        </button>
      </div>
      <pre id={previewId} className={css.copyPreview} hidden={!visible} tabIndex={0}>{preview}</pre>
      {visible && preview.length < node.text.length && (
        <div className={css.copyPreviewHint}>{t('label.copyPreviewTruncated')}</div>
      )}
    </div>
  )
})

type MermaidRenderState =
  | { status: 'loading' }
  | { status: 'ready'; html: string }
  | { status: 'error' }

/** Mermaid: lazily loaded diagram renderer. */
export const MermaidNode = memo(function MermaidNode({ node }: { node: GenuiMermaid }) {
  const t = useT()
  const outcome = useCardResult()
  const size = useMermaidSizeConfig()
  const [state, setState] = useState<MermaidRenderState>({ status: 'loading' })
  const [zoomed, setZoomed] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const zoomedRef = useRef(false)
  const code = node.code.slice(0, GENUI_LIMITS.maxMermaid)

  zoomedRef.current = zoomed
  const closeZoom = useCallback(() => setZoomed(false), [])
  const openZoom = useCallback((opener: HTMLButtonElement) => {
    track('mermaid.preview')
    if (document.activeElement !== opener) opener.focus({ preventScroll: true })
    setZoomed(true)
  }, [])
  const exportSvg = useCallback(() => {
    const svg = ref.current?.querySelector('svg')
    const ok = svg !== null && svg !== undefined && exportSvgElementAsSvg(svg, 'mermaid-diagram')
    if (ok) outcome('export')
  }, [outcome])
  const exportPng = useCallback(async () => {
    const svg = ref.current?.querySelector('svg')
    const ok = svg !== null && svg !== undefined && await exportSvgElementAsPng(svg, 'mermaid-diagram')
    if (ok) outcome('export')
  }, [outcome])
  // 图里的 <a> 是 Mermaid 的 click 链接，选中的文字要能复制；两者都不该触发放大。
  const onDiagramClick = useCallback((event: MouseEvent<HTMLDivElement>) => {
    const target = event.target
    if (!(target instanceof Element)) return
    if (target.closest('a') !== null) return
    if (window.getSelection?.()?.toString()) return
    const opener = event.currentTarget.parentElement?.querySelector<HTMLButtonElement>('button[aria-haspopup="dialog"]')
    if (opener !== null && opener !== undefined) openZoom(opener)
  }, [openZoom])
  const [retryCount, setRetryCount] = useState(0)
  const bypassCooldownRef = useRef(false)
  const handleRetry = useCallback(() => {
    bypassCooldownRef.current = true
    setRetryCount(c => c + 1)
  }, [])
  useEffect(() => {
    let alive = true
    let visible = typeof IntersectionObserver === 'undefined'
    let finished = false
    let failed = false
    let baseRevision = 0
    let controller: AbortController | undefined
    setState({ status: 'loading' })
    // 新源码会卸载整棵 ready 子树；先收起弹层并把焦点留在稳定的容器上，
    // 否则原生的 top layer 会随 dialog 一起消失，焦点掉回 body。
    if (zoomedRef.current) {
      ref.current?.focus({ preventScroll: true })
      setZoomed(false)
    }
    const start = (): void => {
      const target = ref.current
      if (target === null || !alive || !visible || finished || controller !== undefined) return
      const bypassCooldown = bypassCooldownRef.current
      bypassCooldownRef.current = false
      const current = new AbortController()
      const revision = baseRevision
      failed = false
      controller = current
      void (async () => {
        try {
          const svg = await renderMermaid(code, {
            signal: current.signal,
            target,
            ...(bypassCooldown ? { bypassCooldown: true } : {}),
          })
          if (alive && !current.signal.aborted) {
            finished = true
            track('mermaid.ready')
            setState({ status: 'ready', html: svg })
          }
        } catch {
          if (alive && !current.signal.aborted) {
            if (revision !== baseRevision) {
              controller = undefined
              start()
              return
            }
            failed = true
            finished = true
            track('mermaid.failed')
            setState({ status: 'error' })
          }
        }
      })()
    }
    // One viewport of lookahead also works inside clipped/nested scroll
    // containers. Keep observing until completion so queued work can leave.
    const observer = typeof IntersectionObserver === 'undefined' ? undefined : new IntersectionObserver(entries => {
      for (const entry of entries) {
        visible = entry.isIntersecting
        if (!visible && !finished) { controller?.abort(); controller = undefined }
        if (visible) { onTheme(); start() }
      }
    }, { rootMargin: `${window.innerHeight}px 0px` })
    if (ref.current !== null) observer?.observe(ref.current)
    // Host themes may live on either root. No SVG cache: a theme change
    // invalidates the mounted diagram and re-reads tokens at render time.
    const themeKey = (): string => {
      const style = getComputedStyle(ref.current ?? document.body)
      const bodyStyle = getComputedStyle(document.body)
      return [
        '--dsw-alias-label-primary', '--dsw-alias-bg-layer-2',
        '--dsw-alias-border-l2', '--dsw-alias-label-tertiary',
      ].flatMap(token => [style.getPropertyValue(token), bodyStyle.getPropertyValue(token)])
        .concat(style.fontFamily, style.color, style.colorScheme,
          String(window.matchMedia?.('(prefers-color-scheme: dark)').matches))
        .join('\n')
    }
    let previousTheme: string | undefined
    const onTheme = (): void => {
      if (!alive || !visible) return
      const nextTheme = themeKey()
      const changed = previousTheme !== undefined && previousTheme !== nextTheme
      previousTheme = nextTheme
      if (!changed) return
      controller?.abort()
      controller = undefined
      finished = false
      // Preserve ready geometry while recoloring, especially for offscreen
      // history. A new source still clears the old SVG at effect setup.
      setState(previous => previous.status === 'ready' ? previous : { status: 'loading' })
      start()
    }
    const theme = new MutationObserver(onTheme)
    for (let target: HTMLElement | null = ref.current; target !== null; target = target.parentElement) {
      theme.observe(target, {
        attributes: true, attributeFilter: ['class', 'style', 'data-theme', 'data-ds-dark-theme'],
      })
    }
    // Appearance plugins can replace a stylesheet without touching the card
    // or body attributes. Recheck the palette only when those styles change;
    // unrelated changes still stop at the themeKey equality gate.
    theme.observe(document.head, {
      childList: true, characterData: true, subtree: true,
      attributes: true, attributeFilter: ['href', 'rel', 'media', 'disabled'],
    })
    document.head.addEventListener('load', onTheme, true)
    const scheme = window.matchMedia?.('(prefers-color-scheme: dark)')
    scheme?.addEventListener('change', onTheme)
    const unbindBase = subscribeGenuiBaseUrl(() => {
      baseRevision++
      if (!failed) return
      // A fast root-path 404 may finish before the host's prefix arrives.
      finished = false
      failed = false
      controller = undefined
      setState({ status: 'loading' })
      start()
    })
    onTheme()
    start()
    return () => {
      alive = false
      unbindBase()
      controller?.abort()
      observer?.disconnect()
      theme.disconnect()
      document.head.removeEventListener('load', onTheme, true)
      scheme?.removeEventListener('change', onTheme)
    }
  }, [code, retryCount])
  return (
    <>
      <div
        ref={ref}
        tabIndex={-1}
        className={`${state.status === 'ready' ? css.mermaid : css.mermaidFallback} ${zoomCss.host}`}
        data-genui-mermaid={state.status === 'ready' ? '' : undefined}
      >
        {state.status === 'ready'
          ? <div
            className={zoomCss.frame}
            data-mermaid-mode={size.mode}
            data-mermaid-overflow={size.overflow}
            style={{
              '--genui-mermaid-max-width': `${size.maxWidth}px`,
              ...(size.mode === 'fixed' ? { height: size.height } : {}),
            } as unknown as CSSProperties}
          >
            <div className={zoomCss.diagram} onClick={onDiagramClick} dangerouslySetInnerHTML={{ __html: state.html }} />
            <button
              type="button"
              className={zoomCss.opener}
              aria-label={t('block.mermaidOpen')}
              aria-haspopup="dialog"
              onClick={event => openZoom(event.currentTarget)}
            >
              <span className={zoomCss.expand} aria-hidden="true">⤢</span>
            </button>
          </div>
          : state.status === 'error'
            ? <><pre>{code}</pre><ErrorNotice message={t('block.mermaidError')} retry={handleRetry} /></>
            : <><pre>{code}</pre><div className={css.mermaidHint}>{t('block.mermaidLoading')}</div></>}
      </div>
      {state.status === 'ready' && (
        <MermaidZoomDialog
          html={state.html}
          open={zoomed}
          onClose={closeZoom}
          onExportSvg={exportSvg}
          onExportPng={exportPng}
        />
      )}
    </>
  )
})

/** Scene3D: three.js WebGL canvas, lazily imported. */
export const Scene3DNode = memo(function Scene3DNode({ node }: { node: GenuiScene3D }) {
  const t = useT()
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [retryCount, setRetryCount] = useState(0)
  const bypassCooldownRef = useRef(false)
  const handleRetry = useCallback(() => {
    bypassCooldownRef.current = true
    setRetryCount(c => c + 1)
  }, [])
  const [viewAnnouncement, setViewAnnouncement] = useState('')
  const announcementSeq = useRef(0)
  const ref = useRef<HTMLDivElement | null>(null)
  const handleRef = useRef<Scene3DHandle | null>(null)
  // Mesh cap mirrored from the guard: a pathological scene never reaches
  // three.js (per-frame cost scales with mesh count).
  const scene = useMemo(
    () => (node.meshes.length > GENUI_LIMITS.maxMeshes ? { ...node, meshes: node.meshes.slice(0, GENUI_LIMITS.maxMeshes) } : node),
    [node],
  )
  const sceneAriaLabel = t('block.scene3d.aria', {
    title: node.title ?? t('block.scene3d.defaultTitle'),
    count: scene.meshes.length,
  })
  const announceView = useCallback((label: string) => {
    announcementSeq.current += 1
    setViewAnnouncement(`${label} (${announcementSeq.current})`)
  }, [])
  const rotateHorizontal = useCallback((dir: -1 | 1) => {
    handleRef.current?.rotateBy(dir * 0.25, 0)
    announceView(t(dir < 0 ? 'viewport.rotateLeft' : 'viewport.rotateRight'))
  }, [announceView, t])
  const rotateVertical = useCallback((dir: -1 | 1) => {
    handleRef.current?.rotateBy(0, dir * 0.2)
    announceView(t(dir < 0 ? 'viewport.rotateUp' : 'viewport.rotateDown'))
  }, [announceView, t])
  const zoomIn = useCallback(() => {
    handleRef.current?.zoomBy(-0.8)
    announceView(t('viewport.zoomIn'))
  }, [announceView, t])
  const zoomOut = useCallback(() => {
    handleRef.current?.zoomBy(0.8)
    announceView(t('viewport.zoomOut'))
  }, [announceView, t])
  const resetView = useCallback(() => {
    handleRef.current?.resetView()
    announceView(t('viewport.reset'))
  }, [announceView, t])
  const onViewportKeyDown = useViewportKeyboard({
    onPanX: rotateHorizontal,
    onPanY: rotateVertical,
    onZoomIn: zoomIn,
    onZoomOut: zoomOut,
    onReset: resetView,
    disabled: status !== 'ready',
  })
  useEffect(() => {
    const bypassCooldown = bypassCooldownRef.current
    bypassCooldownRef.current = false
    setStatus('loading')
    let alive = true
    let handle: Scene3DHandle | undefined
    void import('../scene3d-lazy.ts').then(async m => {
      if (!alive || ref.current === null) return
      try {
        handle = await m.mountScene(ref.current, scene, {
          ariaLabel: sceneAriaLabel,
          onContextLost: () => { if (alive) setStatus('error') },
          onContextRestored: () => { if (alive) setStatus('ready') },
          ...(bypassCooldown ? { bypassCooldown: true } : {}),
        })
        if (alive) {
          handleRef.current = handle
          setStatus('ready')
        } else {
          handle()
        }
      } catch {
        if (alive) setStatus('error')
      }
    }).catch(() => {
      if (alive) setStatus('error')
    })
    return () => {
      alive = false
      handleRef.current = null
      handle?.()
    }
  }, [scene, sceneAriaLabel, retryCount])
  return (
    <div className={css.scene3dWrap} data-genui-scene3d>
      <div className={css.scene3dHead}>
        {node.title !== undefined && <div className={css.scene3dTitle}>{renderInline(node.title)}</div>}
        {status === 'ready' && (
          <ViewportControls
            mode="rotate"
            onPanLeft={() => rotateHorizontal(-1)}
            onPanRight={() => rotateHorizontal(1)}
            onPanUp={() => rotateVertical(-1)}
            onPanDown={() => rotateVertical(1)}
            onZoomOut={zoomOut}
            onZoomIn={zoomIn}
            onReset={resetView}
            statusMessage={viewAnnouncement}
          />
        )}
      </div>
      <div
        ref={ref}
        className={css.scene3dCanvas}
        role="region"
        tabIndex={status === 'ready' ? 0 : undefined}
        aria-label={sceneAriaLabel}
        onKeyDown={onViewportKeyDown}
      />
      <StatusAnnouncer
        message={status === 'loading' ? t('block.scene3dLoading') : ''}
        politeness="polite"
        visuallyHidden={status !== 'loading'}
        className={status === 'loading' ? css.scene3dHint : undefined}
      />
      {status === 'error' && <ErrorNotice message={t('block.scene3dError')} retry={handleRetry} />}
    </div>
  )
}, (prev, next) => prev.node === next.node || JSON.stringify(prev.node) === JSON.stringify(next.node))

/** Timeline: vertical event list with time markers. */
export const TimelineNode = memo(function TimelineNode({ node }: { node: GenuiTimeline }) {
  const items = node.items.slice(0, GENUI_LIMITS.maxTimelineItems)
  return (
    <div className={css.timeline}>
      {items.map((item, i) => (
        <div key={i} className={css.tlItem}>
          <div className={css.tlRail}>
            <span className={css.tlDot} />
            {i < items.length - 1 && <span className={css.tlLine} />}
          </div>
          <div className={css.tlBody}>
            <div className={css.tlHead}>
              <span className={css.tlTitle}>{renderInline(item.title, false)}</span>
              {item.time !== undefined && <span className={css.tlTime}>{renderInline(item.time)}</span>}
            </div>
            {item.desc !== undefined && <div className={css.tlDesc}>{renderInline(item.desc)}</div>}
          </div>
        </div>
      ))}
    </div>
  )
})

/** FileTree: indented tree of files and folders. Directory rows are LOCAL
 * collapsible (spec.ts promised "collapsible children"; this makes it true)
 * — click a dir to fold/unfold, default fully open. Zero model round trip. */
/** 14px folder / file glyphs: an emoji-free way to tell rows apart at a glance. */
function FolderGlyph() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      <path d="M1.6 3.4h4.1l1.3 1.7h7.4v7.2a1 1 0 0 1-1 1H2.6a1 1 0 0 1-1-1z" fill="currentColor" opacity="0.85" />
    </svg>
  )
}

function FileGlyph() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      <path d="M3.8 1.6h4.9L13 5.9v8.5a1 1 0 0 1-1 1H4.8a1 1 0 0 1-1-1z" fill="none" stroke="currentColor" strokeWidth="1.2" />
      <path d="M8.7 1.7v4.3h4.2" fill="none" stroke="currentColor" strokeWidth="1.2" />
    </svg>
  )
}

function safeTreeRelPath(segments: readonly string[]): string | undefined {
  const parts: string[] = []
  for (const raw of segments) {
    const trimmed = raw.trim()
    if (trimmed === '') return undefined
    if (trimmed.startsWith('/') || trimmed.startsWith('\\') || /^[a-zA-Z]:/.test(trimmed)) return undefined
    const cleaned = trimmed.replace(/\/+$/, '')
    if (cleaned === '') return undefined
    for (const piece of cleaned.split('/')) {
      if (piece === '' || piece === '.' || piece === '..' || piece.includes('\\')) return undefined
      parts.push(piece)
    }
  }
  return parts.length > 0 ? parts.join('/') : undefined
}

export const FileTreeNode = memo(function FileTreeNode({ node }: { node: GenuiFileTree }) {
  const openFile = useFileLinkOpen()
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set())
  const toggle = (k: string): void => {
    setCollapsed(prev => {
      const next = new Set(prev)
      if (next.has(k)) next.delete(k)
      else next.add(k)
      return next
    })
  }
  // Children live in their OWN container under the row. They used to be
  // appended inside `.ftRow` (display: flex), so a nested tree rendered
  // side-by-side on one line instead of stacking.
  const renderNode = (n: GenuiFileTreeNode, depth: number, collapseKey: string, segments: readonly string[]): ReactNode => {
    if (depth > GENUI_LIMITS.maxTreeDepth) return null
    const isDir = n.type === 'dir' || (n.children !== undefined && n.children.length > 0)
    const folded = isDir && collapsed.has(collapseKey)
    const nextSegments = [...segments, n.name]
    const relPath = isDir ? undefined : safeTreeRelPath(nextSegments)
    return (
      <div key={collapseKey}>
        <div className={css.ftRow} style={{ paddingLeft: `${depth * 14 + 4}px` }}>
          {Array.from({ length: depth }, (_v, i) => (
            <span key={i} className={css.ftGuide} style={{ left: `${4 + i * 14 + 6}px` }} aria-hidden />
          ))}
          {isDir ? (
            <button
              type="button"
              className={css.ftNameBtn}
              aria-expanded={!folded}
              onClick={() => toggle(collapseKey)}
            >
              <span
                className={css.ftChevron}
                data-open={String(!folded)}
                aria-hidden
              >
                ▸
              </span>
              <span className={`${css.ftGlyph} ${css.ftGlyphDir}`} aria-hidden>
                <FolderGlyph />
              </span>
              <span className={`${css.ftName} ${css.ftDir}`}>{n.name}</span>
            </button>
          ) : openFile !== undefined && relPath !== undefined ? (
            <button
              type="button"
              className={`${css.ftNameBtn} ${css.ftNameLeaf}`}
              title={relPath}
              aria-label={`${n.name} (${relPath})`}
              onClick={event => {
                event.stopPropagation()
                openFile(relPath)
              }}
            >
              <span className={css.ftChevron} aria-hidden />
              <span className={css.ftGlyph} aria-hidden>
                <FileGlyph />
              </span>
              <span className={`${css.ftName} ${css.inlineFileLink}`}>{n.name}</span>
            </button>
          ) : (
            <span className={`${css.ftNameBtn} ${css.ftNameLeaf}`} title={relPath}>
              <span className={css.ftChevron} aria-hidden />
              <span className={css.ftGlyph} aria-hidden>
                <FileGlyph />
              </span>
              <span className={css.ftName}>{n.name}</span>
            </span>
          )}
        </div>
        {isDir && !folded && (
          <div className={css.ftChildren}>
            {(n.children ?? []).map((c, ci) => renderNode(c, depth + 1, `${collapseKey}/${ci}`, nextSegments))}
          </div>
        )}
      </div>
    )
  }
  return <div className={css.fileTree}>{node.items.slice(0, GENUI_LIMITS.maxListItems).map((n, i) => renderNode(n, 0, String(i), []))}</div>
})

/** Quiz: a self-contained teaching question. Selecting an option marks it
 * correct/incorrect in place and reveals feedback + explanation. With
 * `action`, the chosen answer is ALSO sent back to the model
 * (`{type:'quiz', question, answer, correct}`) so the model can collect or
 * grade it — the in-place judging stays local (no round trip needed). */
export const QuizNode = memo(function QuizNode({ node, onAction, answers, path }: {
  node: GenuiQuiz
  onAction?: GenuiBlockProps['onAction']
  answers?: AnswersState | undefined
  path?: string | undefined
}) {
  const t = useT()
  const outcome = useCardResult()
  const quizSummary = useContext(QuizSummaryContext)
  const fallbackKey = useId()
  const quizKey = node.id ?? path ?? fallbackKey
  const [localSelected, setLocalSelected] = useState<number | null>(null)
  // `id` is the documented reset signal: when the model swaps the quiz in
  // place (same tree position, new question), the component instance is
  // reused, so the answered state must not leak onto the new question.
  const [prevId, setPrevId] = useState(node.id)
  if (node.id !== prevId) {
    setPrevId(node.id)
    setLocalSelected(null)
  }
  const options = node.options.slice(0, GENUI_LIMITS.maxQuizOptions)
  const durableMode = answers?.setQuizAnswer !== undefined
  const persistedChoice = durableMode && answers?.quizAnswers !== undefined && Object.hasOwn(answers.quizAnswers, quizKey)
    ? answers.quizAnswers[quizKey]!
    : null
  const rawSelected = durableMode ? persistedChoice : localSelected
  const selected = rawSelected !== null && rawSelected >= 0 && rawSelected < options.length ? rawSelected : null
  const setSelected = useCallback((next: number | null) => {
    if (durableMode) {
      answers?.setQuizAnswer?.(quizKey, next)
    } else {
      setLocalSelected(next)
    }
  }, [durableMode, answers, quizKey])
  const answered = selected !== null
  const chosen = selected === null ? undefined : options[selected]
  const correct = chosen?.correct === true
  const correctOption = options.find(opt => opt.correct === true)
  const action = node.action
  const statusAnnouncement = answered
    ? [correct ? t('block.quizCorrect') : t('block.quizWrong'), chosen?.feedback, node.explanation].filter(Boolean).join(' ')
    : ''

  useEffect(() => {
    if (quizSummary === undefined) return
    return quizSummary.register(quizKey)
  }, [quizSummary, quizKey])

  useEffect(() => {
    if (quizSummary === undefined) return
    if (chosen === undefined) {
      quizSummary.report(quizKey, null)
      return
    }
    quizSummary.report(quizKey, {
      question: node.question,
      answer: chosen.label,
      ...(correctOption !== undefined ? { correctAnswer: correctOption.label } : {}),
      correct: chosen.correct === true,
    })
  }, [quizSummary, quizKey, chosen, node.question, correctOption])

  return (
    <div className={css.quiz} data-genui-quiz>
      <div className={css.quizQuestion}>{renderInline(node.question)}</div>
      <div className={css.quizOptions}>
        {options.map((opt, i) => {
          const isChosen = selected === i
          const cls = answered
            ? isChosen
              ? opt.correct === true ? css.quizOptCorrect : css.quizOptWrong
              : opt.correct === true ? css.quizOptReveal : css.quizOpt
            : css.quizOpt
          return (
            <button
              key={i}
              type="button"
              className={cls}
              aria-disabled={answered || undefined}
              onClick={() => {
                if (answered) return
                setSelected(i)
                outcome('quiz')
                if (action !== undefined && onAction !== undefined) {
                  onAction(action, {
                    type: 'quiz',
                    question: node.question,
                    answer: opt.label,
                    correct: opt.correct === true,
                  })
                }
              }}
            >
              {/* Before answering: a radio affordance so the row reads as a
                  choice. After: ✓ on the right answer, ✗ on a wrong pick.
                  aria-hidden keeps the glyph out of the accessible name — the
                  option button must announce as its label alone. */}
              <span className={css.quizMarker} aria-hidden="true">
                {answered ? (opt.correct === true ? '✓' : isChosen ? '✗' : '') : isChosen ? '●' : '○'}
              </span>
              {renderInline(opt.label, false)}
            </button>
          )
        })}
      </div>
      <StatusAnnouncer message={statusAnnouncement} politeness="polite" />
      {answered && (
        <div className={css.quizResult}>
          <div className={correct ? css.quizCorrectMsg : css.quizWrongMsg}>
            {correct ? t('block.quizCorrect') : t('block.quizWrong')}
            {chosen?.feedback !== undefined && <div className={css.quizFeedback}>{renderInline(chosen.feedback)}</div>}
          </div>
          {node.explanation !== undefined && <div className={css.quizExplanation}>{renderInline(node.explanation)}</div>}
          <div className={css.quizResultActions}>
            <button type="button" className={css.quizRetry} onClick={() => setSelected(null)}>{t('block.quizRetry')}</button>
            {!correct && onAction !== undefined && (
              <button
                type="button"
                className={css.quizExplain}
                data-genui-quiz-explain
                onClick={() => {
                  onAction('explain_wrong_answers', {
                    type: 'quiz-explain',
                    wrong: [{
                      question: node.question,
                      answer: chosen?.label ?? '',
                      ...(correctOption !== undefined ? { correctAnswer: correctOption.label } : {}),
                    }],
                  })
                }}
              >
                {t('block.quizExplainWrong')}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  )
})

/** Breadcrumb: path-style navigation trail. */
export const BreadcrumbNode = memo(function BreadcrumbNode({ node }: { node: GenuiBreadcrumb }) {
  const items = node.items.slice(0, GENUI_LIMITS.maxBreadcrumbItems)
  return (
    <nav className={css.breadcrumb} aria-label="breadcrumb">
      {items.map((item, i) => (
        <span key={i} className={css.bcItem}>
          <span className={`${css.bcText} ${i === items.length - 1 ? css.bcCurrent : ''}`}>{renderInline(item)}</span>
          {i < items.length - 1 && <span className={css.bcSep}>/</span>}
        </span>
      ))}
    </nav>
  )
})

/**
 * Trailing debounce window (ms) for one `[genui-action]` name: rapid
 * repeated interactions on one control (button mashing, switch flipping)
 * collapse into a single action with the LAST payload. Different action
 * names stay independent. The model round-trip takes seconds, so a few
 * hundred ms of trailing delay is imperceptible — and it stops bursts of
 * queued user turns.
 */
