import { useEffect } from 'react'
import { useT } from '../i18n/index.ts'
import { StatusAnnouncer, useLiveStatus } from './live-status.tsx'
import css from './ViewportControls.module.css'

export interface ViewportControlsProps {
  /** 工具栏无障碍名称，默认使用本地化“视口控制”。 */
  ariaLabel?: string
  /** 方向控制语义：平移（Plot / Mermaid）或旋转（Scene3D）。 */
  mode?: 'pan' | 'rotate'
  onPanLeft?: () => void
  onPanRight?: () => void
  onPanUp?: () => void
  onPanDown?: () => void
  onZoomOut?: () => void
  onZoomIn?: () => void
  onReset?: () => void
  resetDisabled?: boolean
  /** 视口状态变化摘要，将自动按 300ms 防抖播报给屏幕阅读器。 */
  statusMessage?: string | undefined
  className?: string | undefined
}

/**
 * 共享紧凑视口控制栏原语：
 * 为函数图像、Mermaid 缩放视图与 3D 场景提供一致的单点点击替代操作及防抖实时状态播报。
 */
export function ViewportControls({
  ariaLabel,
  mode = 'pan',
  onPanLeft,
  onPanRight,
  onPanUp,
  onPanDown,
  onZoomOut,
  onZoomIn,
  onReset,
  resetDisabled = false,
  statusMessage,
  className,
}: ViewportControlsProps) {
  const t = useT()
  const { message, announce } = useLiveStatus({ debounceMs: 300 })

  useEffect(() => {
    if (statusMessage !== undefined && statusMessage !== '') {
      announce(statusMessage)
    }
  }, [announce, statusMessage])

  const leftLabel = t(mode === 'rotate' ? 'viewport.rotateLeft' : 'viewport.panLeft')
  const rightLabel = t(mode === 'rotate' ? 'viewport.rotateRight' : 'viewport.panRight')
  const upLabel = t(mode === 'rotate' ? 'viewport.rotateUp' : 'viewport.panUp')
  const downLabel = t(mode === 'rotate' ? 'viewport.rotateDown' : 'viewport.panDown')
  const hasDir = onPanLeft !== undefined || onPanRight !== undefined || onPanUp !== undefined || onPanDown !== undefined
  const hasZoom = onZoomOut !== undefined || onZoomIn !== undefined

  return (
    <details className={css.disclosure} onKeyDown={event => {
      if (event.key !== 'Escape' || !event.currentTarget.open) return
      // Native <dialog> also handles Escape as a default action.
      event.preventDefault()
      event.stopPropagation()
      event.currentTarget.open = false
      event.currentTarget.querySelector('summary')?.focus()
    }}>
      <summary>{t('viewport.view')}</summary>
      <div
      className={className ? `${css.toolbar} ${className}` : css.toolbar}
      role="toolbar"
      aria-label={ariaLabel ?? t('viewport.controls')}
    >
      {hasDir && (
        <span className={css.group}>
          {onPanLeft !== undefined && (
            <button type="button" className={css.btn} aria-label={leftLabel} title={leftLabel} onClick={onPanLeft}>
              <span aria-hidden="true">←</span>
            </button>
          )}
          {onPanUp !== undefined && (
            <button type="button" className={css.btn} aria-label={upLabel} title={upLabel} onClick={onPanUp}>
              <span aria-hidden="true">↑</span>
            </button>
          )}
          {onPanDown !== undefined && (
            <button type="button" className={css.btn} aria-label={downLabel} title={downLabel} onClick={onPanDown}>
              <span aria-hidden="true">↓</span>
            </button>
          )}
          {onPanRight !== undefined && (
            <button type="button" className={css.btn} aria-label={rightLabel} title={rightLabel} onClick={onPanRight}>
              <span aria-hidden="true">→</span>
            </button>
          )}
        </span>
      )}
      {hasZoom && (
        <span className={css.group}>
          {onZoomOut !== undefined && (
            <button type="button" className={css.btn} aria-label={t('viewport.zoomOut')} title={t('viewport.zoomOut')} onClick={onZoomOut}>
              <span aria-hidden="true">−</span>
            </button>
          )}
          {onZoomIn !== undefined && (
            <button type="button" className={css.btn} aria-label={t('viewport.zoomIn')} title={t('viewport.zoomIn')} onClick={onZoomIn}>
              <span aria-hidden="true">+</span>
            </button>
          )}
        </span>
      )}
      {onReset !== undefined && (
        <button
          type="button"
          className={css.btn}
          aria-label={t('viewport.reset')}
          title={t('viewport.reset')}
          disabled={resetDisabled}
          onClick={onReset}
        >
          {t('viewport.reset')}
        </button>
      )}
      <StatusAnnouncer message={message} politeness="polite" />
      </div>
    </details>
  )
}
