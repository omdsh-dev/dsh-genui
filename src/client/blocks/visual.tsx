import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { getLocale, t } from '../i18n/index.ts'
import { renderInline } from '../inline.ts'
import { GENUI_LIMITS } from '../genui-runtime/limits.ts'
import type { GenuiVisual } from '../spec.ts'
import { buildVisualDocument, VISUAL_BRIDGE } from './visual-document.ts'
import blockCss from '../GenuiBlock.module.css'
import css from './visual.module.css'

function VisualFrame({ html, title }: { html: string; title: string }) {
  const frameRef = useRef<HTMLIFrameElement>(null)
  const [height, setHeight] = useState<number>()
  const [error, setError] = useState('')
  const locale = getLocale()
  const genericLabel = t('block.visualLabel')
  const doc = useMemo(() => buildVisualDocument(html, genericLabel, locale), [html, genericLabel, locale])

  useLayoutEffect(() => {
    const frame = frameRef.current!
    const owner = frame.ownerDocument
    const view = owner.defaultView!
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
      if (data.type === 'ready') sendTheme()
      if (data.type === 'height' && typeof data.value === 'number' && Number.isFinite(data.value) && data.value >= 0) {
        // Use the live HTML bridge's scrollable frame ceiling for oversized content.
        setHeight(Math.min(4096, Math.ceil(data.value)))
      }
      if (data.type === 'error' && typeof data.value === 'string') setError(data.value.slice(0, 800))
    }
    view.addEventListener('message', receive)
    const changes = new view.MutationObserver(sendTheme)
    const themeAttributes = { attributes: true, attributeFilter: ['class', 'style', 'data-ds-dark-theme'] }
    changes.observe(owner.body, themeAttributes)
    changes.observe(owner.documentElement, themeAttributes)
    return () => { changes.disconnect(); view.removeEventListener('message', receive) }
  }, [])
  return <>
    <iframe ref={frameRef} title={title} className={css.frame} sandbox="allow-scripts"
      referrerPolicy="no-referrer" srcDoc={doc} style={{ height }} />
    {error && <div role="alert">{t('block.visualError', { message: error })}</div>}
  </>
}

export function VisualNode({ node }: { node: GenuiVisual }) {
  return <div data-genui-visual>
    {node.title && <div className={blockCss.echartTitle}>{renderInline(node.title)}</div>}
    {typeof node.html === 'string' && node.html.length <= GENUI_LIMITS.maxCode && node.html.trim()
      ? <VisualFrame key={node.html} html={node.html} title={node.title || t('block.visualLabel')} />
      : <div role="alert">{t('block.visualInvalid', { max: GENUI_LIMITS.maxCode })}</div>}
  </div>
}
