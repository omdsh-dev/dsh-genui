import { useEffect, useState, useSyncExternalStore } from 'react'
import { USAGE_PATH, type UsageStatus } from '../shared/usage.ts'
import { genuiUrl, subscribeGenuiBaseUrl } from './base-url.ts'
import { t, useT } from './i18n/index.ts'
import { usageStatus } from './usage.ts'
import styles from './settings.module.css'

// Mounted synchronously on the visible owner page, before acknowledging the notice.
export function showUsageNotice(state: UsageStatus) {
  const box = document.createElement('aside')
  box.className = styles.usageNotice!
  box.setAttribute('aria-label', t('usage.share'))
  box.setAttribute('aria-live', 'polite')
  const title = document.createElement('strong')
  title.textContent = t(state.upgrade ? 'usage.upgrade' : 'usage.new')
  const body = document.createElement('p')
  body.textContent = t(state.sharing ? 'usage.notice' : state.enabled ? 'usage.local' : 'usage.off')
  const actions = document.createElement('div')
  actions.className = styles.footer!
  const close = document.createElement('button')
  close.type = 'button'
  close.className = styles.secondary!
  close.textContent = t('usage.dismiss')
  close.onclick = () => box.remove()
  if (state.sharing) {
    const off = document.createElement('button')
    off.type = 'button'
    off.className = styles.secondary!
    off.textContent = t('usage.disable')
    off.onclick = async () => {
      off.disabled = true
      try {
        await usageStatus('off')
        box.remove()
      } catch {
        off.disabled = false
        body.textContent = t('usage.error')
      }
    }
    actions.append(off)
  }
  actions.append(close)
  box.append(title, body, actions)
  document.body.append(box)
  return () => box.remove()
}

export function UsageControl({ disabled, drawer = false }: { disabled: boolean; drawer?: boolean }) {
  const path = useSyncExternalStore(subscribeGenuiBaseUrl, () => genuiUrl(USAGE_PATH))
  return <UsageControlForHost key={path} path={path} disabled={disabled} drawer={drawer} />
}

function UsageControlForHost({ path, disabled, drawer }: { path: string; disabled: boolean; drawer: boolean }) {
  const id = drawer ? 'genui-panel-reporting' : 'genui-reporting'
  const t = useT()
  const [state, setState] = useState<UsageStatus>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  useEffect(() => {
    let revision = 0
    const read = async () => {
      const current = ++revision
      try {
        const result = await usageStatus()
        if (current === revision) { setState(result); setError(false) }
      } catch { if (current === revision) setError(true) }
    }
    void read()
    window.addEventListener('genui:usage-changed', read)
    window.addEventListener('focus', read)
    return () => {
      revision++
      window.removeEventListener('genui:usage-changed', read)
      window.removeEventListener('focus', read)
    }
  }, [])
  const change = async (on: boolean) => {
    if (path !== genuiUrl(USAGE_PATH)) return
    setBusy(true)
    try {
      setState(await usageStatus(on ? 'on' : 'off'))
      setError(false)
    } catch { setError(true) }
    finally { setBusy(false) }
  }
  // Older hosts have no plugin settings page. Only show this secondary entry to owners.
  if (drawer && !state) return null
  return <div className={styles.row}>
    <label className={styles.rowText} htmlFor={id}>
      <span id={drawer ? undefined : 'genui-usage-title'} className={styles.sectionTitle}>{t('usage.share')}</span>
      <span className={styles.hint}>{t(state?.locked ? 'usage.locked' : state?.enabled && !state.sharing ? 'usage.local' : 'usage.shareHint')}</span>
      {error && <span role="status" className={styles.error}>{t('usage.error')}</span>}
    </label>
    <input type="checkbox" role="switch" className={styles.switch} id={id}
      checked={!!state?.sharing} aria-checked={!!state?.sharing} disabled={disabled || busy || !state || state.locked}
      onChange={event => void change(event.target.checked)} />
  </div>
}
