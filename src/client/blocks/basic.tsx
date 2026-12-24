import { genuiMediaSrc } from '../media-overrides.ts'
/**
 * Basic display family: avatar palette, and the local click-feedback button
 * (the actionable-button chip). Used by the render dispatcher.
 * @module @changfenhuang/dsh-genui/client/blocks/basic
 */
import { renderInline } from '../inline.ts'
import { memo, useState, type ReactNode } from 'react'
import type { GenuiActionResult } from '../action-context.ts'
import css from '../GenuiBlock.module.css'
import { useT } from '../i18n/index.ts'
import type { GenuiAudio, GenuiVideo } from '../spec.ts'
import { useActionDelivery } from './use-action-delivery.ts'

/** Deterministic avatar color by name hash. Host static tokens ONLY —
 * design system v2: no off-brand hexes, the palette always matches the
 * theme's families (deepseek/blue/green/amber/red/neutral). */
const AVATAR_COLORS = [
  'var(--dsw-static-deepseek-400)',
  'var(--dsw-static-deepseek-450)',
  'var(--dsw-static-blue-450)',
  'var(--dsw-static-green-400)',
  'var(--dsw-static-amber-400)',
  'var(--dsw-static-red-400)',
  'var(--dsw-static-deepseek-300)',
  'var(--dsw-static-neutral-bluish-400)',
]

export function avatarColor(name: string): string {
  let h = 0
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0
  // The array is a literal with 8 entries; the index is always in range.
  return AVATAR_COLORS[h % AVATAR_COLORS.length]!
}

/** Button with real action delivery feedback:
 *  - Legacy synchronous `void` handlers show the brief "✓ 已触发" chip (1.4s).
 *  - Host receipt handlers (`Promise<GenuiActionResult>` / `GenuiActionResult`)
 *    lock the button while sending, confirm queued delivery ("✓ 已发送"), or
 *    unlock with a nearby error alert and one-click Retry on failure/unavailable. */
export function ClickFeedbackButton({ className, disabled, onClick, children }: {
  className: string
  disabled?: boolean
  onClick?: (() => void | GenuiActionResult | Promise<GenuiActionResult>) | undefined
  children: ReactNode
}) {
  const t = useT()
  const delivery = useActionDelivery({ clearSentAfterMs: 1400 })
  const errorMessage = delivery.phase === 'unavailable'
    ? t('block.action.unavailable')
    : delivery.phase === 'failed'
      ? (delivery.error !== undefined
        ? t('block.action.failedWithReason', { reason: delivery.error })
        : t('block.action.failed'))
      : null
  const statusText = delivery.sending
    ? t('block.action.sending')
    : delivery.phase === 'sent'
      ? (delivery.legacy ? t('block.triggeredPlain') : t('block.action.sentPlain'))
      : ''
  const button = (
    <button
      type="button"
      className={className}
      disabled={disabled || delivery.sending}
      aria-busy={delivery.sending || undefined}
      onClick={onClick === undefined ? undefined : () => delivery.dispatch(onClick)}
    >
      {children}
      {delivery.sending && <span className={css.btnSending} aria-hidden>{t('block.action.sending')}</span>}
      {delivery.phase === 'sent' && (
        <span className={css.btnSent} aria-hidden>
          {delivery.legacy ? t('block.triggered') : t('block.action.sent')}
        </span>
      )}
    </button>
  )
  if (errorMessage === null) {
    return (
      <>
        {button}
        {/* Live-region sibling: button content is atomic to screen readers, so
         * the confirmation announces from a hidden status region. */}
        <span className={css.visuallyHidden} role="status" aria-live="polite">{statusText}</span>
      </>
    )
  }
  const fullWidth = css.full !== undefined && className.split(/\s+/).includes(css.full)
  return (
    <div className={`${css.btnActionWrap}${fullWidth ? ` ${css.btnActionWrapFull}` : ''}`}>
      {button}
      <span className={css.visuallyHidden} role="status" aria-live="polite">{statusText}</span>
      <div className={css.actionError} role="alert">
        <span className={css.actionErrorText}>{errorMessage}</span>
        {delivery.canRetry && (
          <button
            type="button"
            className={css.actionRetryBtn}
            onClick={delivery.retry}
          >
            {t('block.action.retry')}
          </button>
        )}
      </div>
    </div>
  )
}

/** Native controls intentionally own play/pause/seek/volume. Model-authored
 * autoplay and controls hints are ignored: media starts only after the user
 * asks for it. */
export const AudioNode = memo(function AudioNode({ node }: { node: GenuiAudio }): ReactNode {
  const t = useT()
  const [failed, setFailed] = useState(false)
  return (
    <figure className={css.media}>
      {node.alt !== undefined && <figcaption className={css.mediaLabel}>{renderInline(node.alt)}</figcaption>}
      {failed
        ? <div className={css.mediaError} role="alert">{t('block.audioError')}</div>
        : <audio
            className={css.mediaPlayer}
            src={node.src}
            aria-label={node.alt ?? t('block.audio')}
            controls
            preload="metadata"
            loop={node.loop === true}
            onError={() => setFailed(true)}
          />}
    </figure>
  )
})

export const VideoNode = memo(function VideoNode({ node }: { node: GenuiVideo }): ReactNode {
  const t = useT()
  const [failed, setFailed] = useState(false)
  return (
    <figure className={css.media}>
      {node.alt !== undefined && <figcaption className={css.mediaLabel}>{renderInline(node.alt)}</figcaption>}
      {failed
        ? <div className={css.mediaError} role="alert">{t('block.videoError')}</div>
        : <video
            className={`${css.mediaPlayer} ${css.videoPlayer}`}
            src={node.src}
            poster={node.poster === undefined ? undefined : genuiMediaSrc(node.poster)}
            aria-label={node.alt ?? t('block.video')}
            controls
            preload="metadata"
            playsInline
            loop={node.loop === true}
            muted={node.muted === true}
            style={node.aspectRatio === undefined ? undefined : { aspectRatio: node.aspectRatio.replace(':', ' / ') }}
            onError={() => setFailed(true)}
          />}
    </figure>
  )
})
