/**
 * `qrcode` node: a QR code drawn as SVG in the browser. `content` encodes
 * locally; `scan` asks the host for a session-bound scan URL and encodes that
 * instead, so scanning with a phone delivers the configured message into the
 * owning session.
 * @module @changfenhuang/dsh-genui/client/blocks/qrcode
 */
import { useEffect, useState, type ReactNode } from 'react'
import { genuiUrl } from '../base-url.ts'
import { track } from '../usage.ts'
import { QRCodeSVG } from 'qrcode.react'
import blockCss from '../GenuiBlock.module.css'
import css from './qrcode.module.css'
import { renderInline } from '../inline.ts'
import { useT } from '../i18n/index.ts'
import { useGenuiSessionId } from '../action-context.ts'
import type { GenuiQrcode } from '../spec.ts'

/** Host route minting a session-bound scan token (authenticated web client). */
const MINT_ROUTE = '/api/genui/qr/mint'
const MIN_SIZE = 64
const MAX_SIZE = 512

type MintState =
  | { readonly status: 'idle' }
  | { readonly status: 'ready'; readonly url: string }
  | { readonly status: 'error' }

/**
 * Render one `qrcode` node.
 * @param props.node - validated qrcode component.
 * @returns the framed QR code, optional label/caption, and scan status note.
 */
export function QrcodeNode({ node }: { node: GenuiQrcode }): ReactNode {
  const t = useT()
  const sessionId = useGenuiSessionId()
  const scan = node.scan
  const scanMessage = scan?.message
  const scanOnce = scan?.once !== false
  const size = Math.min(MAX_SIZE, Math.max(MIN_SIZE, Math.round(node.size ?? 180)))
  const scanKey = scan === undefined || sessionId === undefined || scanMessage === undefined
    ? undefined
    : JSON.stringify([sessionId, scanMessage, scanOnce])
  const [approved, setApproved] = useState<string>()
  const [minted, setMinted] = useState<{ readonly key: string; readonly state: MintState } | undefined>(undefined)

  useEffect(() => {
    if (scanKey === undefined || sessionId === undefined || scanMessage === undefined || approved !== scanKey) return
    const controller = new AbortController()
    setMinted({ key: scanKey, state: { status: 'idle' } })
    void fetch(genuiUrl(MINT_ROUTE), {
      method: 'POST',
      credentials: 'include',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sessionId, message: scanMessage, once: scanOnce }),
      signal: controller.signal,
    }).then(async (response) => {
      if (!response.ok) throw new Error(`qr mint answered HTTP ${response.status}`)
      const body = await response.json() as { url?: unknown }
      if (typeof body.url !== 'string' || body.url === '') throw new Error('qr mint returned no url')
      return body.url
    }).then((url) => {
      if (controller.signal.aborted) return
      track('qr.link_ready')
      setMinted({ key: scanKey, state: { status: 'ready', url } })
    }).catch(() => {
      if (controller.signal.aborted) return
      track('qr.link_failed')
      setMinted({ key: scanKey, state: { status: 'error' } })
    })
    return () => controller.abort()
  }, [approved, scanKey, sessionId, scanMessage, scanOnce])

  const current: MintState = scanKey === undefined
    ? { status: 'idle' }
    : minted?.key === scanKey
      ? minted.state
      : { status: 'idle' }
  const scanRequested = scan !== undefined
  const scanUnavailable = scanRequested && sessionId === undefined
  const scanFailed = current.status === 'error'
  const payload = current.status === 'ready' ? current.url : node.content
  const label = node.alt ?? node.caption ?? t('block.qrcode')
  const pending = scanKey !== undefined && current.status === 'idle'
  // Version 40 at error correction M holds at most 2331 bytes in byte mode.
  const tooLong = !pending && new TextEncoder().encode(payload).length > 2331

  return (
    <figure className={`${blockCss.media} ${css.figure}`} data-qrcode>
      {node.alt !== undefined && <figcaption className={blockCss.mediaLabel}>{renderInline(node.alt)}</figcaption>}
      {scanKey && <div className={css.note}>
        {t(scanOnce ? 'block.qrcodeOnce' : 'block.qrcodeRepeat')}
        <div className={css.message}>{scanMessage}</div>
      </div>}
      {tooLong ? <div role="alert" className={css.error}>{t('block.qrcodeLong')}</div>
        : pending && approved !== scanKey
        ? <button type="button" className={css.approve} onClick={() => setApproved(scanKey)}>{t('block.qrcodeApprove')}</button>
        : pending ? (
          <div className={`${css.loading} ${css.locked}`} style={{ width: size, height: size }} role="status">
            {t('block.qrcodeLoading')}
          </div>
        )
        : (
          <div className={css.frame}>
            <QRCodeSVG
              className={css.svg}
              value={payload}
              size={size}
              level="M"
              marginSize={4}
              bgColor="#ffffff"
              fgColor="#000000"
              title={label}
              role="img"
              aria-label={label}
            />
          </div>
        )}
      {node.caption !== undefined && node.caption !== node.alt
        && <figcaption className={blockCss.mediaCaption}>{renderInline(node.caption)}</figcaption>}
      {scanUnavailable && <div className={css.note} role="status">{t('block.qrcodeUnavailable')}</div>}
      {scanFailed && <div className={`${css.note} ${css.error}`} role="alert">{t('block.qrcodeError')}</div>}
    </figure>
  )
}
