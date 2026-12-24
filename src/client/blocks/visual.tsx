import { ErrorNotice } from '../ErrorNotice.tsx'
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { getLocale, t } from '../i18n/index.ts'
import { renderInline } from '../inline.ts'
import { GENUI_LIMITS } from '../genui-runtime/limits.ts'
import type { GenuiVisual } from '../spec.ts'
import type { AnswersState, GenuiBlockProps } from './state.ts'
import {
  buildVisualDocument,
  validateVisualJsonValue,
  VISUAL_ACTION_MAX_PER_MINUTE,
  VISUAL_ACTION_MIN_INTERVAL_MS,
  VISUAL_BRIDGE,
  VISUAL_MAX_ACTION_PAYLOAD_BYTES,
  VISUAL_MAX_STATE_BYTES,
  VISUAL_MAX_STATE_DEPTH,
  visualStateSlot,
} from './visual-document.ts'
import blockCss from '../GenuiBlock.module.css'
import css from './visual.module.css'

export const VISUAL_LOAD_TIMEOUT_MS = 8_000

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
  const locale = getLocale()
  const genericLabel = t('block.visualLabel')
  const doc = useMemo(() => buildVisualDocument(html, genericLabel, locale), [html, genericLabel, locale])

  const savedStateRef = useRef(savedState)
  savedStateRef.current = savedState
  const onSaveStateRef = useRef(onSaveState)
  onSaveStateRef.current = onSaveState
  const onActionRef = useRef(onAction)
  onActionRef.current = onAction
  const actionsRef = useRef(actions)
  actionsRef.current = actions
  const idRef = useRef(id)
  idRef.current = id
  const actionTimestampsRef = useRef<number[]>([])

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
      if (!idRef.current || raw === undefined) return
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
        if (!idRef.current || onSaveStateRef.current === undefined) return
        const checked = validateVisualJsonValue(data.value, VISUAL_MAX_STATE_DEPTH, VISUAL_MAX_STATE_BYTES)
        if (!checked.ok) {
          setError(t('block.visualStateRejected'))
          return
        }
        onSaveStateRef.current(checked.serialized)
      } else if (data.type === 'emitAction') {
        const allowlist = actionsRef.current
        const handler = onActionRef.current
        if (!handler || !allowlist || allowlist.length === 0) return
        const raw = data.value
        if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return
        const rec = raw as { action?: unknown; payload?: unknown; userActivated?: unknown }
        if (rec.userActivated !== true || typeof rec.action !== 'string') return
        const actionName = rec.action.trim()
        if (!actionName || !allowlist.includes(actionName)) return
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
        handler(actionName, {
          type: 'visual',
          ...(idRef.current ? { id: idRef.current } : {}),
          payload: checkedPayload.parsed,
        })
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
  }, [])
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
  const slot = node.id ? visualStateSlot(node.id, node.html) : undefined
  const savedState = slot !== undefined ? answers?.visualStates?.[slot] : undefined
  const onSaveState = slot !== undefined && answers?.setVisualState
    ? (serialized: string) => answers.setVisualState?.(slot, serialized)
    : undefined
  return <div data-genui-visual>
    {node.title && <div className={blockCss.echartTitle}>{renderInline(node.title)}</div>}
    {typeof node.html === 'string' && node.html.length <= GENUI_LIMITS.maxCode && node.html.trim()
      ? <VisualFrame
          key={node.html}
          html={node.html}
          title={node.title || t('block.visualLabel')}
          id={node.id}
          actions={node.actions}
          onAction={onAction}
          savedState={savedState}
          onSaveState={onSaveState}
        />
      : <ErrorNotice message={t('block.visualInvalid', { max: GENUI_LIMITS.maxCode })} />}
  </div>
}
