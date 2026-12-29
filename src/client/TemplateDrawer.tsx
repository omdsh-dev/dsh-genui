/**
 * TemplateDrawer — the GenUI template center (new-user onboarding).
 *
 * Browse by category → click a card → inline preview (the demo spec rendered
 * directly by GenuiBlock, dogfooding) + "try it" (insert into the composer) /
 * "copy instruction". The user sees the result first and only then decides to
 * send the instruction to the model — the genui capability manual.
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { genuiTemplates, TEMPLATE_CATEGORIES, categoryLabelKey, type GenuiTemplate, type TemplateCategory } from './templates.ts'
import { useLocaleRevision, useT } from './i18n/index.ts'
import { GenuiBlock } from './GenuiBlock.tsx'
import { ErrorBoundary } from './ErrorBoundary.tsx'
import { fingerprint, loadBlockState, panelStateKey, savedToolStateKey, type BlockInteractionState } from './interaction-store.ts'
import { buildAchievementsSpec } from './achievements.ts'
import { getAchievementSnapshot, subscribeAchievements } from './achievement-store.ts'
import { UsageControl } from './usage-notice.tsx'
import { createGenuiArtifact } from './artifact/create.ts'
import { downloadGenuiArtifactHtml, downloadGenuiArtifactJson } from './artifact/download.ts'
import { analyzeGenuiPortability } from './artifact/portability.ts'
import { track } from './usage.ts'
import { summarizeSpecComponents } from './state-summary.ts'
import {
  deleteSavedTool,
  importToolFromJson,
  listSavedTools,
  MAX_SAVED_TOOLS,
  renameSavedTool,
  subscribeSavedTools,
  type SavedGenuiTool,
} from './tool-store.ts'
import { StatusAnnouncer, useLiveStatus } from './a11y/index.ts'
import { TabStrip } from './TabStrip.tsx'
import css from './TemplateDrawer.module.css'

export interface TemplateDrawerProps {
  /** Try it: insert the template instruction into the composer draft. */
  onUse: (instruction: string) => void
  /** Open a saved personal tool directly in the panel without calling the LLM. */
  onOpenTool?: (tool: SavedGenuiTool) => void
  /** Called right after deleting a tool so the panel can offer a 5-second undo bar. */
  onDeleteTool?: (tool: SavedGenuiTool, state: BlockInteractionState | undefined, index: number) => void
  /** Pre-filled search query from `/panel tool <keyword>`. */
  initialToolQuery?: { query: string; token: number }
  /** Which drawer is open (template center / my tools / trophies), driven by the header. */
  tab: 'templates' | 'tools' | 'achievements'
}

/** Filter ids: `all` plus every template category. Labels are localized. */
const CATEGORIES = ['all', ...TEMPLATE_CATEGORIES] as const
type Category = TemplateCategory | 'all'

/** Copy to clipboard with a legacy fallback (like GenuiCopy). */
function copyText(text: string): Promise<void> {
  if (navigator.clipboard !== undefined) return navigator.clipboard.writeText(text)
  return new Promise((resolve, reject) => {
    try {
      const ta = document.createElement('textarea')
      ta.value = text
      ta.style.position = 'fixed'
      ta.style.opacity = '0'
      document.body.appendChild(ta)
      ta.select()
      document.execCommand('copy')
      ta.remove()
      resolve()
    } catch (error) {
      reject(error instanceof Error ? error : new Error(String(error)))
    }
  })
}

export function TemplateDrawer({ onUse, onOpenTool, onDeleteTool, initialToolQuery, tab }: TemplateDrawerProps) {
  const t = useT()
  const uid = useId()
  const localeRevision = useLocaleRevision()
  const [category, setCategory] = useState<Category>('all')
  const [selected, setSelected] = useState<GenuiTemplate | null>(null)
  const [copied, setCopied] = useState(false)
  const timer = useRef(0)
  // My tools tab state
  const savedTools = useSyncExternalStore(subscribeSavedTools, listSavedTools)
  const [toolQuery, setToolQuery] = useState(initialToolQuery?.query ?? '')
  const [editingToolId, setEditingToolId] = useState<string | null>(null)
  const [editingName, setEditingName] = useState('')
  const [toolNotice, setToolNotice] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const renameInputRef = useRef<HTMLInputElement>(null)
  const renameButtonRefs = useRef(new Map<string, HTMLButtonElement>())
  const restoreRenameIdRef = useRef<string | null>(null)
  const copyStatus = useLiveStatus()
  // Achievements tab: live state snapshot.
  const achievements = useSyncExternalStore(subscribeAchievements, () => getAchievementSnapshot())
  const achievementSpec = useMemo(
    () => buildAchievementsSpec(achievements.state, achievements.unlocked),
    [achievements, localeRevision],
  )

  useEffect(() => () => window.clearTimeout(timer.current), [])

  useEffect(() => {
    if (initialToolQuery !== undefined) {
      setToolQuery(initialToolQuery.query)
    }
  }, [initialToolQuery])

  useEffect(() => {
    if (editingToolId !== null) {
      const input = renameInputRef.current
      if (input !== null) {
        input.focus({ preventScroll: true })
        input.select()
      }
      return
    }
    const idToRestore = restoreRenameIdRef.current
    if (idToRestore === null) return
    restoreRenameIdRef.current = null
    const button = renameButtonRefs.current.get(idToRestore)
    if (button?.isConnected) button.focus({ preventScroll: true })
  }, [editingToolId])

  // Rebuilt when the locale changes: `t` keeps a stable identity, so the
  // revision — not `t` — is what invalidates this memo.
  const items = useMemo(
    () => {
      const all = genuiTemplates()
      return category === 'all' ? [...all] : all.filter(tpl => tpl.category === category)
    },
    [category, localeRevision],
  )

  const filteredTools = useMemo(() => {
    const q = toolQuery.trim().toLowerCase()
    if (q === '') return savedTools
    return savedTools.filter(tool => {
      const components = summarizeSpecComponents(tool.artifact.spec).join(' ').toLowerCase()
      return tool.name.toLowerCase().includes(q)
        || (tool.artifact.spec.title ?? '').toLowerCase().includes(q)
        || components.includes(q)
    })
  }, [savedTools, toolQuery])
  const activeCategoryIndex = CATEGORIES.indexOf(category)
  const selectCategoryIndex = useCallback((index: number) => {
    const next = CATEGORIES[index]
    if (next !== undefined) {
      setCategory(next)
      setSelected(null)
    }
  }, [])
  const categories = useMemo(
    () => CATEGORIES.map(c => ({ label: t(categoryLabelKey(c)) })),
    [localeRevision, t],
  )

  const copy = async (text: string): Promise<void> => {
    try {
      await copyText(text)
      setCopied(true)
      copyStatus.announce(t('label.copiedToClipboard'))
      window.clearTimeout(timer.current)
      timer.current = window.setTimeout(() => setCopied(false), 1500)
    } catch {
      copyStatus.announce(t('label.copyFailed'))
    }
  }

  const handleImportFile = async (event: React.ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    try {
      const raw = await file.text()
      const outcome = importToolFromJson(raw)
      if (outcome.ok) {
        track('tool.import')
        setToolNotice({ kind: 'ok', text: t('tools.importSuccess', { name: outcome.tool.name }) })
        onOpenTool?.(outcome.tool)
        return
      }
      if (outcome.code === 'parse') setToolNotice({ kind: 'error', text: t('tools.importParseError') })
      else if (outcome.code === 'limit') setToolNotice({ kind: 'error', text: t('artifact.saveToolLimit', { max: MAX_SAVED_TOOLS }) })
      else if (outcome.code === 'too-large') setToolNotice({ kind: 'error', text: t('artifact.saveToolTooLarge') })
      else if (outcome.code === 'quota') setToolNotice({ kind: 'error', text: t('artifact.saveToolQuota') })
      else setToolNotice({ kind: 'error', text: t('tools.importInvalidError') })
    } catch {
      setToolNotice({ kind: 'error', text: t('tools.importParseError') })
    }
  }

  const cancelRename = (toolId: string): void => {
    restoreRenameIdRef.current = toolId
    setEditingToolId(null)
  }

  const commitRename = (toolId: string): void => {
    if (renameSavedTool(toolId, editingName)) {
      restoreRenameIdRef.current = toolId
      setEditingToolId(null)
      setEditingName('')
    }
  }

  const exportToolJson = (tool: SavedGenuiTool): void => {
    try {
      const liveState = loadBlockState(savedToolStateKey(tool.id)) ?? tool.artifact.state
      const artifact = createGenuiArtifact(tool.artifact.spec, liveState, tool.artifact.presentation)
      downloadGenuiArtifactJson(artifact, tool.name)
      track('export.json')
    } catch {
      track('export.json_failed')
      setToolNotice({ kind: 'error', text: t('artifact.exportFailed') })
    }
  }

  const exportToolHtml = async (tool: SavedGenuiTool): Promise<void> => {
    try {
      const report = analyzeGenuiPortability(tool.artifact.spec)
      if (report.customTypes.length > 0) {
        setToolNotice({ kind: 'error', text: t('artifact.unsupportedCustom', { types: report.customTypes.join(', ') }) })
        return
      }
      const liveState = loadBlockState(savedToolStateKey(tool.id)) ?? tool.artifact.state
      const artifact = createGenuiArtifact(tool.artifact.spec, liveState, tool.artifact.presentation)
      await downloadGenuiArtifactHtml(artifact, tool.name)
      track('export.html')
    } catch {
      track('export.html_failed')
      setToolNotice({ kind: 'error', text: t('artifact.exportFailed') })
    }
  }

  const handleDeleteTool = (tool: SavedGenuiTool): void => {
    const index = savedTools.findIndex(item => item.id === tool.id)
    const snapshot = loadBlockState(savedToolStateKey(tool.id)) ?? tool.artifact.state
    if (deleteSavedTool(tool.id)) {
      track('tool.delete')
      onDeleteTool?.(tool, snapshot, index < 0 ? 0 : index)
    }
  }

  return (
    <div className={css.wrap} data-genui-templates={tab === 'templates' ? undefined : tab}>
      {tab === 'achievements' ? (
        <div className={css.achievements} data-genui-achievements>
          <ErrorBoundary resetKey={panelStateKey('genui-achievements', JSON.stringify(achievementSpec))} label={t('tpl.boundary.achievements')}>
            <GenuiBlock spec={achievementSpec} stateKey={panelStateKey('genui-achievements', JSON.stringify(achievementSpec))} />
          </ErrorBoundary>
          <UsageControl disabled={false} drawer />
        </div>
      ) : tab === 'tools' ? (
        <div className={css.toolsWrap} data-genui-my-tools>
          <div className={css.toolsBar}>
            <input
              type="search"
              className={css.toolsSearch}
              value={toolQuery}
              placeholder={t('tools.searchPlaceholder')}
              aria-label={t('tools.searchPlaceholder')}
              onChange={event => setToolQuery(event.target.value)}
            />
            <span className={css.toolsCount}>{t('tools.count', { count: savedTools.length })}</span>
            <button
              type="button"
              className={css.try}
              onClick={() => fileInputRef.current?.click()}
            >
              {t('tools.import')}
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,.genui.json,application/json"
              className={css.hiddenFile}
              aria-label={t('tools.import')}
              onChange={event => void handleImportFile(event)}
            />
          </div>
          {toolNotice !== null && (
            <div
              role={toolNotice.kind === 'error' ? 'alert' : 'status'}
              className={toolNotice.kind === 'error' ? css.toolsError : css.toolsNotice}
            >
              {toolNotice.text}
            </div>
          )}
          {savedTools.length === 0 ? (
            <div className={css.toolsEmpty}>{t('tools.empty')}</div>
          ) : filteredTools.length === 0 ? (
            <div className={css.toolsEmpty}>{t('tools.noMatch')}</div>
          ) : (
            <div className={css.list}>
              {filteredTools.map(tool => {
                const components = summarizeSpecComponents(tool.artifact.spec, 4).join(' · ')
                const portability = analyzeGenuiPortability(tool.artifact.spec)
                const hasCustom = portability.customTypes.length > 0
                const isEditing = editingToolId === tool.id
                return (
                  <div key={tool.id} className={css.toolCard} data-genui-tool-card={tool.id}>
                    {isEditing ? (
                      <div className={css.toolRenameRow}>
                        <input
                          ref={renameInputRef}
                          type="text"
                          className={css.toolRenameInput}
                          value={editingName}
                          aria-label={t('tools.renameInputAria')}
                          onChange={event => setEditingName(event.target.value)}
                          onKeyDown={event => {
                            if (event.key === 'Enter') {
                              event.preventDefault()
                              commitRename(tool.id)
                            } else if (event.key === 'Escape') {
                              event.preventDefault()
                              cancelRename(tool.id)
                            }
                          }}
                        />
                        <button type="button" className={css.try} onClick={() => commitRename(tool.id)}>
                          {t('tools.renameSave')}
                        </button>
                        <button type="button" className={css.copy} onClick={() => cancelRename(tool.id)}>
                          {t('tools.renameCancel')}
                        </button>
                      </div>
                    ) : (
                      <>
                        <span className={css.cardName}>{tool.name}</span>
                        {components !== '' && <span className={css.cardMeta}>{components}</span>}
                      </>
                    )}
                    <div className={css.toolActions}>
                      <button
                        type="button"
                        className={css.try}
                        onClick={() => onOpenTool?.(tool)}
                      >
                        {t('tools.open')}
                      </button>
                      {!isEditing && (
                        <button
                          ref={el => {
                            if (el !== null) renameButtonRefs.current.set(tool.id, el)
                            else renameButtonRefs.current.delete(tool.id)
                          }}
                          type="button"
                          className={css.copy}
                          onClick={() => {
                            setEditingToolId(tool.id)
                            setEditingName(tool.name)
                          }}
                        >
                          {t('tools.rename')}
                        </button>
                      )}
                      <button
                        type="button"
                        className={css.copy}
                        onClick={() => exportToolJson(tool)}
                      >
                        {t('tools.exportJson')}
                      </button>
                      <button
                        type="button"
                        className={css.copy}
                        disabled={hasCustom}
                        title={hasCustom ? t('artifact.unsupportedCustom', { types: portability.customTypes.join(', ') }) : undefined}
                        onClick={() => void exportToolHtml(tool)}
                      >
                        {t('tools.exportHtml')}
                      </button>
                      <button
                        type="button"
                        className={css.toolDelete}
                        onClick={() => handleDeleteTool(tool)}
                      >
                        {t('tools.delete')}
                      </button>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      ) : (
        <>
          <TabStrip
            uid={uid}
            list={categories}
            label={t('tpl.categories.aria')}
            active={activeCategoryIndex}
            onSelect={selectCategoryIndex}
          />
          <div
            id={`${uid}-panel`}
            role="tabpanel"
            aria-labelledby={`${uid}-tab-${activeCategoryIndex}`}
            className={css.list}
          >
            {items.map(tpl => (
              <button
                key={tpl.id}
                type="button"
                aria-expanded={selected?.id === tpl.id}
                className={`${css.card}${selected?.id === tpl.id ? ` ${css.cardActive}` : ''}`}
                onClick={() => setSelected(prev => (prev?.id === tpl.id ? null : tpl))}
              >
                <span className={css.cardName}>{tpl.name}</span>
                <span className={css.cardMeta}>{t(categoryLabelKey(tpl.category))}</span>
                <span className={css.cardDesc}>{tpl.description}</span>
              </button>
            ))}
          </div>
          {selected !== null && (
            <div className={css.detail} data-genui-template-preview>
              <div className={css.toolbar}>
                <span className={css.toolbarTitle}>{selected.name}</span>
                <button type="button" className={css.try} onClick={() => onUse(selected.instruction)}>
                  {t('tpl.try')}
                </button>
                <button type="button" className={css.copy} onClick={() => void copy(selected.instruction)}>
                  {copied ? t('tpl.copied') : t('tpl.copy')}
                </button>
              </div>
              <div className={css.preview}>
                <ErrorBoundary resetKey={`${panelStateKey('genui-tpl', selected.id)}:${fingerprint(JSON.stringify(selected.demo))}`} label={t('tpl.boundary.preview')}>
                  <GenuiBlock spec={selected.demo} stateKey={panelStateKey('genui-tpl', selected.id)} />
                </ErrorBoundary>
              </div>
            </div>
          )}
          <StatusAnnouncer message={copyStatus.message} politeness="polite" />
        </>
      )}
    </div>
  )
}
