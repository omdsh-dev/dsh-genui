import { ErrorNotice } from '../ErrorNotice.tsx'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent } from 'react'
import { subscribeGenuiBaseUrl } from '../base-url.ts'
import { StatusAnnouncer, useLiveStatus } from '../a11y/index.ts'
import { getLocale, t } from '../i18n/index.ts'
import { renderInline } from '../inline.ts'
import { GENUI_LIMITS } from '../genui-runtime/limits.ts'
import { getGenuiVisualOverride, isStandaloneVisualMode } from '../media-overrides.ts'
import type { GenuiVisual } from '../spec.ts'
import { track } from '../usage.ts'
import type { AnswersState, GenuiBlockProps } from './state.ts'
import { buildVisualDocument, VISUAL_BRIDGE } from './visual-document.ts'
import { VisualFileError, fetchVisualFile, visualFileUrl } from '../visual-file.ts'
import { useActionDelivery } from './use-action-delivery.ts'
import {
  resolveVisualState,
  validateVisualJsonValue,
  VISUAL_ACTION_MAX_PER_MINUTE,
  VISUAL_ACTION_MIN_INTERVAL_MS,
  VISUAL_MAX_ACTION_PAYLOAD_BYTES,
  VISUAL_MAX_STATE_BYTES,
  VISUAL_MAX_STATE_DEPTH,
  visualSource,
  visualStateSlot,
} from './visual-state.ts'
import blockCss from '../GenuiBlock.module.css'
import css from './visual.module.css'

export const VISUAL_LOAD_TIMEOUT_MS = 8_000

interface VisualRequest {
  name: string
  payload: unknown
}

function RequestPreview({ payload }: { payload: unknown }) {
  if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
    const entries = Object.entries(payload)
    if (!entries.length) return null
    if (entries.every(([key, value]) => key.trim() && (value === null || typeof value !== 'object'))) {
      return <dl className={css.fields} tabIndex={0}>
        {entries.map(([key, value]) => (
          <div key={key}>
            <dt><bdi>{key}</bdi></dt>
            <dd><bdi>{typeof value === 'string' && value.trim() ? value : JSON.stringify(value)}</bdi></dd>
          </div>
        ))}
      </dl>
    }
  }
  // Preserve nesting and array order when a flat list would lose information.
  return <pre dir="ltr" tabIndex={0}>{JSON.stringify(payload, null, 2)}</pre>
}

interface VisualFrameProps {
  html: string
  title: string
  maxHeight?: number | undefined
  id?: string | undefined
  actions?: readonly string[] | undefined
  onAction?: GenuiBlockProps['onAction'] | undefined
  savedState?: string | undefined
  onSaveState?: ((serialized: string) => void) | undefined
}

function VisualFrame({ html, title, maxHeight = 4096, id, actions, onAction, savedState, onSaveState }: VisualFrameProps) {
  const frameRef = useRef<HTMLIFrameElement>(null)
  const requestRef = useRef<HTMLDivElement>(null)
  const cancelBtnRef = useRef<HTMLButtonElement>(null)
  const [height, setHeight] = useState<number>()
  const [error, setError] = useState('')
  const [timedOut, setTimedOut] = useState(false)
  const [request, setRequest] = useState<VisualRequest>()
  const pending = useRef(false)
  const delivery = useActionDelivery({ clearSentAfterMs: 2000 })
  const { message: liveMessage, announce, clear: clearLiveStatus } = useLiveStatus()
  // The sandbox can request a preview. Only a separate host button can send it.
  // Keep a single immutable request until the user cancels or delivery succeeds.
  useLayoutEffect(() => {
    if (delivery.phase === 'sent') {
      if (requestRef.current?.contains(document.activeElement)) {
        frameRef.current?.focus({ preventScroll: true })
      }
      announce(t(delivery.legacy ? 'block.triggered' : 'block.action.sentPlain'))
      pending.current = false
      setRequest(undefined)
    }
  }, [announce, delivery.legacy, delivery.phase])
  const locale = getLocale()
  const genericLabel = t('block.visualLabel')
  const doc = useMemo(() => buildVisualDocument(html, genericLabel, locale), [html, genericLabel, locale])

  const savedStateRef = useRef(savedState)
  savedStateRef.current = savedState
  const onSaveStateRef = useRef(onSaveState)
  onSaveStateRef.current = onSaveState
  const frameReadyRef = useRef(false)
  const localSavedInMountRef = useRef(false)
  const lastRestoredStateRef = useRef<string | undefined>(undefined)
  const actionTimestampsRef = useRef<number[]>([])
  const { reset } = delivery
  // A parent render can recreate the same list. Keep the load timer tied to
  // the frame, which is keyed by the content of the list, not its identity.
  const actionsRef = useRef(actions)
  actionsRef.current = actions
  const requestEnabled = onAction !== undefined && !!actions?.length
  const canRequest = useRef(requestEnabled)
  canRequest.current = requestEnabled
  useLayoutEffect(() => {
    if (!requestEnabled) {
      pending.current = false
      setRequest(undefined)
      reset()
    }
  }, [requestEnabled, reset])

  const sendRestoreState = useCallback(() => {
    const frame = frameRef.current
    const raw = savedStateRef.current
    if (!frame || !id || raw === undefined) return
    if (lastRestoredStateRef.current === raw) return
    try {
      const parsed = JSON.parse(raw) as unknown
      frame.contentWindow?.postMessage({ bridge: VISUAL_BRIDGE, type: 'restoreState', value: parsed }, '*')
      lastRestoredStateRef.current = raw
    } catch {
      // Corrupt stored snapshot is ignored; visual starts fresh.
    }
  }, [id])

  useLayoutEffect(() => {
    const frame = frameRef.current!
    const owner = frame.ownerDocument
    const view = owner.defaultView!
    frameReadyRef.current = false
    localSavedInMountRef.current = false
    lastRestoredStateRef.current = undefined
    let loadTimer: ReturnType<typeof setTimeout> | undefined = setTimeout(() => {
      loadTimer = undefined
      setTimedOut(true)
      track('visual.timeout')
    }, VISUAL_LOAD_TIMEOUT_MS)
    function clearLoadTimer() {
      if (loadTimer !== undefined) {
        clearTimeout(loadTimer)
        loadTimer = undefined
      }
      setTimedOut(false)
    }
    function sendTheme() {
      const style = view.getComputedStyle(frame)
      const value = {
        'color-scheme': style.colorScheme,
        '--foreground': style.color,
        '--font-size-base': style.fontSize,
        '--muted-foreground': style.getPropertyValue('--dsw-alias-label-secondary').trim() || 'GrayText',
        '--background': style.getPropertyValue('--dsl-g-surface').trim() || 'Canvas',
        '--primary': style.getPropertyValue('--dsl-g-accent').trim() || 'Highlight',
        '--border': style.getPropertyValue('--dsl-g-border-strong').trim() || 'GrayText',
      }
      frame.contentWindow?.postMessage({ bridge: VISUAL_BRIDGE, type: 'theme', value }, '*')
    }
    function receive(event: MessageEvent) {
      const data = event.data
      if (event.source !== frame.contentWindow || event.origin !== 'null' || data?.bridge !== VISUAL_BRIDGE) return
      if (data.type === 'ready') {
        frameReadyRef.current = true
        clearLoadTimer()
        sendTheme()
        if (!localSavedInMountRef.current) sendRestoreState()
      } else if (data.type === 'height' && typeof data.value === 'number' && Number.isFinite(data.value) && data.value >= 0) {
        clearLoadTimer()
        // Use the live HTML bridge's scrollable frame ceiling for oversized content.
        setHeight(Math.min(maxHeight, Math.ceil(data.value)))
      } else if (data.type === 'error' && typeof data.value === 'string') {
        clearLoadTimer()
        setError(data.value.slice(0, 800))
      } else if (data.type === 'saveState') {
        if (!id || onSaveStateRef.current === undefined || frame.closest('[hidden], [inert]')) return
        const checked = validateVisualJsonValue(data.value, VISUAL_MAX_STATE_DEPTH, VISUAL_MAX_STATE_BYTES)
        if (!checked.ok) {
          setError(t('block.visualStateRejected'))
          return
        }
        localSavedInMountRef.current = true
        onSaveStateRef.current(checked.serialized)
        track('visual.state_save')
      } else if (data.type === 'emitAction') {
        if (pending.current || !canRequest.current || frame.closest('[hidden], [inert]')) return
        const raw = data.value
        if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return
        const rec = raw as { action?: unknown; payload?: unknown; userActivated?: unknown }
        if (rec.userActivated !== true || typeof rec.action !== 'string') {
          track('visual.action_blocked')
          return
        }
        const actionName = rec.action.trim()
        if (!actionName || !actionsRef.current?.includes(actionName)) {
          track('visual.action_blocked')
          return
        }
        const now = Date.now()
        const recent = actionTimestampsRef.current.filter(ts => now - ts < 60_000)
        const last = recent[recent.length - 1]
        if ((last !== undefined && now - last < VISUAL_ACTION_MIN_INTERVAL_MS) || recent.length >= VISUAL_ACTION_MAX_PER_MINUTE) {
          actionTimestampsRef.current = recent
          setError(t('block.visualRateLimited'))
          track('visual.action_blocked')
          return
        }
        const checkedPayload = validateVisualJsonValue(
          rec.payload === undefined ? {} : rec.payload,
          VISUAL_MAX_STATE_DEPTH,
          VISUAL_MAX_ACTION_PAYLOAD_BYTES,
        )
        if (!checkedPayload.ok) {
          setError(t('block.visualPayloadRejected'))
          track('visual.action_blocked')
          return
        }
        recent.push(now)
        actionTimestampsRef.current = recent
        setError('')
        pending.current = true
        reset()
        setRequest({ name: actionName, payload: checkedPayload.parsed })
        announce(`${actionName} ${t('block.visualConfirm')}`)
      }
    }
    view.addEventListener('message', receive)
    const changes = new view.MutationObserver(sendTheme)
    const themeAttributes = { attributes: true, attributeFilter: ['class', 'style', 'data-ds-dark-theme'] }
    changes.observe(owner.body, themeAttributes)
    changes.observe(owner.documentElement, themeAttributes)
    return () => {
      if (loadTimer !== undefined) clearTimeout(loadTimer)
      frameReadyRef.current = false
      localSavedInMountRef.current = false
      lastRestoredStateRef.current = undefined
      changes.disconnect()
      view.removeEventListener('message', receive)
    }
  }, [announce, id, reset, maxHeight, sendRestoreState])

  useLayoutEffect(() => {
    if (!frameReadyRef.current || localSavedInMountRef.current || savedState === undefined) return
    sendRestoreState()
  }, [savedState, sendRestoreState])
  const showRequest = request !== undefined && requestEnabled
  useEffect(() => {
    if (showRequest) cancelBtnRef.current?.focus({ preventScroll: true })
  }, [showRequest])
  const cancel = () => {
    if (delivery.sending) return
    if (requestRef.current?.contains(document.activeElement)) {
      frameRef.current?.focus({ preventScroll: true })
    }
    pending.current = false
    setRequest(undefined)
    reset()
    clearLiveStatus()
  }
  const onRequestKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return
    if (event.key !== 'Escape') return
    event.preventDefault()
    event.stopPropagation()
    cancel()
  }
  const confirm = () => {
    if (!request || !onAction || !actions?.includes(request.name) || delivery.sending) return
    if (frameRef.current?.closest('[hidden], [inert]')) return
    delivery.dispatch(() => onAction(request.name, {
      type: 'visual',
      ...(id ? { id } : {}),
      payload: request.payload,
    }))
  }
  const deliveryError = delivery.phase === 'unavailable'
    ? t('block.action.unavailable')
    : delivery.phase === 'failed'
      ? t('block.action.failed')
      : ''
  const alertMessage = error
    ? t('block.visualError', { message: '' })
    : timedOut
      ? t('block.visualTimeout')
      : ''
  const frameClassName = height === undefined ? `${css.frame} ${css.framePending}` : css.frame
  return <>
    <iframe ref={frameRef} title={title} className={frameClassName} data-genui-visual-pending={height === undefined ? '' : undefined}
      sandbox="allow-scripts" referrerPolicy="no-referrer" srcDoc={doc} style={{ height }} />
    {alertMessage && <ErrorNotice message={alertMessage} detail={error} />}
    {request && requestEnabled && (
      <div ref={requestRef} className={css.request} data-genui-visual-request onKeyDown={onRequestKeyDown}>
        <div className={css.heading}><bdi>{request.name}</bdi> <span>{t('block.visualConfirm')}</span></div>
        <RequestPreview payload={request.payload} />
        {deliveryError && <ErrorNotice message={deliveryError} detail={delivery.error ?? ''} retry={delivery.canRetry ? delivery.retry : undefined} />}
        <div className={css.actions}>
          <button ref={cancelBtnRef} className={`${blockCss.button} ${blockCss.small}`} type="button" disabled={delivery.sending} onClick={cancel}>
            {t('block.visualCancel')}
          </button>
          {!deliveryError && (
            <button className={`${blockCss.button} ${blockCss.small} ${blockCss.primary}`} type="button" disabled={delivery.sending} onClick={confirm}>
              {delivery.sending ? t('block.action.sending') : t('block.visualSend')}
            </button>
          )}
        </div>
      </div>
    )}
    {delivery.phase === 'sent' && <span className={css.receipt}>{t(delivery.legacy ? 'block.triggered' : 'block.action.sentPlain')}</span>}
    <StatusAnnouncer message={liveMessage} />
  </>
}

/** Live file reads are isolated here. Standalone exports never mount this component. */
function FileVisual({
  node,
  onAction,
  answers,
}: {
  node: GenuiVisual
  onAction?: GenuiBlockProps['onAction'] | undefined
  answers?: AnswersState | undefined
}) {
  const hostFile = node.file === undefined
  const file = node.file ?? node.src!
  const [state, setState] = useState<
    | { phase: 'loading' }
    | { phase: 'error'; kind: 'offline' | 'timeout' | 'failed'; detail: string }
    | { phase: 'ready'; html: string }
  >({ phase: 'loading' })

  useEffect(() => {
    let alive = true
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), VISUAL_LOAD_TIMEOUT_MS)
    setState({ phase: 'loading' })
    fetchVisualFile(file, controller.signal, hostFile).then((html) => {
      if (alive) setState({ phase: 'ready', html })
    }).catch((error: unknown) => {
      if (!alive) return
      if (controller.signal.aborted) {
        track('visual.timeout')
        setState({ phase: 'error', kind: 'timeout', detail: file })
        return
      }
      const offline = error instanceof VisualFileError && error.status === 0
      const detail = offline
        ? file
        : error instanceof VisualFileError
          ? `${file} · HTTP ${error.status}`
          : `${file} · ${error instanceof Error ? error.message : String(error)}`
      setState({ phase: 'error', kind: offline ? 'offline' : 'failed', detail })
    }).finally(() => clearTimeout(timer))
    return () => {
      alive = false
      clearTimeout(timer)
      controller.abort()
    }
  }, [file, hostFile])

  if (state.phase === 'loading') return <div role="status">{t('block.visualLoading')}</div>
  if (state.phase === 'error') {
    const message = state.kind === 'offline'
      ? t('block.visualOfflineNotice')
      : state.kind === 'timeout'
        ? t('block.visualTimeout')
        : t('block.visualFileError', { message: state.detail })
    return <ErrorNotice message={message} detail={state.kind === 'offline' || state.kind === 'timeout' ? state.detail : ''} />
  }

  return <VisualContent html={state.html} node={node} onAction={onAction} answers={answers} />
}

function VisualContent({ node, html, onAction, answers }: {
  node: GenuiVisual
  html: string
  onAction?: GenuiBlockProps['onAction'] | undefined
  answers?: AnswersState | undefined
}) {
  const stable = answers?.stableVisualSlot === true
  const source = visualSource(node)
  const slot = node.id ? visualStateSlot(node.id, source, stable) : undefined
  const savedState = node.id ? resolveVisualState(answers?.visualStates, node.id, source, stable) : undefined
  const onSaveState = slot !== undefined && answers?.setVisualState
    ? (serialized: string) => answers.setVisualState?.(slot, serialized)
    : undefined
  return <VisualFrame
    key={JSON.stringify([node.id, source, node.actions])}
    html={html}
    title={node.title || t('block.visualLabel')}
    {...(node.html === undefined ? { maxHeight: GENUI_LIMITS.maxVisualFileHeight } : {})}
    id={node.id}
    actions={node.actions}
    onAction={answers?.locked ? undefined : onAction}
    savedState={savedState}
    onSaveState={answers?.locked ? undefined : onSaveState}
  />
}

export function VisualNode({
  node,
  onAction,
  answers,
}: {
  node: GenuiVisual
  onAction?: GenuiBlockProps['onAction'] | undefined
  answers?: AnswersState | undefined
}) {
  const fileUrl = useSyncExternalStore(subscribeGenuiBaseUrl, () =>
    node.file === undefined ? (node.src ?? '') : visualFileUrl(node.file), () => '')
  const inlineHtml = typeof node.html === 'string' && node.html.length <= GENUI_LIMITS.maxCode && node.html.trim() ? node.html : undefined
  const html = fileUrl ? getGenuiVisualOverride(visualSource(node)) : inlineHtml

  return <div data-genui-visual>
    {node.title && <div className={blockCss.echartTitle}>{renderInline(node.title)}</div>}
    {html !== undefined
      ? <VisualContent html={html} node={node} onAction={onAction} answers={answers} />
      : !fileUrl
        ? <ErrorNotice message={t('block.visualInvalid', { max: GENUI_LIMITS.maxCode })} />
        : isStandaloneVisualMode()
          ? <ErrorNotice message={t('block.visualOfflineNotice')} detail={node.file ?? node.src ?? ''} />
          : <FileVisual key={fileUrl} node={node} onAction={onAction} answers={answers} />}
  </div>
}
