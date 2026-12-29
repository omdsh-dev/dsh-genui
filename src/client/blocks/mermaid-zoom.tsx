import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type DialogHTMLAttributes, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode } from 'react'
import { useT } from '../i18n/index.ts'
import { ViewportControls, useViewportKeyboard } from '../a11y/index.ts'
import css from './mermaid-zoom.module.css'

export function ChartZoomButton({ onClick }: { onClick: () => void }) {
  const t = useT()
  const label = t('block.chartZoomOpen')
  return (
    <button
      type="button"
      className={css.chartActionBtn}
      aria-label={label}
      title={label}
      aria-haspopup="dialog"
      onClick={event => {
        if (document.activeElement !== event.currentTarget) event.currentTarget.focus({ preventScroll: true })
        onClick()
      }}
    >
      <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
        <path d="M6 2.5H2.5V6M10 2.5h3.5V6M6 13.5H2.5V10m7.5 3.5h3.5V10" />
      </svg>
    </button>
  )
}

/** One button click is 1.25x; the bounds keep a pathological wheel burst usable. */
const STEP = 1.25
const WHEEL_PIXELS_PER_STEP = 120
const MAX_WHEEL_PIXELS = 240
const WHEEL_BURST_INTERVAL_MS = 32
const MAX_WHEEL_BURST_PIXELS = 11
const WHEEL_PEAK_RETENTION = 0.995
const WHEEL_TAIL_THRESHOLD = 0.88
const FINE_WHEEL_PIXELS = 8
const FINE_WHEEL_GAIN = 0.75
const MIN_SCALE = 0.25
const MAX_SCALE = 8

interface MermaidZoomDialogProps {
  /** The same sanitized SVG string the card already shows; never re-rendered. */
  readonly html?: string | undefined
  /** Optional React content to display in the zoom stage (for non-HTML charts/images). */
  readonly children?: ReactNode
  /** Optional custom dialog title (defaults to block.mermaidZoom). */
  readonly title?: string | undefined
  readonly open: boolean
  readonly onClose: () => void
  readonly onExportPng?: (() => void | Promise<void>) | undefined
  readonly onExportSvg?: (() => void | Promise<void>) | undefined
}

interface DragState {
  pointerId: number
  startX: number
  startY: number
  originX: number
  originY: number
}

/**
 * Full-size viewer for one rendered Mermaid diagram.
 *
 * The dialog stays inside the block subtree rather than portalling to
 * document.body, so it inherits the host theme tokens (the same choice the
 * single-image viewer makes) and works unchanged in a standalone artifact.
 * Only CSS transforms move the diagram: no second mermaid.render, no bitmap.
 */
export function MermaidZoomDialog({ html, children, title, open, onClose, onExportPng, onExportSvg }: MermaidZoomDialogProps): ReactNode {
  const t = useT()
  const id = useId()
  const dialogRef = useRef<HTMLDialogElement>(null)
  const shellRef = useRef<HTMLDivElement>(null)
  const closeRef = useRef<HTMLButtonElement>(null)
  const fullscreenButtonRef = useRef<HTMLButtonElement>(null)
  const stageRef = useRef<HTMLDivElement>(null)
  const openerRef = useRef<HTMLElement | null>(null)
  const openRef = useRef(open)
  openRef.current = open
  const mountedRef = useRef(true)
  const drag = useRef<DragState | null>(null)
  const [scale, setScale] = useState(1)
  const [offset, setOffset] = useState({ x: 0, y: 0 })
  const [fullscreen, setFullscreen] = useState(false)
  const [fullscreenSupported] = useState(() =>
    typeof document !== 'undefined' && typeof document.documentElement.requestFullscreen === 'function'
    && typeof Element !== 'undefined' && 'requestFullscreen' in Element.prototype)

  const reset = useCallback(() => {
    setScale(1)
    setOffset({ x: 0, y: 0 })
  }, [])

  const zoomBy = useCallback((factor: number) => {
    setScale(previous => Math.min(MAX_SCALE, Math.max(MIN_SCALE, previous * factor)))
  }, [])

  const panBy = useCallback((dx: number, dy: number) => {
    setOffset(prev => ({ x: prev.x + dx, y: prev.y + dy }))
  }, [])

  const onStageKeyDown = useViewportKeyboard({
    onPanX: dir => panBy(-dir * 48, 0),
    onPanY: dir => panBy(0, -dir * 48),
    onZoomIn: () => zoomBy(STEP),
    onZoomOut: () => zoomBy(1 / STEP),
    onReset: reset,
  })

  const restoreFocus = useCallback(() => {
    const opener = openerRef.current
    if (opener === null) return
    openerRef.current = null
    const focusOpener = (): void => {
      if (mountedRef.current && (openRef.current || dialogRef.current?.open === true)) return
      const active = document.activeElement
      const stillInDialog = active !== null && dialogRef.current !== null && dialogRef.current.contains(active)
      if (active === null || active === document.body || active === document.documentElement || stillInDialog) {
        if (opener.isConnected) opener.focus({ preventScroll: true })
      }
    }
    if (!mountedRef.current || dialogRef.current?.open !== true) {
      const active = document.activeElement
      const stillInDialog = active !== null && dialogRef.current !== null && dialogRef.current.contains(active)
      if (active === null || active === document.body || active === document.documentElement || stillInDialog) {
        if (opener.isConnected) opener.focus({ preventScroll: true })
        return
      }
    }
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(focusOpener)
    else focusOpener()
  }, [])

  useLayoutEffect(() => {
    if (!open) return
    const dialog = dialogRef.current
    if (dialog === null) return
    const active = document.activeElement
    if (active instanceof HTMLElement && active !== document.body && active !== document.documentElement && !dialog.contains(active)) {
      openerRef.current = active
    }
    if (!dialog.open) {
      if (typeof dialog.showModal === 'function') dialog.showModal()
      else dialog.setAttribute('open', '')
    }
    reset()
    closeRef.current?.focus({ preventScroll: true })
    // 主题重绘只替换同一张图的 SVG 字符串，不该重置用户已经调好的缩放。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, reset])

  useEffect(() => {
    const shell = shellRef.current
    if (shell === null) return
    const onFullscreenChange = (): void => {
      const active = document.fullscreenElement === shell
      setFullscreen(active)
      if (dialogRef.current?.open === true && (active || document.fullscreenElement === null)) {
        fullscreenButtonRef.current?.focus({ preventScroll: true })
      }
    }
    document.addEventListener('fullscreenchange', onFullscreenChange)
    return () => document.removeEventListener('fullscreenchange', onFullscreenChange)
  }, [])

  // 弹层收起或卸载时若仍占着全屏，主动交还，别让下一个打开者继承全屏状态。
  useEffect(() => {
    if (open) return
    setFullscreen(false)
    const shell = shellRef.current
    if (shell !== null && document.fullscreenElement === shell && typeof document.exitFullscreen === 'function') {
      void document.exitFullscreen().catch(() => {})
    }
  }, [open])

  useEffect(() => {
    mountedRef.current = true
    const shell = shellRef.current
    return () => {
      mountedRef.current = false
      if (shell !== null && document.fullscreenElement === shell && typeof document.exitFullscreen === 'function') {
        void document.exitFullscreen().catch(() => {})
      }
      restoreFocus()
    }
  }, [restoreFocus])

  // React registers wheel listeners as passive; a native non-passive listener
  // is the only way to keep the zoom from scrolling the conversation behind.
  useEffect(() => {
    const stage = stageRef.current
    if (stage === null || !open) return
    let lastPixelWheelAt = -Infinity
    let lastDirection = 0
    let smoothedDelta = 0
    let recentPeak = 0
    const onWheel = (event: WheelEvent): void => {
      if (event.ctrlKey) return
      const mode = event.deltaMode
      const delta = mode === WheelEvent.DOM_DELTA_LINE ? event.deltaY * 16
        : mode === WheelEvent.DOM_DELTA_PAGE ? event.deltaY * 400
          : event.deltaY
      if (!Number.isFinite(delta) || delta === 0) return
      event.preventDefault()
      // Dense pixel-wheel events can carry large motion and momentum deltas.
      // Cap their zoom contribution while preserving isolated and line/page steps.
      const pixelWheel = mode === WheelEvent.DOM_DELTA_PIXEL
      const inBurst = pixelWheel && event.timeStamp - lastPixelWheelAt <= WHEEL_BURST_INTERVAL_MS
      lastPixelWheelAt = pixelWheel ? event.timeStamp : -Infinity
      // WheelEvent exposes no momentum phase. Taper a sustained decrease from
      // the recent peak while letting a new or reversed gesture respond at once.
      const direction = Math.sign(delta)
      const magnitude = Math.abs(delta)
      smoothedDelta = inBurst && direction === lastDirection
        ? 0.75 * smoothedDelta + 0.25 * magnitude
        : magnitude
      recentPeak = inBurst && direction === lastDirection
        ? Math.max(smoothedDelta, recentPeak * WHEEL_PEAK_RETENTION)
        : smoothedDelta
      lastDirection = direction
      const tail = inBurst && recentPeak > FINE_WHEEL_PIXELS
        ? Math.min(1, smoothedDelta / (recentPeak * WHEEL_TAIL_THRESHOLD))
        : 1
      const tailGain = 0.25 + 0.75 * tail ** 3
      const limit = inBurst ? MAX_WHEEL_BURST_PIXELS : MAX_WHEEL_PIXELS
      const boundedDelta = Math.min(limit, magnitude)
      const ramp = Math.min(1, boundedDelta / FINE_WHEEL_PIXELS)
      const gain = FINE_WHEEL_GAIN + (1 - FINE_WHEEL_GAIN) * ramp
      zoomBy(STEP ** (-direction * boundedDelta * gain * tailGain / WHEEL_PIXELS_PER_STEP))
    }
    stage.addEventListener('wheel', onWheel, { passive: false })
    return () => stage.removeEventListener('wheel', onWheel)
  }, [open, zoomBy])

  const closeDialog = (): void => {
    const dialog = dialogRef.current
    const shell = shellRef.current
    const finish = (): void => {
      if (typeof dialog?.close === 'function') dialog.close()
      else dialog?.removeAttribute('open')
      openRef.current = false
      onClose()
      restoreFocus()
    }
    if (shell !== null && document.fullscreenElement === shell && typeof document.exitFullscreen === 'function') {
      // 先退出原生全屏再关闭，否则关闭后焦点回归放大按钮会被全屏限制吞掉。
      void document.exitFullscreen().then(finish, finish)
      return
    }
    finish()
  }

  const toggleFullscreen = (): void => {
    const shell = shellRef.current
    if (shell === null) return
    if (document.fullscreenElement === shell) {
      if (typeof document.exitFullscreen === 'function') void document.exitFullscreen().catch(() => {})
      return
    }
    // Chrome 拒绝 <dialog> 本身进入全屏（TypeError: Dialog elements are invalid），
    // 因此全屏的是 dialog 内的 shell；它仍是 top layer，铺满视口并保留 dialog 的模态语义。
    if (typeof shell.requestFullscreen !== 'function') return
    void shell.requestFullscreen().catch(() => { setFullscreen(false) })
  }

  const exitFullscreen = (): boolean => {
    const shell = shellRef.current
    if (shell === null || document.fullscreenElement !== shell) return false
    if (typeof document.exitFullscreen === 'function') void document.exitFullscreen().catch(() => {})
    return true
  }

  const onCancel: DialogHTMLAttributes<HTMLDialogElement>['onCancel'] = event => {
    event.preventDefault()
    // 原生全屏下 Esc 只退出全屏，不关闭预览；再按一次才关闭。
    if (exitFullscreen()) return
    closeDialog()
  }

  const onKeyDown = (event: KeyboardEvent<HTMLDialogElement>): void => {
    if (event.altKey || event.ctrlKey || event.metaKey) return
    if (event.key !== 'Escape') return
    event.preventDefault()
    event.stopPropagation()
    if (exitFullscreen()) return
    closeDialog()
  }

  const onPointerDown = (event: PointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0 || event.isPrimary === false) return
    if (event.target instanceof Element && event.target.closest('a') !== null) return
    drag.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originX: offset.x,
      originY: offset.y,
    }
    event.currentTarget.setPointerCapture?.(event.pointerId)
  }

  const onPointerMove = (event: PointerEvent<HTMLDivElement>): void => {
    const current = drag.current
    if (current === null || current.pointerId !== event.pointerId) return
    setOffset({
      x: current.originX + event.clientX - current.startX,
      y: current.originY + event.clientY - current.startY,
    })
  }

  const onPointerUp = (event: PointerEvent<HTMLDivElement>): void => {
    if (drag.current?.pointerId === event.pointerId) drag.current = null
  }

  const onLostPointerCapture = (): void => { drag.current = null }

  const onDialogClick = (event: MouseEvent<HTMLDialogElement>): void => {
    const dialog = dialogRef.current
    if (dialog === null || event.target !== dialog) return
    // closedby="any" 原生处理遮罩关闭；这里是 Safari 等旧引擎的回退。
    // 只看 target 会把 dialog 自己的 padding 区也算成遮罩，故用坐标复核。
    const rect = dialog.getBoundingClientRect()
    const inside = rect.top <= event.clientY && event.clientY <= rect.bottom
      && rect.left <= event.clientX && event.clientX <= rect.right
    if (inside) return
    closeDialog()
  }

  // close 事件是异步派发的。快速重开时若迟到的事件到达，dialog 已经重新
  // showModal，忽略它；否则刚打开的弹层会被上一次关闭立刻收掉。
  const onDialogClose: DialogHTMLAttributes<HTMLDialogElement>['onClose'] = () => {
    const dialog = dialogRef.current
    const shell = shellRef.current
    if (dialog?.open === true) return
    const finish = (): void => {
      openRef.current = false
      onClose()
      restoreFocus()
    }
    if (shell !== null && document.fullscreenElement === shell && typeof document.exitFullscreen === 'function') {
      void document.exitFullscreen().then(finish, finish)
      return
    }
    finish()
  }

  return (
    <dialog
      ref={dialogRef}
      className={`${css.dialog}${fullscreen ? ` ${css.fullscreenHost}` : ''}`}
      aria-labelledby={`${id}-title`}
      closedby="any"
      onCancel={onCancel}
      onClose={onDialogClose}
      onKeyDown={onKeyDown}
      onClick={onDialogClick}
    >
      <div ref={shellRef} className={`${css.shell}${fullscreen ? ` ${css.fullscreen}` : ''}`} data-genui-mermaid-shell>
        <div className={css.head}>
          <h3 className={css.title} title={title} id={`${id}-title`}>{title ?? t('block.mermaidZoom')}</h3>
          <div className={css.tools}>
            <ViewportControls
              onPanLeft={() => panBy(48, 0)}
              onPanRight={() => panBy(-48, 0)}
              onPanUp={() => panBy(0, 48)}
              onPanDown={() => panBy(0, -48)}
              onZoomOut={() => zoomBy(1 / STEP)}
              onZoomIn={() => zoomBy(STEP)}
              onReset={reset}
              statusMessage={t('viewport.zoomLevel', { percent: Math.round(scale * 100) })}
            />
            {onExportSvg !== undefined && (
              <button type="button" className={css.tool} aria-label={t('block.chartExportSvg')} onClick={() => void onExportSvg()}>SVG</button>
            )}
            {onExportPng !== undefined && (
              <button type="button" className={css.tool} aria-label={t('block.chartExportPng')} onClick={() => void onExportPng()}>PNG</button>
            )}
            <button
              ref={fullscreenButtonRef}
              type="button"
              className={css.tool}
              aria-label={fullscreen ? t('block.mermaidFullscreenExit') : t('block.mermaidFullscreenEnter')}
              title={fullscreenSupported ? t(fullscreen ? 'block.mermaidFullscreenExit' : 'block.mermaidFullscreenEnter') : t('block.mermaidFullscreenUnsupported')}
              disabled={!fullscreenSupported}
              onClick={toggleFullscreen}
            >
              <span className={css.fullscreenLabel}>{fullscreen ? t('block.mermaidFullscreenExit') : t('block.mermaidFullscreen')}</span>
              <svg className={css.fullscreenIcon} aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
                <path d={fullscreen ? 'M2 6h4V2M10 2v4h4M14 10h-4v4M6 14v-4H2' : 'M6 2H2v4M10 2h4v4M14 10v4h-4M6 14H2v-4'} />
              </svg>
            </button>
            <button ref={closeRef} type="button" className={css.close} aria-label={t('block.mermaidClose')} onClick={closeDialog}>
              <span aria-hidden="true">×</span>
            </button>
          </div>
        </div>
        {open && (
          <div
            ref={stageRef}
            className={css.stage}
            role="region"
            tabIndex={0}
            aria-label={title ?? t('block.mermaidZoom')}
            data-genui-mermaid-stage
            onKeyDown={onStageKeyDown}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
            onLostPointerCapture={onLostPointerCapture}
          >
            {children !== undefined ? (
              <div
                className={css.surface}
                data-genui-mermaid-surface
                style={{ transform: `translate(${offset.x}px, ${offset.y}px) scale(${scale})` }}
              >
                {children}
              </div>
            ) : (
              <div
                className={css.surface}
                data-genui-mermaid-surface
                style={{ transform: `translate(${offset.x}px, ${offset.y}px) scale(${scale})` }}
                dangerouslySetInnerHTML={{ __html: html ?? '' }}
              />
            )}
          </div>
        )}
        <p className={css.hint}>{t(fullscreen ? 'block.mermaidZoomHintFullscreen' : 'block.mermaidZoomHint')}</p>
      </div>
    </dialog>
  )
}
