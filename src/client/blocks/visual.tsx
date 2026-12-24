import { ErrorNotice } from '../ErrorNotice.tsx'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { getLocale, t } from '../i18n/index.ts'
import { renderInline } from '../inline.ts'
import { GENUI_LIMITS } from '../genui-runtime/limits.ts'
import { genuiVisualHtml } from '../media-overrides.ts'
import { MAX_STANDALONE_VISUAL_BYTES } from '../artifact/media.ts'
import type { GenuiVisual } from '../spec.ts'
import { buildVisualDocument, VISUAL_BRIDGE } from './visual-document.ts'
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

function VisualFrame({ html, title }: { html: string; title: string }) {
  const frameRef = useRef<HTMLIFrameElement>(null)
  const [height, setHeight] = useState<number>()
  const [error, setError] = useState('')
  const [timedOut, setTimedOut] = useState(false)
  const locale = getLocale()
  const genericLabel = t('block.visualLabel')
  const doc = useMemo(() => buildVisualDocument(html, genericLabel, locale), [html, genericLabel, locale])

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
    function receive(event: MessageEvent) {
      const data = event.data
      if (event.source !== frame.contentWindow || event.origin !== 'null' || data?.bridge !== VISUAL_BRIDGE) return
      if (data.type === 'ready') {
        clearLoadTimer()
        sendTheme()
      }
      if (data.type === 'height' && typeof data.value === 'number' && Number.isFinite(data.value) && data.value >= 0) {
        clearLoadTimer()
        // Use the live HTML bridge's scrollable frame ceiling for oversized content.
        setHeight(Math.min(4096, Math.ceil(data.value)))
      }
      if (data.type === 'error' && typeof data.value === 'string') {
        clearLoadTimer()
        setError(data.value.slice(0, 800))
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

export function VisualNode({ node }: { node: GenuiVisual }) {
  const title = node.title || t('block.visualLabel')
  return <div data-genui-visual>
    {node.title && <div className={blockCss.echartTitle}>{renderInline(node.title)}</div>}
    {typeof node.html === 'string' && node.html.length <= GENUI_LIMITS.maxCode && node.html.trim()
      ? <VisualFrame key={node.html} html={node.html} title={title} />
      : typeof node.src === 'string' && node.src.trim()
        ? <VisualFileFrame key={node.src} src={node.src} title={title} />
        : <ErrorNotice message={t('block.visualInvalid', { max: GENUI_LIMITS.maxCode })} />}
  </div>
}
