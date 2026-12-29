/**
 * GenUI settings page.
 *
 * Mounted into the host settings shell's `settings.section` slot when the
 * host exposes the `configForms` service (DSH 0.3+) and serves the plugin's
 * `genui` namespace. Every field of the plugin Config is volatile, so saving
 * persists through the host's config editor and the Loader applies the edit
 * without remounting the plugin.
 *
 * The page deliberately renders its own controls instead of importing host
 * UI primitives: this package already ships a renderer and must keep working
 * on hosts without those client packages.
 */

import { useCallback, useSyncExternalStore, useState, type ChangeEvent } from 'react'
import type { Context } from '@deepseek-ai/cordis'
import type {
  ConfigForm,
  ConfigFormSnapshot,
  ConfigForms,
  SettingsSectionOwnerProps,
} from '@deepseek-ai/dsh-client-ui-settings/client'
import { t as translate, useT } from './i18n/index.ts'
import {
  DEFAULT_FENCE_SECTION,
  DEFAULT_PROMPT_MODE,
  FENCE_SECTIONS,
  MAX_CUSTOM_PROMPT_CHARS,
  PROMPT_MODES,
  type FenceSection,
  type PromptMode,
} from '../shared/prompt-limits.ts'
import { customPromptCapacity } from '../shared/fence-prompt.ts'
import {
  isValidMermaidSize,
  MAX_MERMAID_HEIGHT,
  MAX_MERMAID_MAX_WIDTH,
  MIN_MERMAID_HEIGHT,
  MIN_MERMAID_MAX_WIDTH,
  normalizeMermaidSize,
  type MermaidHeightMode,
  type MermaidOverflowMode,
} from '../shared/mermaid-size.ts'
import { bindMermaidSizeConfig } from './mermaid-config.ts'
import { bindGenuiBaseUrl } from './base-url.ts'
import { DEFAULT_SKILL_MODE, SKILL_MODES, type SkillMode } from '../shared/skill-mode.ts'
import {
  DEFAULT_QR_SCAN_TTL_MS,
  isValidPublicOrigin,
  isValidQrScanTtlMs,
  normalizePublicOrigin,
} from '../shared/qr-config.ts'
import { track } from './usage.ts'
import { UsageControl } from './usage-notice.tsx'
import { UsageSummary } from './UsageSummary.tsx'
import {
  DEFAULT_VISUAL_DIR_LABEL,
  DEFAULT_VISUAL_MODE,
  MAX_VISUAL_DIR_CHARS,
  isVisualMode,
  type VisualMode,
} from '../shared/visual.ts'
import styles from './settings.module.css'

export type PathOp = Parameters<ConfigForm<Record<string, unknown>>['mutate']>[0][number]

/** Minimal structural view of the host's shared config form snapshot. */
export type ConfigFormSnapshotLike = Pick<
  ConfigFormSnapshot<Record<string, unknown>>,
  'status' | 'value' | 'revision' | 'writable'
>

/** Minimal structural view of the host's shared config form. */
export interface ConfigFormLike {
  getSnapshot(): ConfigFormSnapshotLike
  subscribe(listener: () => void): () => void
  mutate(ops: readonly PathOp[], expectedRevision?: number): Promise<boolean>
}

/** The editable fields, resolved for rendering. */
export interface GenuiSettingsValue {
  fenceSection: FenceSection
  skillMode: SkillMode
  renderUiTool: boolean
  fenceFeedback: boolean
  customPrompt: string
  promptMode: PromptMode
  mermaidHeightMode: MermaidHeightMode
  mermaidHeight: number
  mermaidOverflow: MermaidOverflowMode
  mermaidMaxWidth: number
  publicOrigin: string
  qrScanTtlMs: number
  visualMode: VisualMode
  visualDir: string
}

/** Normalize a raw host value into the page's draft shape. */
export function settingsValueOf(raw: Record<string, unknown> | undefined): GenuiSettingsValue {
  const section = raw?.fenceSection
  const skillMode = raw?.skillMode
  const mode = raw?.promptMode
  const prompt = raw?.customPrompt
  const mermaid = normalizeMermaidSize(raw)
  const rawOrigin = raw?.publicOrigin
  const rawTtl = raw?.qrScanTtlMs
  const visualMode = raw?.visualMode
  const visualDir = raw?.visualDir
  return {
    fenceSection: (FENCE_SECTIONS as readonly unknown[]).includes(section) ? section as FenceSection : DEFAULT_FENCE_SECTION,
    skillMode: (SKILL_MODES as readonly unknown[]).includes(skillMode) ? skillMode as SkillMode : DEFAULT_SKILL_MODE,
    renderUiTool: raw?.renderUiTool !== false,
    fenceFeedback: raw?.fenceFeedback !== false,
    customPrompt: typeof prompt === 'string' ? prompt : '',
    promptMode: (PROMPT_MODES as readonly unknown[]).includes(mode) ? mode as PromptMode : DEFAULT_PROMPT_MODE,
    mermaidHeightMode: mermaid.mode,
    mermaidHeight: mermaid.height,
    mermaidOverflow: mermaid.overflow,
    mermaidMaxWidth: mermaid.maxWidth,
    publicOrigin: typeof rawOrigin === 'string' ? rawOrigin.trim() : '',
    qrScanTtlMs: typeof rawTtl === 'number' && isValidQrScanTtlMs(rawTtl) ? rawTtl : DEFAULT_QR_SCAN_TTL_MS,
    visualMode: isVisualMode(visualMode) ? visualMode : DEFAULT_VISUAL_MODE,
    visualDir: typeof visualDir === 'string' ? visualDir : '',
  }
}

/** The edits the user made on top of the host's current value. */
export type GenuiSettingsDraft = Partial<GenuiSettingsValue>

/**
 * Build the path operations for one save. Only fields that differ from the
 * host's accepted value are sent, so unrelated fields another surface edits
 * are never overwritten with stale copies.
 */
export function settingsOps(current: GenuiSettingsValue, next: GenuiSettingsValue): PathOp[] {
  const ops: PathOp[] = []
  for (const key of ['fenceSection', 'skillMode', 'renderUiTool', 'fenceFeedback', 'customPrompt', 'promptMode', 'mermaidHeightMode', 'mermaidHeight', 'mermaidOverflow', 'mermaidMaxWidth', 'visualMode'] as const) {
    if (current[key] !== next[key]) ops.push({ op: 'set', path: [key], value: next[key] })
  }
  const trimmedOrigin = next.publicOrigin.trim()
  const normalizedOrigin = trimmedOrigin === ''
    ? ''
    : (isValidPublicOrigin(trimmedOrigin) ? normalizePublicOrigin(trimmedOrigin) : trimmedOrigin)
  if (current.publicOrigin !== normalizedOrigin) {
    ops.push({ op: 'set', path: ['publicOrigin'], value: normalizedOrigin })
  }
  if (current.qrScanTtlMs !== next.qrScanTtlMs) {
    ops.push({ op: 'set', path: ['qrScanTtlMs'], value: next.qrScanTtlMs })
  }
  // The host trims visualDir; persist the trimmed form so the schema's raw
  // length limit matches the trimmed-length validation in checkVisualDir.
  const visualDir = next.visualDir.trim()
  if (current.visualDir.trim() !== visualDir) ops.push({ op: 'set', path: ['visualDir'], value: visualDir })
  return ops
}

/** Validation result for the visual directory (trimmed length, empty = default dir). */
export type VisualDirCheck =
  | { ok: true }
  | { ok: false; reason: 'too-long'; length: number }

/** Validate the configured visual directory against the schema limit. */
export function checkVisualDir(value: Pick<GenuiSettingsValue, 'visualDir'>): VisualDirCheck {
  const length = value.visualDir.trim().length
  if (length > MAX_VISUAL_DIR_CHARS) return { ok: false, reason: 'too-long', length }
  return { ok: true }
}

/** Validation result for the custom prompt under the draft configuration. */
export type PromptCheck =
  | { ok: true; warning?: 'fallback-truncation'; length?: number; capacity?: number; fallbackCapacity?: number }
  | { ok: false; reason: 'too-long' | 'over-capacity'; length: number; capacity: number }

/** Validate the custom prompt text against the hard limit and live budget. */
export function checkPrompt(value: GenuiSettingsValue): PromptCheck {
  const length = value.customPrompt.length
  if (length > MAX_CUSTOM_PROMPT_CHARS) return { ok: false, reason: 'too-long', length, capacity: MAX_CUSTOM_PROMPT_CHARS }
  if (value.fenceSection === false || length === 0) return { ok: true }
  const cfg = {
    fenceSection: value.fenceSection,
    renderUiTool: value.renderUiTool,
    promptMode: value.promptMode,
    visualMode: value.visualMode,
    visualDir: value.visualDir.trim(),
  }
  const skillCapacity = customPromptCapacity(cfg, { skillAvailable: true })
  if (length > skillCapacity) return { ok: false, reason: 'over-capacity', length, capacity: skillCapacity }
  const fallbackCapacity = customPromptCapacity(cfg, { skillAvailable: false })
  if (length > fallbackCapacity) {
    return { ok: true, warning: 'fallback-truncation', length, capacity: skillCapacity, fallbackCapacity }
  }
  return { ok: true }
}

/** Props the settings page renders from. */
export interface GenuiSettingsPanelProps {
  form: ConfigFormLike
}

/**
 * The GenUI settings page body: fence tier, channel switches, and the custom
 * prompt editor with live character accounting.
 */
export function GenuiSettingsPanel({ form }: GenuiSettingsPanelProps) {
  const t = useT()
  const subscribe = useCallback((listener: () => void) => form.subscribe(listener), [form])
  const getSnapshot = useCallback(() => form.getSnapshot(), [form])
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
  const saved = settingsValueOf(snapshot.value)
  const [draft, setDraft] = useState<GenuiSettingsDraft | undefined>(undefined)
  const [state, setState] = useState<{ phase: 'idle' | 'saving' | 'saved' | 'failed'; message?: string }>({ phase: 'idle' })
  const value: GenuiSettingsValue = { ...saved, ...draft }
  const dirty = draft !== undefined && settingsOps(saved, value).length > 0
  const check = checkPrompt(value)
  const sizeValid = isValidMermaidSize({ height: value.mermaidHeight, maxWidth: value.mermaidMaxWidth })
  const dirCheck = checkVisualDir(value)
  const originValid = isValidPublicOrigin(value.publicOrigin)
  // URL canonicalizes IPv4 shorthand and IPv6 literals. A local address is valid
  // for same-device testing, so explain its scope without blocking a save.
  const host = originValid && value.publicOrigin.trim() ? new URL(value.publicOrigin).hostname.replace(/\.$/, '') : ''
  const loopback = host === 'localhost' || host.endsWith('.localhost') || host === '[::1]' || /^127\.\d+\.\d+\.\d+$/.test(host)
  const legacyTtl = value.qrScanTtlMs === saved.qrScanTtlMs && value.qrScanTtlMs % 60_000 !== 0
  const ttlValid = isValidQrScanTtlMs(value.qrScanTtlMs) && (legacyTtl || value.qrScanTtlMs % 60_000 === 0)
  const qrValid = originValid && ttlValid
  const ready = snapshot.status === 'ready'
  const writable = snapshot.writable
  const disabled = !ready || !writable || state.phase === 'saving'
  const promptDisabled = disabled || value.fenceSection === false
  const capacityCfg = {
    fenceSection: value.fenceSection,
    renderUiTool: value.renderUiTool,
    promptMode: value.promptMode,
    visualMode: value.visualMode,
    visualDir: value.visualDir.trim(),
  }
  const skillCapacity = value.fenceSection === false
    ? 0
    : customPromptCapacity(capacityCfg, { skillAvailable: true })
  const fallbackCapacity = value.fenceSection === false
    ? 0
    : customPromptCapacity(capacityCfg, { skillAvailable: false })

  const edit = <K extends keyof GenuiSettingsValue>(key: K, next: GenuiSettingsValue[K]): void => {
    setState({ phase: 'idle' })
    setDraft({ ...draft, [key]: next })
  }

  const save = (): void => {
    if (!dirty || !check.ok || !sizeValid || !qrValid || !dirCheck.ok || disabled) return
    setState({ phase: 'saving' })
    const ops = settingsOps(saved, value)
    void form.mutate(ops, snapshot.revision).then((ok) => {
      track(ok ? 'settings.saved' : 'settings.failed')
      if (ok) {
        track(value.skillMode === 'compact' ? 'settings.skill_compact' : 'settings.skill_full')
        setDraft(undefined)
        setState({ phase: 'saved' })
      } else {
        setState({ phase: 'failed', message: t('settings.saveFailed') })
      }
    }).catch((error: unknown) => {
      track('settings.failed')
      setState({ phase: 'failed', message: error instanceof Error ? error.message : String(error) })
    })
  }

  const discard = (): void => {
    setDraft(undefined)
    setState({ phase: 'idle' })
  }

  return (
    <div className={styles.page} data-genui-settings="">
      <header className={styles.header}>
        <h2 className={styles.title}>{t('settings.title')}</h2>
        <p className={styles.lead}>{t('settings.lead')}</p>
      </header>

      {!ready ? (
        <p className={styles.notice} role="status">
          {snapshot.status === 'unavailable' ? t('settings.unavailable') : t('settings.loading')}
        </p>
      ) : null}
      {ready && !writable ? (
        <p className={styles.notice} role="status">{t('settings.readOnly')}</p>
      ) : null}

      <section className={styles.section} aria-labelledby="genui-settings-tier">
        <h3 id="genui-settings-tier" className={styles.sectionTitle}>{t('settings.tierTitle')}</h3>
        <p className={styles.hint}>{t('settings.tierHint')}</p>
        <div className={styles.tiers} role="radiogroup" aria-labelledby="genui-settings-tier">
          {([
            { value: 'full' as const, label: t('settings.tier.full'), desc: t('settings.tier.fullDesc') },
            { value: 'minimal' as const, label: t('settings.tier.minimal'), desc: t('settings.tier.minimalDesc') },
            { value: 'strict' as const, label: t('settings.tier.strict'), desc: t('settings.tier.strictDesc') },
            { value: false as const, label: t('settings.tier.false'), desc: t('settings.tier.falseDesc') },
          ]).map(option => (
            <label
              key={String(option.value)}
              className={`${styles.tier} ${value.fenceSection === option.value ? styles.tierActive : ''}`}
              data-tier={String(option.value)}
            >
              <input
                type="radio"
                name="genui-fence-section"
                value={String(option.value)}
                checked={value.fenceSection === option.value}
                disabled={disabled}
                onChange={() => edit('fenceSection', option.value)}
              />
              <span className={styles.tierText}>
                <span className={styles.tierLabel}>{option.label}</span>
                <span className={styles.tierDesc}>{option.desc}</span>
              </span>
            </label>
          ))}
        </div>
      </section>

      <section className={styles.section} aria-labelledby="genui-settings-skill-mode">
        <h3 id="genui-settings-skill-mode" className={styles.sectionTitle}>{t('settings.skillModeTitle')}</h3>
        <p className={styles.hint}>{t('settings.skillModeHint')}</p>
        <div className={styles.tiers} role="radiogroup" aria-labelledby="genui-settings-skill-mode">
          {([
            { value: 'full' as const, label: t('settings.skillMode.full'), desc: t('settings.skillMode.fullDesc') },
            { value: 'compact' as const, label: t('settings.skillMode.compact'), desc: t('settings.skillMode.compactDesc') },
          ]).map(option => (
            <label
              key={option.value}
              className={`${styles.tier} ${value.skillMode === option.value ? styles.tierActive : ''}`}
              data-skill-mode={option.value}
            >
              <input
                type="radio"
                name="genui-skill-mode"
                value={option.value}
                checked={value.skillMode === option.value}
                disabled={disabled}
                onChange={() => edit('skillMode', option.value)}
              />
              <span className={styles.tierText}>
                <span className={styles.tierLabel}>{option.label}</span>
                <span className={styles.tierDesc}>{option.desc}</span>
              </span>
            </label>
          ))}
        </div>
      </section>

      <section className={styles.section} aria-labelledby="genui-settings-channels">
        <h3 id="genui-settings-channels" className={styles.sectionTitle}>{t('settings.channelsTitle')}</h3>
        <div className={styles.row}>
          <label className={styles.rowText} htmlFor="genui-settings-render-ui">
            <span className={styles.rowLabel}>{t('settings.renderUiLabel')}</span>
            <span className={styles.hint}>{t('settings.renderUiHint')}</span>
          </label>
          <input
            id="genui-settings-render-ui"
            className={styles.switch}
            type="checkbox"
            role="switch"
            aria-checked={value.renderUiTool}
            checked={value.renderUiTool}
            disabled={disabled}
            onChange={(event: ChangeEvent<HTMLInputElement>) => edit('renderUiTool', event.target.checked)}
          />
        </div>
        <div className={styles.row}>
          <label className={styles.rowText} htmlFor="genui-settings-feedback">
            <span className={styles.rowLabel}>{t('settings.fenceFeedbackLabel')}</span>
            <span className={styles.hint}>{t('settings.fenceFeedbackHint')}</span>
          </label>
          <input
            id="genui-settings-feedback"
            className={styles.switch}
            type="checkbox"
            role="switch"
            aria-checked={value.fenceFeedback}
            checked={value.fenceFeedback}
            disabled={disabled}
            onChange={(event: ChangeEvent<HTMLInputElement>) => edit('fenceFeedback', event.target.checked)}
          />
        </div>
      </section>

      <section className={styles.section} aria-labelledby="genui-settings-prompt">
        <h3 id="genui-settings-prompt" className={styles.sectionTitle}>{t('settings.promptTitle')}</h3>
        <p className={styles.hint}>{t('settings.promptHint')}</p>
        <div className={styles.modes} role="radiogroup" aria-label={t('settings.promptModeTitle')}>
          {([
            { value: 'append' as const, label: t('settings.promptMode.append'), desc: t('settings.promptMode.appendDesc') },
            { value: 'override' as const, label: t('settings.promptMode.override'), desc: t('settings.promptMode.overrideDesc') },
          ]).map(option => (
            <label key={option.value} className={styles.mode}>
              <input
                type="radio"
                name="genui-prompt-mode"
                value={option.value}
                checked={value.promptMode === option.value}
                disabled={promptDisabled}
                onChange={() => edit('promptMode', option.value)}
              />
              <span className={styles.tierText}>
                <span className={styles.tierLabel}>{option.label}</span>
                <span className={styles.tierDesc}>{option.desc}</span>
              </span>
            </label>
          ))}
        </div>
        <label className={styles.fieldLabel} htmlFor="genui-settings-custom-prompt">{t('settings.promptLabel')}</label>
        <textarea
          id="genui-settings-custom-prompt"
          className={`${styles.textarea} ${check.ok ? '' : styles.invalid}`}
          rows={6}
          value={value.customPrompt}
          placeholder={t('settings.promptPlaceholder')}
          disabled={promptDisabled}
          aria-invalid={!check.ok}
          aria-describedby={!check.ok ? 'genui-settings-custom-prompt-error' : undefined}
          onChange={(event: ChangeEvent<HTMLTextAreaElement>) => edit('customPrompt', event.target.value)}
        />
        <div className={styles.counter}>
          <span>{t('settings.charCount', { count: value.customPrompt.length, max: MAX_CUSTOM_PROMPT_CHARS })}</span>
          {value.fenceSection !== false ? (
            <span>
              {fallbackCapacity < skillCapacity
                ? t('settings.capacityWithFallback', { capacity: skillCapacity, fallback: fallbackCapacity })
                : t('settings.capacity', { capacity: skillCapacity })}
            </span>
          ) : null}
        </div>
        {value.fenceSection === false ? (
          <p className={styles.notice} role="note">{t('settings.promptDisabledNote')}</p>
        ) : null}
        {check.ok && check.warning === 'fallback-truncation' && check.fallbackCapacity !== undefined ? (
          <p className={styles.notice} role="status">
            {t('settings.promptFallbackNotice', { length: check.length ?? value.customPrompt.length, fallback: check.fallbackCapacity })}
          </p>
        ) : null}
        {!check.ok ? (
          <p id="genui-settings-custom-prompt-error" className={styles.error} role="alert">
            {check.reason === 'too-long'
              ? t('settings.promptTooLong', { max: MAX_CUSTOM_PROMPT_CHARS })
              : t('settings.promptOverCapacity', { length: check.length, capacity: check.capacity })}
          </p>
        ) : null}
        <p className={styles.hint}>{t('settings.promptEffective', { count: value.customPrompt.trim().length > 0 && value.fenceSection !== false ? 1 : 0 })}</p>
      </section>

      <section className={styles.section} aria-labelledby="genui-settings-mermaid">
        <h3 id="genui-settings-mermaid" className={styles.sectionTitle}>{t('settings.mermaidTitle')}</h3>
        <p className={styles.hint}>{t('settings.mermaidHint')}</p>
        <div className={styles.modes} role="radiogroup" aria-labelledby="genui-settings-mermaid">
          {([
            { value: 'auto' as const, label: t('settings.mermaidMode.auto'), desc: t('settings.mermaidMode.autoDesc') },
            { value: 'fixed' as const, label: t('settings.mermaidMode.fixed'), desc: t('settings.mermaidMode.fixedDesc') },
          ]).map(option => (
            <label key={option.value} className={styles.mode}>
              <input
                type="radio"
                name="genui-mermaid-height-mode"
                value={option.value}
                checked={value.mermaidHeightMode === option.value}
                disabled={disabled}
                onChange={() => edit('mermaidHeightMode', option.value)}
              />
              <span className={styles.tierText}>
                <span className={styles.tierLabel}>{option.label}</span>
                <span className={styles.tierDesc}>{option.desc}</span>
              </span>
            </label>
          ))}
        </div>
        <div className={styles.row}>
          <label className={styles.rowText} htmlFor="genui-settings-mermaid-height">
            <span className={styles.rowLabel}>{t('settings.mermaidHeightLabel')}</span>
            <span className={styles.hint}>{t('settings.mermaidHeightHint', { min: MIN_MERMAID_HEIGHT, max: MAX_MERMAID_HEIGHT })}</span>
          </label>
          <input
            id="genui-settings-mermaid-height"
            className={`${styles.number} ${sizeValid ? '' : styles.invalid}`}
            type="number"
            inputMode="numeric"
            min={MIN_MERMAID_HEIGHT}
            max={MAX_MERMAID_HEIGHT}
            step={10}
            value={Number.isFinite(value.mermaidHeight) ? value.mermaidHeight : ''}
            disabled={disabled || value.mermaidHeightMode !== 'fixed'}
            aria-invalid={!sizeValid}
            aria-describedby={!sizeValid ? 'genui-settings-mermaid-size-error' : undefined}
            onChange={(event: ChangeEvent<HTMLInputElement>) => edit('mermaidHeight', event.target.value === '' ? Number.NaN : Number(event.target.value))}
          />
        </div>
        {value.mermaidHeightMode !== 'fixed' ? (
          <p className={styles.hint} id="genui-settings-mermaid-height-note">{t('settings.mermaidHeightAutoNote')}</p>
        ) : null}
        <div className={styles.row}>
          <label className={styles.rowText} htmlFor="genui-settings-mermaid-max-width">
            <span className={styles.rowLabel}>{t('settings.mermaidMaxWidthLabel')}</span>
            <span className={styles.hint}>{t('settings.mermaidMaxWidthHint', { min: MIN_MERMAID_MAX_WIDTH, max: MAX_MERMAID_MAX_WIDTH })}</span>
          </label>
          <input
            id="genui-settings-mermaid-max-width"
            className={`${styles.number} ${sizeValid ? '' : styles.invalid}`}
            type="number"
            inputMode="numeric"
            min={MIN_MERMAID_MAX_WIDTH}
            max={MAX_MERMAID_MAX_WIDTH}
            step={20}
            value={Number.isFinite(value.mermaidMaxWidth) ? value.mermaidMaxWidth : ''}
            disabled={disabled}
            aria-invalid={!sizeValid}
            aria-describedby={!sizeValid ? 'genui-settings-mermaid-size-error' : undefined}
            onChange={(event: ChangeEvent<HTMLInputElement>) => edit('mermaidMaxWidth', event.target.value === '' ? Number.NaN : Number(event.target.value))}
          />
        </div>
        {value.mermaidHeightMode === 'fixed' ? (
          <div className={styles.modes} role="radiogroup" aria-label={t('settings.mermaidOverflowLabel')}>
            {([
              { value: 'scroll' as const, label: t('settings.mermaidOverflow.scroll'), desc: t('settings.mermaidOverflow.scrollDesc') },
              { value: 'scale' as const, label: t('settings.mermaidOverflow.scale'), desc: t('settings.mermaidOverflow.scaleDesc') },
            ]).map(option => (
              <label key={option.value} className={styles.mode}>
                <input
                  type="radio"
                  name="genui-mermaid-overflow"
                  value={option.value}
                  checked={value.mermaidOverflow === option.value}
                  disabled={disabled}
                  onChange={() => edit('mermaidOverflow', option.value)}
                />
                <span className={styles.tierText}>
                  <span className={styles.tierLabel}>{option.label}</span>
                  <span className={styles.tierDesc}>{option.desc}</span>
                </span>
              </label>
            ))}
          </div>
        ) : null}
        {!sizeValid ? <p id="genui-settings-mermaid-size-error" className={styles.error} role="alert">{t('settings.mermaidSizeInvalid', { minHeight: MIN_MERMAID_HEIGHT, maxHeight: MAX_MERMAID_HEIGHT, minWidth: MIN_MERMAID_MAX_WIDTH, maxWidth: MAX_MERMAID_MAX_WIDTH })}</p> : null}
      </section>

      <section className={styles.section} aria-labelledby="genui-settings-qr">
        <h3 id="genui-settings-qr" className={styles.sectionTitle}>{t('settings.qrTitle')}</h3>
        <p className={styles.hint}>{t('settings.qrHint')}</p>
        <label className={styles.fieldLabel} htmlFor="genui-settings-qr-origin">{t('settings.qrPublicOriginLabel')}</label>
        <input
          id="genui-settings-qr-origin"
          className={`${styles.textInput} ${originValid ? '' : styles.invalid}`}
          type="url"
          value={value.publicOrigin}
          placeholder={t('settings.qrPublicOriginPlaceholder')}
          disabled={disabled}
          aria-invalid={!originValid}
          aria-describedby={originValid ? 'genui-settings-qr-hint' : 'genui-settings-qr-hint genui-settings-qr-origin-error'}
          onChange={(event: ChangeEvent<HTMLInputElement>) => edit('publicOrigin', event.target.value)}
        />
        <p id="genui-settings-qr-hint" className={styles.hint} aria-live="polite">
          {loopback ? t('settings.qrLoopbackHint') : t('settings.qrPublicOriginHint')}
        </p>
        {!originValid ? (
          <p id="genui-settings-qr-origin-error" className={styles.error} role="alert">{t('settings.qrPublicOriginInvalid')}</p>
        ) : null}
        <div className={styles.row}>
          <label className={styles.rowText} htmlFor="genui-settings-qr-ttl">
            <span className={styles.rowLabel}>{t('settings.qrTtlLabel')}</span>
            <span className={styles.hint}>{t('settings.qrTtlHint', { minutes: DEFAULT_QR_SCAN_TTL_MS / 60_000 })}</span>
          </label>
          <input
            id="genui-settings-qr-ttl"
            className={`${styles.number} ${ttlValid ? '' : styles.invalid}`}
            type="number"
            inputMode="numeric"
            min={legacyTtl ? 0 : 1}
            step={legacyTtl ? 'any' : 1}
            value={Number.isFinite(value.qrScanTtlMs) ? value.qrScanTtlMs / 60_000 : ''}
            disabled={disabled}
            aria-invalid={!ttlValid}
            aria-describedby={!ttlValid ? 'genui-settings-qr-ttl-error' : undefined}
            onChange={(event: ChangeEvent<HTMLInputElement>) => edit('qrScanTtlMs', event.target.value === '' ? Number.NaN : Number(event.target.value) * 60_000)}
          />
        </div>
        {!ttlValid ? (
          <p id="genui-settings-qr-ttl-error" className={styles.error} role="alert">{t('settings.qrTtlInvalid')}</p>
        ) : null}
      </section>

      <section className={styles.section} aria-labelledby="genui-settings-visual">
        <h3 id="genui-settings-visual" className={styles.sectionTitle}>{t('settings.visualTitle')}</h3>
        <p className={styles.hint}>{t('settings.visualHint')}</p>
        <div className={styles.modes} role="radiogroup" aria-labelledby="genui-settings-visual">
          {([
            { value: 'file' as const, label: t('settings.visualMode.file'), desc: t('settings.visualMode.fileDesc') },
            { value: 'inline' as const, label: t('settings.visualMode.inline'), desc: t('settings.visualMode.inlineDesc') },
          ]).map(option => (
            <label key={option.value} className={styles.mode}>
              <input
                type="radio"
                name="genui-visual-mode"
                value={option.value}
                checked={value.visualMode === option.value}
                disabled={disabled}
                onChange={() => edit('visualMode', option.value)}
              />
              <span className={styles.tierText}>
                <span className={styles.tierLabel}>{option.label}</span>
                <span className={styles.tierDesc}>{option.desc}</span>
              </span>
            </label>
          ))}
        </div>
        <label className={styles.fieldLabel} htmlFor="genui-settings-visual-dir">{t('settings.visualDirLabel')}</label>
        <input
          id="genui-settings-visual-dir"
          className={`${styles.input} ${dirCheck.ok ? '' : styles.invalid}`}
          type="text"
          value={value.visualDir}
          placeholder={DEFAULT_VISUAL_DIR_LABEL}
          disabled={disabled}
          aria-invalid={!dirCheck.ok}
          aria-describedby={dirCheck.ok ? 'genui-settings-visual-dir-hint' : 'genui-settings-visual-dir-hint genui-settings-visual-dir-error'}
          onChange={(event: ChangeEvent<HTMLInputElement>) => edit('visualDir', event.target.value)}
        />
        <p className={styles.hint} id="genui-settings-visual-dir-hint">{t('settings.visualDirHint')}</p>
        {!dirCheck.ok ? (
          <p className={styles.error} id="genui-settings-visual-dir-error" role="alert">
            {t('settings.visualDirTooLong', { max: MAX_VISUAL_DIR_CHARS, length: dirCheck.length })}
          </p>
        ) : null}
      </section>

      <section className={styles.section} aria-labelledby="genui-usage-title">
        <UsageControl disabled={!ready || !writable} />
        {ready && <UsageSummary writable={writable} />}
      </section>

      <footer className={styles.footer}>
        <button type="button" className={styles.primary} disabled={disabled || !dirty || !check.ok || !sizeValid || !qrValid || !dirCheck.ok} onClick={save}>
          {state.phase === 'saving' ? t('settings.saving') : t('settings.save')}
        </button>
        <button type="button" className={styles.secondary} disabled={disabled || !dirty} onClick={discard}>
          {t('settings.discard')}
        </button>
        {state.phase === 'saved' ? <span className={styles.status} role="status">{t('settings.saved')}</span> : null}
        {state.phase === 'failed' ? <span className={styles.error} role="alert">{state.message ?? t('settings.saveFailed')}</span> : null}
      </footer>
    </div>
  )
}

/** Host entry id / settings namespace that owns the GenUI Loader row. */
export const GENUI_SETTINGS_NAMESPACE = 'genui'
/** Slot id of the GenUI page in the settings navigation. */
export const GENUI_SETTINGS_SECTION_ID = 'genui-settings'

/**
 * Register the GenUI settings page when the host serves both the settings
 * namespace and the `settings.section` slot. Hosts without `configForms` (or
 * without the namespace) never mount the page and keep rendering fences.
 */
export function installGenuiSettings(ctx: Context): void {
  ctx.inject(['configForms'], (scope) => {
    const configForms = scope.get('configForms') as Partial<Pick<ConfigForms, 'get' | 'whileServed'>> | undefined
    if (configForms === undefined || typeof configForms.get !== 'function' || typeof configForms.whileServed !== 'function') return
    const form: ConfigForm<Record<string, unknown>> = configForms.get<Record<string, unknown>>(GENUI_SETTINGS_NAMESPACE)
    // Live sizing: cards already on screen follow every committed settings change.
    scope.effect(() => bindMermaidSizeConfig(form), 'genui: mermaid sizing')
    // Root-relative plugin URLs follow every committed `baseUrl` change.
    scope.effect(() => bindGenuiBaseUrl(form), 'genui: base url')
    const slots = scope.slots ?? ctx.slots
    scope.effect(() => configForms.whileServed!([GENUI_SETTINGS_NAMESPACE], () => slots.inject(
      'settings.section',
      () => slots.register({
        name: 'settings.section',
        id: GENUI_SETTINGS_SECTION_ID,
        order: 60,
        label: () => translate('settings.nav'),
      }, function GenuiSettingsSection(_props: SettingsSectionOwnerProps) {
        return <GenuiSettingsPanel form={form} />
      }),
    )), 'genui: settings section')
  })
}
