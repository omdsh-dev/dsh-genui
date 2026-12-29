import { useState, useSyncExternalStore } from 'react'
import { useT } from './i18n/index.ts'
import { genuiUrl, subscribeGenuiBaseUrl } from './base-url.ts'
import { flushUsage } from './usage.ts'
import { RETENTION_DAYS, USAGE_PATH, type UsageRow } from '../shared/usage.ts'
import styles from './settings.module.css'

/** Read from the owner endpoint so the preview reflects durable counts. */
export function UsageSummary({ writable }: { writable: boolean }) {
  const path = useSyncExternalStore(subscribeGenuiBaseUrl, () => genuiUrl(USAGE_PATH))
  // Switching hosts invalidates both the downloaded data and any pending clear.
  return <UsageSummaryForHost key={path} path={path} writable={writable} />
}

function UsageSummaryForHost({ path, writable }: { path: string; writable: boolean }) {
  const t = useT()
  const [data, setData] = useState<{ rows: UsageRow[]; dropped: number }>()
  const [state, setState] = useState<'idle' | 'busy' | 'error' | 'confirm'>('idle')
  const busy = state === 'busy'

  async function load(clear = false) {
    if (path !== genuiUrl(USAGE_PATH)) return
    setState('busy')
    try {
      await flushUsage()
      if (path !== genuiUrl(USAGE_PATH)) return
      const response = await fetch(path, {
        method: clear ? 'DELETE' : 'GET', credentials: 'same-origin', cache: 'no-store', redirect: 'error',
        headers: clear ? { 'x-genui-confirm': 'clear' } : {}, signal: AbortSignal.timeout(5000),
      })
      if (!response.ok) throw new Error()
      const body = await response.json()
      if (clear ? !body.cleared : body.version !== 1 || !Array.isArray(body.rows)) throw new Error()
      setData(clear ? { rows: [], dropped: 0 } : body)
      setState('idle')
    } catch {
      setState('error')
    }
  }

  const totals = new Map<string, number>()
  for (const row of data?.rows ?? []) totals.set(row.metric, (totals.get(row.metric) ?? 0) + row.count)
  const count = (...keys: string[]) => keys.reduce((n, k) => n + (totals.get(k) ?? 0), 0)
  const ratio = (numerator: number, denominator: number): string => (
    denominator > 0 ? `${Math.round((numerator / denominator) * 100)}%` : t('usage.noData')
  )
  const top = [...totals].filter(([k]) => k.startsWith('component.')).sort((a, b) => b[1] - a[1]).slice(0, 5)
  const fallbackCount = count('fence.invalid_json', 'fence.invalid_spec', 'fence.trailing')
  const totalFences = count('fence.inline', 'fence.panel') + fallbackCount
  const sentCount = count('action.sent')
  const failureCount = count('action.failed', 'action.unavailable')
  const actionableCount = count('effect.actionable')
  const usedCount = count('effect.used')
  const localInteractions = count(
    'panel.tools_open', 'panel.continue_with_state', 'card.refine',
    'tool.save', 'tool.update', 'tool.open', 'tool.delete', 'tool.undo', 'tool.reset', 'tool.import',
    'visual.state_save', 'export.svg', 'export.png',
  )
  const nativeFallbacks = count(
    'native.degrade_unmapped', 'native.degrade_unsupported', 'native.degrade_panel_only',
  )
  const values: ReadonlyArray<readonly [string, string]> = [
    [t('usage.cards'), count('card.inline', 'card.tool', 'card.sidechat').toLocaleString()],
    [t('usage.viewed'), count('card.viewed').toLocaleString()],
    [t('usage.actionable'), actionableCount.toLocaleString()],
    [t('usage.used'), usedCount.toLocaleString()],
    [t('usage.actionableRate'), ratio(usedCount, actionableCount)],
    [t('usage.resultCount'), count('effect.result').toLocaleString()],
    [t('usage.copySuccess'), count('outcome.copy', 'outcome.table_copy').toLocaleString()],
    [t('usage.finished'), count('outcome.quiz', 'outcome.graded').toLocaleString()],
    [t('usage.formSent'), count('outcome.form_sent').toLocaleString()],
    [t('usage.fallback'), fallbackCount.toLocaleString()],
    [t('usage.fallbackRate'), ratio(fallbackCount, totalFences)],
    [t('usage.sent'), sentCount.toLocaleString()],
    [t('usage.deliveryRate'), ratio(sentCount, sentCount + failureCount)],
    [t('usage.failures'), failureCount.toLocaleString()],
    [t('usage.localInteractions'), localInteractions.toLocaleString()],
    [t('usage.nativeFallbacks'), nativeFallbacks.toLocaleString()],
  ]
  return (
    <>
      <div className={styles.footer}>
        <button className={styles.secondary} type="button" disabled={busy} onClick={() => void load()}>
          {t(data ? 'usage.refresh' : 'usage.view')}
        </button>
        {data && <>
          <a href={path + '?format=csv'} download="genui-usage.csv">{t('usage.csv')}</a>
          <a href={path} download="genui-usage.json">{t('usage.json')}</a>
        </>}
        {writable && data?.rows.length ? (
          <button className={styles.secondary} type="button" disabled={busy}
            onClick={() => state === 'confirm' ? void load(true) : setState('confirm')}>
            {t(state === 'confirm' ? 'usage.confirm' : 'usage.clear')}
          </button>
        ) : null}
        {state === 'confirm' && <button type="button" className={styles.secondary} onClick={() => setState('idle')}>{t('usage.cancel')}</button>}
      </div>
      {state === 'error' && <p className={styles.error} role="alert">{t('usage.error')}</p>}
      {data && state !== 'error' && <>
        <p className={styles.hint}>{t('usage.period', { days: RETENTION_DAYS })}</p>
        <dl className={styles.counts}>
          {values.map(([title, value]) => <div key={title}><dt>{title}</dt><dd>{value}</dd></div>)}
        </dl>
        {top.length > 0 && <p className={styles.hint}>{t('usage.top')} · {top.map(([k, n]) => k.slice(10) + ' ' + n).join(' · ')}</p>}
        <p className={styles.hint}>{t('usage.methodology')}</p>
        {(data.dropped > 0 || count('client.dropped') > 0) && <p className={styles.error}>{t('usage.dropped')}</p>}
      </>}
    </>
  )
}
