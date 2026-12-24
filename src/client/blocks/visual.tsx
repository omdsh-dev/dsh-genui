import { ErrorNotice } from '../ErrorNotice.tsx'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { getLocale, t } from '../i18n/index.ts'
import { renderInline } from '../inline.ts'
import { GENUI_LIMITS } from '../genui-runtime/limits.ts'
import { genuiVisualHtml } from '../media-overrides.ts'
import { MAX_STANDALONE_VISUAL_BYTES } from '../artifact/media.ts'
import type { GenuiVisual } from '../spec.ts'
import type { AnswersState, GenuiBlockProps } from './state.ts'
import { buildVisualDocument, VISUAL_BRIDGE } from './visual-document.ts'
import { useActionDelivery } from './use-action-delivery.ts'
import {
  validateVisualJsonValue,
  VISUAL_ACTION_MAX_PER_MINUTE,
  VISUAL_ACTION_MIN_INTERVAL_MS,
  VISUAL_MAX_ACTION_PAYLOAD_BYTES,
  VISUAL_MAX_STATE_BYTES,
  VISUAL_MAX_STATE_DEPTH,
  visualStateSlot,
} from './visual-state.ts'
import blockCss from '../GenuiBlock.module.css'
import css from './visual.module.css'

export const VISUAL_LOAD_TIMEOUT_MS = 8_000

function VisualFileFrame({ src, title }: { src: string; title: string }) {
  const embedded = genuiVisualHtml(src)
  const [state, setState] = useState<{ status: 'loading' | 'ready' | 'degraded'; html?: string }>(
    () => embedded !== undefined ? { status: 'ready', html: embedded } : { status: 'loading' },
  )

  useEffect(() => {
    if (embedded !== undefined) {
      setState({ status: 'ready', html: embedded })
      return
    }
    let alive = true
    const load = async (): Promise<void> => {
      try {
        const base = new URL(document.baseURI)
        const url = new URL(src, base)
        if (url.protocol !== base.protocol || url.host !== base.host) {
          if (alive) setState({ status: 'degraded' })
          return
        }
        const response = await fetch(url.href, { credentials: 'same-origin' })
        if (!response.ok) {
          if (alive) setState({ status: 'degraded' })
          return
        }
        const bytes = new Uint8Array(await response.arrayBuffer())
        if (bytes.byteLength > MAX_STANDALONE_VISUAL_BYTES) {
          if (alive) setState({ status: 'degraded' })
          return
        }
        const html = new TextDecoder().decode(bytes)
        if (alive) setState(html.trim() ? { status: 'ready', html } : { status: 'degraded' })
      } catch {
        if (alive) setState({ status: 'degraded' })
      }
    }
    void load()
    return () => { alive = false }
  }, [src, embedded])

  if (state.status === 'ready' && state.html !== undefined) {
    return <VisualFrame key={state.html} html={state.html} title={title} />
  }
  if (state.status === 'loading') {
    return <div className={blockCss.echartHint}>{t('block.visualLoading')}</div>
  }
  return <div role="status" data-genui-visual-degraded>{t('block.visualOfflineNotice')}</div>
}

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
  id?: string | undefined
  actions?: readonly string[] | undefined
  onAction?: GenuiBlockProps['onAction'] | undefined
  savedState?: string | undefined
  onSaveState?: ((serialized: string) => void) | undefined
}

function VisualFrame({ html, title, id, actions, onAction, savedState, onSaveState }: VisualFrameProps) {
  const frameRef = useRef<HTMLIFrameElement>(null)
  const [height, setHeight] = useState<number>()
  const [error, setError] = useState('')
  const [timedOut, setTimedOut] = useState(false)
  const [request, setRequest] = useState<VisualRequest>()
  const pending = useRef(false)
  const delivery = useActionDelivery({ clearSentAfterMs: 2000 })
  // The sandbox can request a preview. Only a separate host button can send it.
  // Keep a single immutable request until the user cancels or delivery succeeds.
  useLayoutEffect(() => {
    if (delivery.phase === 'sent') {
      pending.current = false
      setRequest(undefined)
    }
  }, [delivery.phase])
  const locale = getLocale()
  const genericLabel = t('block.visualLabel')
  const doc = useMemo(() => buildVisualDocument(html, genericLabel, locale), [html, genericLabel, locale])

  const savedStateRef = useRef(savedState)
  savedStateRef.current = savedState
  const onSaveStateRef = useRef(onSaveState)
  onSaveStateRef.current = onSaveState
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

  useLayoutEffect(() => {
    const frame = frameRef.current!
    const owner = frame.ownerDocument
    const view = owner.defaultView!
    let loadTimer: ReturnType<typeof setTimeout> | undefined = setTimeout(() => {
      loadTimer = undefined
      setTimedOut(true)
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
    function sendRestoreState() {
      const raw = savedStateRef.current
      if (!id || raw === undefined) return
      try {
        const parsed = JSON.parse(raw) as unknown
        frame.contentWindow?.postMessage({ bridge: VISUAL_BRIDGE, type: 'restoreState', value: parsed }, '*')
      } catch {
        // Corrupt stored snapshot is ignored; visual starts fresh.
      }
    }
    function receive(event: MessageEvent) {
      const data = event.data
      if (event.source !== frame.contentWindow || event.origin !== 'null' || data?.bridge !== VISUAL_BRIDGE) return
      if (data.type === 'ready') {
        clearLoadTimer()
        sendTheme()
        sendRestoreState()
      } else if (data.type === 'height' && typeof data.value === 'number' && Number.isFinite(data.value) && data.value >= 0) {
        clearLoadTimer()
        // Use the live HTML bridge's scrollable frame ceiling for oversized content.
        setHeight(Math.min(4096, Math.ceil(data.value)))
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
        onSaveStateRef.current(checked.serialized)
      } else if (data.type === 'emitAction') {
        if (pending.current || !canRequest.current || frame.closest('[hidden], [inert]')) return
        const raw = data.value
        if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return
        const rec = raw as { action?: unknown; payload?: unknown; userActivated?: unknown }
        if (rec.userActivated !== true || typeof rec.action !== 'string') return
        const actionName = rec.action.trim()
        if (!actionName || !actionsRef.current?.includes(actionName)) return
        const now = Date.now()
        const recent = actionTimestampsRef.current.filter(ts => now - ts < 60_000)
        const last = recent[recent.length - 1]
        if ((last !== undefined && now - last < VISUAL_ACTION_MIN_INTERVAL_MS) || recent.length >= VISUAL_ACTION_MAX_PER_MINUTE) {
          actionTimestampsRef.current = recent
          setError(t('block.visualRateLimited'))
          return
        }
        const checkedPayload = validateVisualJsonValue(
          rec.payload === undefined ? {} : rec.payload,
          VISUAL_MAX_STATE_DEPTH,
          VISUAL_MAX_ACTION_PAYLOAD_BYTES,
        )
        if (!checkedPayload.ok) {
          setError(t('block.visualPayloadRejected'))
          return
        }
        recent.push(now)
        actionTimestampsRef.current = recent
        setError('')
        pending.current = true
        reset()
        setRequest({ name: actionName, payload: checkedPayload.parsed })
      }
    }
    view.addEventListener('message', receive)
    const changes = new view.MutationObserver(sendTheme)
    const themeAttributes = { attributes: true, attributeFilter: ['class', 'style', 'data-ds-dark-theme'] }
    changes.observe(owner.body, themeAttributes)
    changes.observe(owner.documentElement, themeAttributes)
    return () => {
      if (loadTimer !== undefined) clearTimeout(loadTimer)
      changes.disconnect()
      view.removeEventListener('message', receive)
    }
  }, [id, reset])
  const cancel = () => {
    if (delivery.sending) return
    pending.current = false
    setRequest(undefined)
    reset()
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
      <div className={css.request} data-genui-visual-request>
        <div className={css.heading} role="status"><bdi>{request.name}</bdi> <span>{t('block.visualConfirm')}</span></div>
        <RequestPreview payload={request.payload} />
        {deliveryError && <ErrorNotice message={deliveryError} detail={delivery.error ?? ''} retry={delivery.canRetry ? delivery.retry : undefined} />}
        <div className={css.actions}>
          <button className={`${blockCss.button} ${blockCss.small}`} type="button" disabled={delivery.sending} onClick={cancel}>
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
    {delivery.phase === 'sent' && <span role="status" className={css.receipt}>{t(delivery.legacy ? 'block.triggered' : 'block.action.sentPlain')}</span>}
  </>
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
  const title = node.title || t('block.visualLabel')
  const slot = node.id && typeof node.html === 'string' ? visualStateSlot(node.id, node.html) : undefined
  const savedState = slot !== undefined ? answers?.visualStates?.[slot] : undefined
  const onSaveState = slot !== undefined && answers?.setVisualState
    ? (serialized: string) => answers.setVisualState?.(slot, serialized)
    : undefined
  return <div data-genui-visual>
    {node.title && <div className={blockCss.echartTitle}>{renderInline(node.title)}</div>}
    {typeof node.html === 'string' && node.html.length <= GENUI_LIMITS.maxCode && node.html.trim()
      ? <VisualFrame
          key={JSON.stringify([node.id, node.html, node.actions])}
          html={node.html}
          title={title}
          id={node.id}
          actions={node.actions}
          onAction={answers?.locked ? undefined : onAction}
          savedState={savedState}
          onSaveState={answers?.locked ? undefined : onSaveState}
        />
      : typeof node.src === 'string' && node.src.trim()
        ? <VisualFileFrame key={node.src} src={node.src} title={title} />
        : <ErrorNotice message={t('block.visualInvalid', { max: GENUI_LIMITS.maxCode })} />}
  </div>
}
