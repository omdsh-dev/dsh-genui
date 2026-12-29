import { CardResult, useCardResult, type LocalResult } from '../card-result.ts'
import { cardResult, interactCard, observeCard, track, trackCard } from '../usage.ts'
import { memo, useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { useGenuiDraft } from '../action-context.ts'
import type { BlockInteractionState } from '../interaction-store.ts'
import { useT } from '../i18n/index.ts'
import { GenuiBlock } from '../GenuiBlock.tsx'
import type { GenuiBlockProps } from '../blocks/state.ts'
import {
  buildCardRefineDraft,
  buildContinueWithStateDraft,
  collectRefinableNodes,
  extractSanitizedStateSummary,
  resolveValidViewFocus,
  type RefinableNodeInfo,
} from '../state-summary.ts'
import { getSavedTool, MAX_SAVED_TOOLS, saveToolFromArtifact, subscribeSavedTools, updateSavedTool } from '../tool-store.ts'
import { useMenuKeyboard } from '../a11y/index.ts'
import { analyzeGenuiPortability } from './portability.ts'
import { collectGenuiMediaRefs, hasSameOriginMedia, isDefaultAllowedMediaPath } from './media.ts'
import { createGenuiArtifact } from './create.ts'
import { downloadGenuiArtifactHtml, downloadGenuiArtifactJson } from './download.ts'
import { GenuiExportError } from './types.ts'
import css from './ArtifactExport.module.css'

interface ArtifactExportMenuProps {
  getArtifact: () => ReturnType<typeof createGenuiArtifact>
  getRefineDraft: (targetNodeId?: string) => string
  getContinueDraft: () => string
  refinableNodes: readonly RefinableNodeInfo[]
  hasContinueContext: boolean
  hasVisualState: boolean
  activeToolId?: string | null
}

/** 导出入口的图标字形：托盘 + 下箭头（“导出为文件”），14px 描边、随文字取色。 */
function ExportGlyph() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      <path d="M8 2.2v7.1" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
      <path d="M5 6.4 8 9.4l3-3" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M2.9 10.9v1.5a1 1 0 0 0 1 1h8.2a1 1 0 0 0 1-1v-1.5" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
    </svg>
  )
}

/** 针对此卡微调的图标字形：14px 铅笔/微调描边，随文字取色。 */
function RefineGlyph() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      <path d="M11.3 2.5a1.5 1.5 0 0 1 2.1 2.1L6.2 11.8 3 12.8l1-3.2 7.3-7.1Z" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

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

/** 提供卡片/节点微调入口、带状态继续、收藏为工具，以及 JSON 和 HTML 的本地化导出菜单。 */
const ArtifactExportMenu = memo(function ArtifactExportMenu({
  activeToolId,
  getArtifact,
  getRefineDraft,
  getContinueDraft,
  refinableNodes,
  hasContinueContext,
  hasVisualState,
}: ArtifactExportMenuProps) {
  const t = useT()
  const menuId = useId()
  const insertDraft = useGenuiDraft()
  const rootRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const refineTriggerRef = useRef<HTMLButtonElement>(null)
  const refineMenuRef = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const [refineOpen, setRefineOpen] = useState(false)
  const [errorMessage, setErrorMessage] = useState('')
  const [statusMessage, setStatusMessage] = useState('')
  const statusTimerRef = useRef<number>(0)
  const result = useCardResult()
  const activeTool = useSyncExternalStore(
    subscribeSavedTools,
    () => (activeToolId ? getSavedTool(activeToolId) : undefined),
  )
  const spec = useMemo(() => getArtifact().spec, [getArtifact])
  const [includeVisualState, setIncludeVisualState] = useState(false)
  useEffect(() => { setIncludeVisualState(false) }, [open, spec, hasVisualState])
  const report = useMemo(() => analyzeGenuiPortability(spec), [spec])
  const fileVisuals = report.fileVisuals ?? []
  const fileVisualNames = fileVisuals.map(item => item.title ? `${item.title} (${item.file})` : item.file).join(', ')
  const hasRefineMenu = refinableNodes.length >= 2
  const mediaNotice = useMemo(() => {
    if (!open) return null
    const sources = new Set(report.externalMedia)
    const images = collectGenuiMediaRefs(spec).filter(ref => ref.image && sources.has(ref.src))
    let inline = false
    for (const { src } of images) {
      try {
        if (hasSameOriginMedia([src]) && isDefaultAllowedMediaPath(new URL(src, document.baseURI))) {
          inline = true
          sources.delete(src)
        }
      } catch { /* Unresolvable references will remain external. */ }
    }
    return { inline, external: sources.size > 0 }
  }, [open, spec, report])

  useEffect(() => () => window.clearTimeout(statusTimerRef.current), [])

  const showStatus = useCallback((message: string) => {
    setErrorMessage('')
    setStatusMessage(message)
    window.clearTimeout(statusTimerRef.current)
    statusTimerRef.current = window.setTimeout(() => setStatusMessage(''), 2500)
  }, [])
  const closeMenu = useCallback(() => setOpen(false), [])
  const closeRefineMenu = useCallback(() => setRefineOpen(false), [])
  const { onMenuKeyDown, onTriggerKeyDown, closeAndRestoreFocus } = useMenuKeyboard({
    open,
    onClose: closeMenu,
    menuRef,
    triggerRef,
  })
  const {
    onMenuKeyDown: onRefineMenuKeyDown,
    onTriggerKeyDown: onRefineTriggerKeyDown,
    closeAndRestoreFocus: closeRefineAndRestoreFocus,
  } = useMenuKeyboard({
    open: refineOpen,
    onClose: closeRefineMenu,
    menuRef: refineMenuRef,
    triggerRef: refineTriggerRef,
  })

  useEffect(() => {
    if (!open && !refineOpen) return
    const closeOutside = (event: PointerEvent): void => {
      if (event.target instanceof Node && !rootRef.current?.contains(event.target)) {
        setOpen(false)
        setRefineOpen(false)
      }
    }
    const closeEscape = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return
      if (refineOpen) closeRefineAndRestoreFocus()
      if (open) closeAndRestoreFocus()
    }
    document.addEventListener('pointerdown', closeOutside)
    document.addEventListener('keydown', closeEscape)
    return () => {
      document.removeEventListener('pointerdown', closeOutside)
      document.removeEventListener('keydown', closeEscape)
    }
  }, [closeAndRestoreFocus, closeRefineAndRestoreFocus, open, refineOpen])

  const refineCard = async (targetNodeId?: string): Promise<void> => {
    setOpen(false)
    setRefineOpen(false)
    setErrorMessage('')
    track('card.refine')
    const draft = getRefineDraft(targetNodeId)
    if (insertDraft !== undefined) {
      const accepted = insertDraft(draft)
      if (accepted !== false) return
    }
    const copied = await copyFallback(draft)
    if (copied) showStatus(t('artifact.refineCopied'))
    else setErrorMessage(t('artifact.refineCopyFailed'))
  }

  const continueWithState = async (): Promise<void> => {
    closeAndRestoreFocus()
    setErrorMessage('')
    const draft = getContinueDraft()
    if (draft === '') return
    if (insertDraft !== undefined) {
      const accepted = insertDraft(draft)
      if (accepted !== false) {
        showStatus(t('artifact.continueInserted'))
        return
      }
    }
    const copied = await copyFallback(draft)
    if (copied) showStatus(t('artifact.continueCopied'))
    else setErrorMessage(t('artifact.continueCopyFailed'))
  }

  const updateCurrentTool = (): void => {
    setOpen(false)
    setErrorMessage('')
    setStatusMessage('')
    if (activeTool === undefined) return
    try {
      const outcome = updateSavedTool(activeTool.id, getArtifact())
      if (outcome.ok) {
        track('tool.update')
        showStatus(t('artifact.updatedTool'))
        return
      }
      if (outcome.code === 'too-large') setErrorMessage(t('artifact.saveToolTooLarge'))
      else if (outcome.code === 'quota') setErrorMessage(t('artifact.saveToolQuota'))
      else setErrorMessage(t('artifact.saveToolFailed'))
    } catch {
      setErrorMessage(t('artifact.saveToolFailed'))
    }
  }

  const saveAsTool = (): void => {
    closeAndRestoreFocus()
    setErrorMessage('')
    setStatusMessage('')
    try {
      const outcome = saveToolFromArtifact(getArtifact())
      if (outcome.ok) {
        track('tool.save')
        showStatus(t('artifact.savedAsTool'))
        return
      }
      if (outcome.code === 'limit') setErrorMessage(t('artifact.saveToolLimit', { max: MAX_SAVED_TOOLS }))
      else if (outcome.code === 'too-large') setErrorMessage(t('artifact.saveToolTooLarge'))
      else if (outcome.code === 'quota') setErrorMessage(t('artifact.saveToolQuota'))
      else setErrorMessage(t('artifact.saveToolFailed'))
    } catch {
      setErrorMessage(t('artifact.saveToolFailed'))
    }
  }

  /** 执行用户选择的下载并更新辅助说明。 */
  const exportAs = async (format: 'html' | 'json'): Promise<void> => {
    closeAndRestoreFocus()
    setErrorMessage('')
    setStatusMessage('')
    try {
      const artifact = getArtifact()
      const options = { includeVisualState: hasVisualState && includeVisualState }
      if (format === 'html') await downloadGenuiArtifactHtml(artifact, undefined, options)
      else downloadGenuiArtifactJson(artifact, undefined, options)
      track('export.' + format)
      result('export')
    } catch (error) {
      track('export.' + format + '_failed')
      if (error instanceof GenuiExportError) {
        if (error.code === 'unsupported-custom-component') {
          console.warn('[dsh-genui] standalone export rejected:', error.message)
          setErrorMessage(t('artifact.unsupportedCustom', { types: report.customTypes.join(', ') }))
        } else {
          console.warn('[dsh-genui] artifact export failed:', error.code, error.message)
          setErrorMessage(t('artifact.exportFailed'))
        }
      } else {
        console.warn('[dsh-genui] artifact export failed:', error instanceof Error ? error.message : 'unknown error')
        setErrorMessage(t('artifact.exportFailed'))
      }
    }
  }

  const inlineNoticeId = mediaNotice?.inline ? `${menuId}-inline-notice` : undefined
  const externalNoticeId = mediaNotice?.external ? `${menuId}-external-notice` : undefined
  const customNoticeId = report.customTypes.length > 0 ? `${menuId}-custom-notice` : undefined
  const fileNoticeId = fileVisuals.length > 0 ? `${menuId}-file-notice` : undefined
  const visualNoticeId = report.externalVisuals?.length ? `${menuId}-visual-notice` : undefined
  const htmlDescribedBy = [fileNoticeId, visualNoticeId, inlineNoticeId, externalNoticeId, customNoticeId].filter(Boolean).join(' ') || undefined

  return (
    <div className={css.chrome} ref={rootRef} data-genui-export>
      {statusMessage !== '' && <span className={css.statusOk} role="status" aria-live="polite">{statusMessage}</span>}
      {errorMessage !== '' && <span className={css.statusError} aria-live="polite">{errorMessage}</span>}
      <button
        ref={refineTriggerRef}
        type="button"
        className={css.trigger}
        aria-label={t('artifact.refine')}
        title={t('artifact.refine')}
        aria-haspopup={hasRefineMenu ? 'menu' : undefined}
        aria-expanded={hasRefineMenu ? refineOpen : undefined}
        onClick={() => {
          if (hasRefineMenu) {
            setOpen(false)
            setRefineOpen(value => !value)
          } else {
            void refineCard()
          }
        }}
        onKeyDown={hasRefineMenu
          ? event => onRefineTriggerKeyDown(event, () => { setOpen(false); setRefineOpen(true) })
          : undefined}
      >
        <RefineGlyph />
      </button>
      {hasRefineMenu && refineOpen && (
        <div
          ref={refineMenuRef}
          className={css.menu}
          role="menu"
          aria-label={t('artifact.refineMenuAria')}
          onKeyDown={onRefineMenuKeyDown}
        >
          <button type="button" role="menuitem" tabIndex={-1} className={css.item} onClick={() => void refineCard()}>
            {t('artifact.refineWholeCard')}
          </button>
          {refinableNodes.map(node => (
            <button
              key={node.id}
              type="button"
              role="menuitem"
              tabIndex={-1}
              className={css.item}
              onClick={() => void refineCard(node.id)}
            >
              {node.label}
            </button>
          ))}
        </div>
      )}
      {/* 无边框图标入口：完成态内容不再多出一个描边按钮。图标按钮的 aria-label
          + title 组合与项目里的 panelTpl / panelToggle 一致。 */}
      <button
        ref={triggerRef}
        type="button"
        className={css.trigger}
        aria-label={t('artifact.export')}
        title={t('artifact.export')}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => { setRefineOpen(false); setOpen(value => !value) }}
        onKeyDown={event => onTriggerKeyDown(event, () => { setRefineOpen(false); setOpen(true) })}
      >
        <ExportGlyph />
      </button>
      {open && (
        <div className={css.menu}>
          <div ref={menuRef} className={css.menuList} role="menu" onKeyDown={onMenuKeyDown}>
            {hasContinueContext && (
              <button type="button" role="menuitem" tabIndex={-1} className={css.item} onClick={() => void continueWithState()}>
                {t('artifact.continueWithState')}
              </button>
            )}
            {activeTool !== undefined && (
              <button type="button" role="menuitem" tabIndex={-1} className={css.item} onClick={updateCurrentTool}>{t('artifact.updateTool')}</button>
            )}
            <button type="button" role="menuitem" tabIndex={-1} className={css.item} onClick={saveAsTool}>
              {t(activeTool !== undefined ? 'artifact.saveAsNewTool' : 'artifact.saveTool')}
            </button>
            {hasVisualState && (
              <button type="button" role="menuitemcheckbox" aria-checked={includeVisualState} tabIndex={-1} className={css.item}
                onClick={() => setIncludeVisualState(value => !value)}>
                <span aria-hidden="true">{includeVisualState ? '☑' : '☐'}</span> {t('artifact.includeVisualState')}
              </button>
            )}
            <button type="button" role="menuitem" tabIndex={-1} className={css.item} disabled={report.customTypes.length > 0} aria-describedby={htmlDescribedBy} onClick={() => void exportAs('html')}>{t('artifact.exportHtml')}</button>
            <button type="button" role="menuitem" tabIndex={-1} className={css.item} onClick={() => void exportAs('json')}>{t('artifact.exportJson')}</button>
          </div>
          {mediaNotice?.inline && <span id={inlineNoticeId} className={css.menuNotice}>{t('artifact.inlineMediaNotice')}</span>}
          {mediaNotice?.external && <span id={externalNoticeId} className={css.menuNotice}>{t('artifact.externalMediaNotice')}</span>}
          {report.customTypes.length > 0 && <span id={customNoticeId} className={css.menuNotice}>{t('artifact.unsupportedCustom', { types: report.customTypes.join(', ') })}</span>}
          {fileNoticeId && <span id={fileNoticeId} className={css.menuNotice}>{t('artifact.fileVisualNotice', { count: fileVisuals.length, names: fileVisualNames })}</span>}
          {visualNoticeId && <span id={visualNoticeId} className={css.menuNotice}>{t('artifact.inlineVisualNotice')}</span>}
        </div>
      )}
    </div>
  )
})

export interface ExportableGenuiBlockProps extends GenuiBlockProps {
  usageSurface?: 'inline' | 'tool' | 'sidechat'
  surface?: 'panel' | 'inline'
  streamed?: boolean
  exportEnabled?: boolean
  activeToolId?: string | null
}

/** 在完成态 GenUI 外层显示卡片/节点微调与 artifact 导出菜单。 */
export function ExportableGenuiBlock(props: ExportableGenuiBlockProps) {
  const stateRef = useRef<BlockInteractionState | undefined>(undefined)
  const [liveState, setLiveState] = useState<BlockInteractionState | undefined>(undefined)
  const { exportEnabled = true, usageSurface, surface = 'inline', streamed = false, activeToolId, onStateSnapshot, ...blockProps } = props
  const onStateSnapshotRef = useRef(onStateSnapshot)
  onStateSnapshotRef.current = onStateSnapshot
  const captureState = useCallback((state: BlockInteractionState) => {
    stateRef.current = state
    setLiveState(state)
    onStateSnapshotRef.current?.(state)
  }, [])
  const getArtifact = useCallback(() => createGenuiArtifact(props.spec, stateRef.current), [props.spec])
  const getRefineDraft = useCallback(
    (targetNodeId?: string) => buildCardRefineDraft(props.spec, stateRef.current, {
      ...(targetNodeId !== undefined ? { targetNodeId } : {}),
      surface,
    }),
    [props.spec, surface],
  )
  const getContinueDraft = useCallback(
    () => buildContinueWithStateDraft(props.spec, stateRef.current, { surface }),
    [props.spec, surface],
  )
  const refinableNodes = useMemo(
    () => collectRefinableNodes(props.spec, liveState),
    [props.spec, liveState],
  )
  const hasContinueContext = useMemo(() => {
    if (liveState === undefined) return false
    const summary = extractSanitizedStateSummary(props.spec, liveState)
    if (summary.count > 0) return true
    return resolveValidViewFocus(props.spec, liveState) !== undefined
  }, [props.spec, liveState])
  const { stateKey, spec } = props
  const card = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!usageSurface || !stateKey || !card.current) return
    trackCard(usageSurface, stateKey, spec)
    return observeCard(card.current, stateKey, streamed)
  }, [usageSurface, stateKey, spec, streamed])
  const result = useCallback((kind: LocalResult) => {
    if (!usageSurface || !stateKey) return
    if (kind !== 'export') track('outcome.' + kind)
    if (kind !== 'copy_failed') cardResult(stateKey, streamed)
  }, [stateKey, usageSurface, streamed])
  const interact = ({ target }: { target: EventTarget }) => {
    if (usageSurface && stateKey && card.current && target instanceof Element) interactCard(card.current, target, stateKey, streamed)
  }
  return (
    <div ref={card} data-genui-artifact onClickCapture={interact} onChangeCapture={interact}>
      <CardResult.Provider value={result}>
        <GenuiBlock {...blockProps} onStateSnapshot={captureState} />
        {exportEnabled && (
          <ArtifactExportMenu
            getArtifact={getArtifact}
            getRefineDraft={getRefineDraft}
            {...(activeToolId !== undefined ? { activeToolId } : {})}
            getContinueDraft={getContinueDraft}
            refinableNodes={refinableNodes}
            hasContinueContext={hasContinueContext}
            hasVisualState={liveState?.visualStates !== undefined}
          />
        )}
      </CardResult.Provider>
    </div>
  )
}
