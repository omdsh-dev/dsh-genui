/**
 * Session GenUI panel: the dock surface that renders the latest `render_ui`
 * spec IN PLACE. The toolview publishes every new result into the panel
 * store; this component subscribes and re-renders the same block, so a
 * refresh (model calls render_ui again) updates the panel instead of the
 * message flow accumulating new UI per round.
 *
 * Mounted through the 'conversation.input.dock' list slot (TodoDock posture)
 * — a session-scoped, always-present seat above the composer — so the panel
 * coexists with the message flow on one screen. Absent spec = no panel.
 *
 * The dock is COLLAPSIBLE (TodoDock pattern), defaulting to a one-line
 * header: a tall always-open panel pins above the composer and crushes the
 * message flow's visible area, making history feel unreachable. Collapsed,
 * it takes a single row; expanded, the body caps its height and scrolls
 * internally, so the conversation stays scrollable either way.
 *
 * The expanded body is vertically RESIZABLE: a drag strip between the header
 * and the body adjusts the body height (clamped to sane bounds); the custom
 * height survives expand/collapse cycles for the session's life.
 *
 * Actions ride the same GenuiActionContext contract as inline fences: the
 * sendGenuiAction injection (built from the scoped conversation service in
 * apply) queues a [genui-action] user message back to the model.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import { GenuiActionContext, GenuiDraftContext, type GenuiActionHandler } from './action-context.ts'
import { withFileLinkContext, type FileLinkAvailability, type FileLinkCordisContext } from './file-link-context.tsx'
import type { PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import { ExportableGenuiBlock } from './artifact/ExportableGenuiBlock.tsx'
import { ErrorBoundary } from './ErrorBoundary.tsx'
import { useMenuKeyboard } from './a11y/index.ts'
import { TemplateDrawer } from './TemplateDrawer.tsx'
import { clearBlockState, fingerprint, savedToolStateKey, type BlockInteractionState } from './interaction-store.ts'
import { restoreSavedTool, type SavedGenuiTool } from './tool-store.ts'
import {
  clearSessionPanel,
  getPanelExpandRequest,
  getPanelSpec, getPanelNotice, setPanelNotice, subscribePanelNotice,
  getPanelStateKey,
  getPanelToolId,
  requestPanelExpand,
  setLocalPanel,
  subscribePanel,
  subscribePanelExpand,
} from './panel-store.ts'
import { buildContinueWithStateDraft, extractSanitizedStateSummary, resolveValidViewFocus } from './state-summary.ts'
import { useT } from './i18n/index.ts'
import css from './GenuiBlock.module.css'

/** Resize bounds for the panel body, in px. */
const PANEL_HEIGHT_MIN = 120
const PANEL_HEIGHT_MAX = 600
const PANEL_HEIGHT_DEFAULT = 360
const PANEL_HEIGHT_STEP = 24
const PANEL_HEIGHT_PAGE_STEP = 80

/** First-panel hint dismissal flag (module-level localStorage key):
 *  shown once beside the first rendered spec, never again. */
const ONBOARD_KEY = 'dsh.genui.panel-hint'

// Achievement telemetry re-exports (already injected at apply).
import { track } from './usage.ts'
import { recordPanel, recordTemplateUse } from './achievement-store.ts'

async function copyFallback(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard !== undefined) {
      await navigator.clipboard.writeText(text)
      return true
    }
    const ta = document.createElement('textarea')
    ta.value = text
    ta.style.position = 'fixed'
    ta.style.opacity = '0'
    document.body.appendChild(ta)
    ta.select()
    const ok = document.execCommand('copy')
    ta.remove()
    return ok
  } catch {
    return false
  }
}

/** Injection face built per session in apply (scoped conversation send). */
export interface GenuiPanelInjected {
  sessionId: string
  sendGenuiAction: GenuiActionHandler
  fileLinkContext?: { ctx: FileLinkCordisContext; availability: FileLinkAvailability }
  /** Template center "try it" & state continuation: insert text into the
   *  current composer draft (standard conversation.input.for channel).
   *  Returns `false` when the host does not expose `setDraft`. */
  insertTemplate: (text: string) => boolean | void
}

export type GenuiPanelProps = PropsRuntime<'conversation.input.dock'> & GenuiPanelInjected

/**
 * Panel dock entry. Renders nothing until the session's toolview published a
 * spec; afterwards the SAME block re-renders on every publish. Collapsed by
 * default so the dock never steals the message flow's scroll room; the
 * header always shows the current panel title.
 */
export function GenuiPanel({ sessionId, sendGenuiAction, insertTemplate, fileLinkContext }: GenuiPanelProps) {
  const t = useT()
  const spec = useSyncExternalStore(subscribePanel, () => getPanelSpec(sessionId))
  const activeToolId = useSyncExternalStore(subscribePanel, () => getPanelToolId(sessionId))
  const stateKey = useSyncExternalStore(subscribePanel, () => getPanelStateKey(sessionId))
  const expandRequest = useSyncExternalStore(subscribePanelExpand, () => getPanelExpandRequest(sessionId))
  const notice = useSyncExternalStore(subscribePanelNotice, () => getPanelNotice(sessionId))
  const [retryingNotice, setRetryingNotice] = useState(false)
  const [collapsed, setCollapsed] = useState(true)
  // 首次展开后保持内容组件树挂载，收起或切抽屉时改为受控隐藏以保留未持久化状态。
  const [everExpanded, setEverExpanded] = useState(false)
  // Custom body height from the resize drag; null = the CSS default (360px).
  const [bodyHeight, setBodyHeight] = useState<number | null>(null)
  const [resizing, setResizing] = useState(false)
  const dragStart = useRef<{ y: number; height: number } | null>(null)
  const bodyRef = useRef<HTMLDivElement | null>(null)
  const contentRef = useRef<HTMLDivElement | null>(null)
  const contentScrollTopRef = useRef(0)
  // Template center (0.9.4) + my tools + achievements (0.9.5): the drawer host —
  // null = closed, 'templates' | 'tools' | 'achievements' = open on that tab.
  const [drawer, setDrawer] = useState<null | 'templates' | 'tools' | 'achievements'>(null)
  const [initialToolQuery, setInitialToolQuery] = useState<{ query: string; token: number } | undefined>(undefined)
  const [menuOpen, setMenuOpen] = useState(false)
  const menuRef = useRef<HTMLDivElement | null>(null)
  const menuList = useRef<HTMLDivElement>(null)
  const menuTrigger = useRef<HTMLButtonElement>(null)
  const closeMenu = useCallback(() => setMenuOpen(false), [])
  const { onMenuKeyDown, onTriggerKeyDown, closeAndRestoreFocus } = useMenuKeyboard({
    open: menuOpen, menuRef: menuList, triggerRef: menuTrigger, onClose: closeMenu,
  })
  const [flash, setFlash] = useState<{ text: string; actionLabel?: string; onAction?: () => void } | null>(null)
  const flashTimer = useRef(0)
  const [panelState, setPanelState] = useState<BlockInteractionState | undefined>(undefined)
  const [toolResetGen, setToolResetGen] = useState(0)
  const hasSpec = spec !== null && spec.items.length > 0
  if (!collapsed && hasSpec && !everExpanded) setEverExpanded(true)
  if (!hasSpec && everExpanded) setEverExpanded(false)

  // Reset tracked snapshot when the panel identity changes.
  useLayoutEffect(() => {
    setPanelState(undefined)
  }, [stateKey])

  useLayoutEffect(() => {
    const menu = menuList.current
    if (!menuOpen || !menu) return
    // Docked panels usually open upwards, but a short transcript can start near the top.
    if (menu.getBoundingClientRect().top < 4) {
      menu.style.top = 'calc(100% + 4px)'
      menu.style.bottom = 'auto'
    }
  }, [menuOpen])

  const stateSummary = useMemo(
    () => (spec === null ? null : extractSanitizedStateSummary(spec, panelState)),
    [spec, panelState],
  )
  const hasContinueContext = useMemo(
    () => spec !== null && ((stateSummary !== null && stateSummary.count > 0) || resolveValidViewFocus(spec, panelState) !== undefined),
    [spec, stateSummary, panelState],
  )
  // First-panel hint: shown once beside the first rendered spec (never on the
  // hero — the host composer hero flex-compresses dock items with no content,
  // and the template button is a permanent header entry anyway).
  const [hint, setHint] = useState<boolean>(() => {
    try {
      return hasSpec && localStorage.getItem(ONBOARD_KEY) !== '1'
    } catch {
      return hasSpec
    }
  })
  useEffect(() => {
    if (!hint) return
    const t = window.setTimeout(() => {
      try {
        localStorage.setItem(ONBOARD_KEY, '1')
      } catch {
        // Private-mode storage failures are non-fatal: the hint may reappear.
      }
      setHint(false)
    }, 6000)
    return () => window.clearTimeout(t)
  }, [hint])
  // Achievement telemetry (0.9.5): one panel appearance per dock mount.
  useEffect(() => {
    if (!hasSpec) return
    recordPanel()
    track('panel.shown')
  }, [hasSpec])

  // Explicit expand requests (the /panel command) open the dock even when the
  // user collapsed it manually: the monotone token guarantees a fresh request
  // is never mistaken for the previous one.
  useEffect(() => {
    if (expandRequest.token <= 0) return
    setCollapsed(false)
    if (expandRequest.drawer !== undefined) {
      setDrawer(expandRequest.drawer)
      if (expandRequest.drawer === 'tools' && expandRequest.query !== undefined) {
        setInitialToolQuery({ query: expandRequest.query, token: expandRequest.token })
      }
    } else {
      setDrawer(null)
    }
  }, [expandRequest])

  // Session teardown: the dock is session-scoped, so unmount means the host
  // pruned or destroyed the session's scope. Release the session's panel
  // state (snapshot, ops, overflow diagnostics, expand token) — without this
  // the module-level store grows one entry per session for the app's whole
  // lifetime. A reopen lazily rebuilds from history replays, which is the
  // host's own lifecycle contract.
  useEffect(() => {
    return () => {
      clearSessionPanel(sessionId)
    }
  }, [sessionId])

  // Cleanup safety net: if the component unmounts mid-drag (spec cleared),
  // the window listeners must not outlive it.
  useEffect(() => {
    if (!resizing) return
    return () => {
      dragStart.current = null
    }
  }, [resizing])

  // Template-center flash timer must not outlive the dock.
  useEffect(() => () => window.clearTimeout(flashTimer.current), [])

  const contentHidden = collapsed || drawer !== null
  // 隐藏期间通过 DOM inert 属性阻断键盘焦点、快捷键与意外提交（React 18 用命令式属性同步）。
  useLayoutEffect(() => {
    const body = bodyRef.current
    if (body !== null) {
      if (collapsed) body.setAttribute('inert', '')
      else body.removeAttribute('inert')
    }
    const content = contentRef.current
    if (content !== null) {
      if (contentHidden) {
        content.setAttribute('inert', '')
        const active = document.activeElement
        if (active instanceof HTMLElement && content.contains(active)) active.blur()
      } else {
        content.removeAttribute('inert')
      }
    }
    if (!contentHidden && body !== null && contentScrollTopRef.current > 0) {
      body.scrollTop = contentScrollTopRef.current
    }
  }, [collapsed, contentHidden, everExpanded, hasSpec])
  useEffect(() => {
    if (!menuOpen) return
    const closeOutside = (event: PointerEvent): void => {
      if (event.target instanceof Node && !menuRef.current?.contains(event.target)) setMenuOpen(false)
    }
    const closeEscape = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') closeAndRestoreFocus()
    }
    document.addEventListener('pointerdown', closeOutside)
    document.addEventListener('keydown', closeEscape)
    return () => {
      document.removeEventListener('pointerdown', closeOutside)
      document.removeEventListener('keydown', closeEscape)
    }
  }, [closeAndRestoreFocus, menuOpen])

  /** Start a vertical resize drag on the panel's top edge. Dragging UP grows
   * the panel (the edge moves toward the message flow); dragging down shrinks
   * it. Pointer capture binds move/up/cancel to the HANDLE, so dragging past
   * the element edge keeps tracking and nothing global is registered — no
   * window listeners, nothing to leak on unmount. */
  const startResize = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault()
    const handle = e.currentTarget
    // Start from the explicit custom height or the actual measured auto height
    // (falling back to 360 in non-layout environments such as jsdom).
    const measured = bodyRef.current?.getBoundingClientRect().height
    const startHeight = bodyHeight ?? (measured !== undefined && measured > 0 ? Math.round(measured) : 360)
    dragStart.current = { y: e.clientY, height: startHeight }
    setResizing(true)
    try {
      handle.setPointerCapture(e.pointerId)
    } catch {
      // jsdom / capture unsupported: listeners below still track the drag.
    }
    const onMove = (ev: PointerEvent): void => {
      const start = dragStart.current
      if (start === null) return
      // Upward drag (clientY decreasing) grows the body height.
      const next = Math.min(PANEL_HEIGHT_MAX, Math.max(PANEL_HEIGHT_MIN, start.height + (start.y - ev.clientY)))
      setBodyHeight(next)
    }
    const onUp = (): void => {
      dragStart.current = null
      setResizing(false)
      handle.removeEventListener('pointermove', onMove)
      handle.removeEventListener('pointerup', onUp)
      handle.removeEventListener('pointercancel', onUp)
    }
    handle.addEventListener('pointermove', onMove)
    handle.addEventListener('pointerup', onUp)
    handle.addEventListener('pointercancel', onUp)
  }, [bodyHeight])

  const clampHeight = useCallback(
    (next: number): number => Math.min(PANEL_HEIGHT_MAX, Math.max(PANEL_HEIGHT_MIN, Math.round(next))),
    [],
  )
  const currentHeight = bodyHeight ?? PANEL_HEIGHT_DEFAULT
  const stepHeight = useCallback((delta: number) => {
    setBodyHeight(prev => clampHeight((prev ?? PANEL_HEIGHT_DEFAULT) + delta))
  }, [clampHeight])

  const onResizeKeyDown = useCallback((e: React.KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? PANEL_HEIGHT_PAGE_STEP : PANEL_HEIGHT_STEP
    if (e.key === 'ArrowUp') {
      e.preventDefault()
      stepHeight(step)
    } else if (e.key === 'ArrowDown') {
      e.preventDefault()
      stepHeight(-step)
    } else if (e.key === 'PageUp') {
      e.preventDefault()
      stepHeight(PANEL_HEIGHT_PAGE_STEP)
    } else if (e.key === 'PageDown') {
      e.preventDefault()
      stepHeight(-PANEL_HEIGHT_PAGE_STEP)
    } else if (e.key === 'Home') {
      e.preventDefault()
      setBodyHeight(PANEL_HEIGHT_MIN)
    } else if (e.key === 'End') {
      e.preventDefault()
      setBodyHeight(PANEL_HEIGHT_MAX)
    } else if (e.key === 'Enter') {
      e.preventDefault()
      setBodyHeight(PANEL_HEIGHT_DEFAULT)
    }
  }, [stepHeight])

  if (!hasSpec) return null

  const heightPercent = Math.round(((currentHeight - PANEL_HEIGHT_MIN) / (PANEL_HEIGHT_MAX - PANEL_HEIGHT_MIN)) * 100)
  const showFlash = (
    text: string,
    options?: { durationMs?: number; actionLabel?: string; onAction?: () => void },
  ): void => {
    setFlash({
      text,
      ...(options?.actionLabel !== undefined ? { actionLabel: options.actionLabel } : {}),
      ...(options?.onAction !== undefined ? { onAction: options.onAction } : {}),
    })
    window.clearTimeout(flashTimer.current)
    flashTimer.current = window.setTimeout(() => setFlash(null), options?.durationMs ?? 2500)
  }

  const handleContinueWithState = async (): Promise<void> => {
    if (spec === null) return
    const draft = buildContinueWithStateDraft(spec, panelState)
    if (draft === '') return
    track('panel.continue_with_state')
    const accepted = insertTemplate?.(draft) ?? (insertTemplate === undefined ? false : true)
    if (accepted !== false) {
      showFlash(t('panel.flash.stateInserted'))
      return
    }
    const copied = await copyFallback(draft)
    showFlash(copied ? t('panel.flash.stateCopied') : t('panel.flash.copyFailed'))
  }

  const handleResetToolState = (): void => {
    if (activeToolId === null) return
    track('tool.reset')
    clearBlockState(savedToolStateKey(activeToolId))
    setPanelState(undefined)
    setToolResetGen(g => g + 1)
    showFlash(t('panel.flash.toolReset'))
  }

  const handleDeleteTool = (
    tool: SavedGenuiTool,
    state: BlockInteractionState | undefined,
    index: number,
  ): void => {
    showFlash(t('tools.deletedFlash', { name: tool.name }), {
      durationMs: 5000,
      actionLabel: t('tools.undo'),
      onAction: () => {
        const outcome = restoreSavedTool(tool, state, index)
        if (outcome.ok) {
          track('tool.undo')
          showFlash(t('tools.restoredFlash', { name: tool.name }))
        }
      },
    })
  }

  return (
    <div className={css.panel} data-genui-panel>
      {/* Resize grip on the panel's TOP edge (above the header): the drag
          target the user described — the outermost top border, not a strip
          under the title. */}
      {!collapsed && (
        <div
          role="separator"
          tabIndex={0}
          aria-orientation="horizontal"
          aria-label={t('panel.resize.aria')}
          aria-valuenow={currentHeight}
          aria-valuemin={PANEL_HEIGHT_MIN}
          aria-valuemax={PANEL_HEIGHT_MAX}
          aria-valuetext={t('panel.resize.value', { height: currentHeight, percent: heightPercent })}
          className={`${css.panelResizeHandle}${resizing ? ` ${css.panelResizeHandleActive}` : ''}`}
          onPointerDown={startResize}
          onKeyDown={onResizeKeyDown}
        />
      )}
      <div className={css.panelHeader}>
        <button
          type="button"
          className={css.panelToggle}
          aria-expanded={!collapsed}
          onClick={() => { track(collapsed ? 'panel.expand' : 'panel.collapse'); setCollapsed(c => !c) }}
        >
          <span className={css.panelBadge}>{t('panel.badge')}</span>
          <span
            className={css.panelTitle}
            title={spec?.title ?? t(drawer !== null ? 'panel.title.explore' : 'panel.title.default')}
          >
            {spec?.title ?? t(drawer !== null ? 'panel.title.explore' : 'panel.title.default')}
          </span>
          <span className={css.panelChevron} aria-hidden>
            {/* 折叠状态对应的箭头。 */}
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <path d={collapsed ? 'M12 10L8.70711 6.70711C8.31658 6.31658 7.68342 6.31658 7.29289 6.70711L4 10' : 'M4 6L7.29289 9.29289C7.68342 9.68342 8.31658 9.68342 8.70711 9.29289L12 6'} stroke="currentColor" />
            </svg>
          </span>
        </button>
        {/* Secondary panel entries (templates & trophies) tucked into a compact
            overflow menu so the header stays focused on the active content. */}
        <div className={css.panelMoreWrap} ref={menuRef}>
          <button
            ref={menuTrigger}
            onKeyDown={event => onTriggerKeyDown(event, () => setMenuOpen(true))}
            type="button"
            className={`${css.panelMore}${drawer !== null || menuOpen ? ` ${css.panelMoreActive}` : ''}`}
            aria-label={t('panel.more.aria')}
            title={t('panel.more.title')}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen(open => !open)}
          >
            <span aria-hidden>⋯</span>
          </button>
          {menuOpen && (
            <div className={css.panelMenu} role="menu" ref={menuList} onKeyDown={onMenuKeyDown}>
              {drawer === null && hasContinueContext && (
                <button type="button" role="menuitem" tabIndex={-1} className={css.panelMenuItem}
                  aria-label={t('panel.continueWithState.aria')}
                  onClick={() => { closeAndRestoreFocus(); void handleContinueWithState() }}>
                  {t('panel.continueWithState')}
                </button>
              )}
              {(['templates', 'tools', 'achievements'] as const).map(tab => (
                <button
                  key={tab}
                  type="button"
                  role="menuitem"
                  tabIndex={-1}
                  className={`${css.panelMenuItem}${drawer === tab ? ` ${css.panelMenuItemActive}` : ''}`}
                  onClick={() => {
                    if (drawer !== tab) {
                      track(tab === 'templates' ? 'template.open' : tab === 'tools' ? 'panel.tools_open' : 'achievements.open')
                    }
                    setCollapsed(false)
                    setDrawer(current => current === tab ? null : tab)
                    closeAndRestoreFocus()
                  }}
                >
                  {t(`panel.${tab}.aria` as const)}
                </button>
              ))}
              {drawer === null && activeToolId !== null && (
                <button type="button" role="menuitem" tabIndex={-1} className={css.panelMenuItem}
                  aria-label={t('panel.resetToolState.aria')}
                  onClick={() => { closeAndRestoreFocus(); handleResetToolState() }}>
                  {t('panel.resetToolState')}
                </button>
              )}
            </div>
          )}
        </div>
        {/* In-place dismiss (issue #23): the same local override `/panel
            clear` applies — persists to localStorage, notifies subscribers,
            unmounts the dock without any navigation or reload. */}
        <button
          type="button"
          className={css.panelClose}
          aria-label={t('panel.close.aria')}
          title={t('panel.close.aria')}
          onClick={() => { track('panel.clear'); setLocalPanel(sessionId, null) }}
        >
          <span aria-hidden>✕</span>
        </button>
      </div>
      {hint && drawer === null && (
        <div className={css.panelHint} role="status">
          {t('panel.hint')}
        </div>
      )}
      {everExpanded && (
        <div
          ref={bodyRef}
          className={css.panelBody}
          data-genui-panel-body
          hidden={collapsed}
          aria-hidden={collapsed || undefined}
          style={bodyHeight === null ? undefined : { height: bodyHeight, maxHeight: 'none' }}
          onScroll={() => {
            if (!contentHidden && bodyRef.current !== null) {
              contentScrollTopRef.current = bodyRef.current.scrollTop
            }
          }}
        >
          {drawer !== null && (
            <TemplateDrawer
              tab={drawer}
              {...(initialToolQuery !== undefined ? { initialToolQuery } : {})}
              onUse={(text) => {
                recordTemplateUse()
                track('template.insert')
                insertTemplate(text)
                showFlash(t('panel.flash.inserted'))
              }}
              onOpenTool={(tool) => {
                track('tool.open')
                setLocalPanel(sessionId, tool.artifact.spec, { toolId: tool.id })
                requestPanelExpand(sessionId)
                setDrawer(null)
                showFlash(t('panel.flash.toolOpened', { name: tool.name }))
              }}
              onDeleteTool={handleDeleteTool}
            />
          )}
          {spec !== null && (
            <div
              ref={contentRef}
              data-genui-panel-content
              hidden={contentHidden}
              aria-hidden={contentHidden || undefined}
            >
            <GenuiDraftContext.Provider value={insertTemplate}>
              <GenuiActionContext.Provider value={sendGenuiAction}>
                {fileLinkContext === undefined
                  ? <ErrorBoundary resetKey={fingerprint(JSON.stringify(spec))} label={t('panel.boundary')}>
                    {/* 追加沿用基项身份，替换操作使用自身内容身份 */}
                    <ExportableGenuiBlock
                      key={`${stateKey ?? ''}:${toolResetGen}`}
                      spec={spec}
                      sessionId={sessionId}
                      stateKey={stateKey}
                      usageSurface="tool"
                      activeToolId={activeToolId}
                      surface="panel"
                      onStateSnapshot={setPanelState}
                    />
                  </ErrorBoundary>
                  : withFileLinkContext(
                    fileLinkContext.ctx,
                    fileLinkContext.availability,
                    sessionId,
                    false,
                    <ErrorBoundary resetKey={fingerprint(JSON.stringify(spec))} label={t('panel.boundary')}>
                      {/* 追加沿用基项身份，替换操作使用自身内容身份 */}
                      <ExportableGenuiBlock
                        key={`${stateKey ?? ''}:${toolResetGen}`}
                        spec={spec}
                        sessionId={sessionId}
                        stateKey={stateKey}
                        usageSurface="tool"
                        activeToolId={activeToolId}
                        surface="panel"
                        onStateSnapshot={setPanelState}
                      />
                    </ErrorBoundary>,
                  )}
              </GenuiActionContext.Provider>
            </GenuiDraftContext.Provider>
            </div>
          )}
        </div>
      )}
      {notice !== null && (
        <div className={css.panelError} role="alert">
          <svg className={css.panelErrorIcon} width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <circle cx="8" cy="8" r="6.25" stroke="currentColor" strokeWidth="1.5" />
            <path d="M8 4.75V8.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
            <circle cx="8" cy="11.25" r="0.85" fill="currentColor" />
          </svg>
          <span className={css.panelErrorText}>{notice.message}</span>
          <span className={css.panelErrorActions}>
            {notice.retry !== undefined && (
              <button
                type="button"
                className={css.actionRetryBtn}
                disabled={retryingNotice}
                aria-busy={retryingNotice || undefined}
                onClick={() => {
                  if (retryingNotice) return
                  setRetryingNotice(true)
                  void Promise.resolve(notice.retry?.()).finally(() => setRetryingNotice(false))
                }}
              >
                {retryingNotice ? t('block.action.sending') : t('block.action.retry')}
              </button>
            )}
            <button
              type="button"
              className={css.panelErrorDismiss}
              aria-label={t('panel.notice.dismiss')}
              onClick={() => setPanelNotice(sessionId, null)}
            >
              ✕
            </button>
          </span>
        </div>
      )}
      {flash !== null && (
        <div className={css.panelFlash} role="status">
          <span>{flash.text}</span>
          {flash.actionLabel !== undefined && flash.onAction !== undefined && (
            <button
              type="button"
              className={css.actionRetryBtn}
              onClick={flash.onAction}
            >
              {flash.actionLabel}
            </button>
          )}
        </div>
      )}
    </div>
  )
}
