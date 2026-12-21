/** Active only in the DSH browser entry. Only owner sessions can submit counts. */
import { CLIENT_METRICS, USAGE_PATH, type UsageStatus } from '../shared/usage.ts'
import { fingerprint } from './interaction-store.ts'
import type { GenuiSpec } from './spec.ts'
import { walkGenuiNodes } from './walk-spec.ts'

type Counts = Record<string, number>
type Batch = { id: string; counts: Counts }
const seen = new Set<string>()
let record: ((metric: string) => void) | undefined
let flush: (() => Promise<void>) | undefined

export function track(metric: string): void {
  if (record && CLIENT_METRICS.has(metric)) record(metric)
}

/** Bounded per-page replay protection. Raw keys and their hashes never leave the page. */
export function firstObservation(kind: string, key: string | (() => string)): boolean {
  if (!record) return false
  const token = kind + ':' + fingerprint(typeof key === 'function' ? key() : key)
  if (seen.has(token)) return false
  if (seen.size >= 4096) seen.delete(seen.values().next().value!)
  seen.add(token)
  return true
}

export function trackCard(surface: 'inline' | 'tool' | 'sidechat', key: string, spec: GenuiSpec): void {
  if (!firstObservation('card', key)) return
  track('card.' + surface)
  // Count cards containing the type, not node occurrences or UI visibility.
  const kinds = new Set<string>()
  walkGenuiNodes(spec, node => kinds.add(node.type))
  for (const type of kinds) track('component.' + type)
}

export function viewed(key: string) {
  if (!document.hidden && firstObservation('viewed', key)) track('card.viewed')
}

export function observeCard(node: Element, key: string) {
  if (typeof IntersectionObserver === 'undefined') return
  let visible = false
  const check = () => { if (visible) viewed(key) }
  const observer = new IntersectionObserver(entries => {
    visible = entries.some(entry => entry.isIntersecting && entry.intersectionRatio > 0)
    check()
  })
  observer.observe(node)
  document.addEventListener('visibilitychange', check)
  return () => {
    observer.disconnect()
    document.removeEventListener('visibilitychange', check)
  }
}

export function trackSend(surface: 'inline' | 'sidechat' | 'panel', send?: () => Promise<void>): void {
  track('action.' + surface)
  if (!send) return track('action.unavailable')
  const start = Date.now()
  const failed = () => track('action.failed')
  try {
    void send().then(() => {
      track('action.sent')
      const ms = Date.now() - start
      track(ms < 250 ? 'action.lt250ms' : ms < 1000 ? 'action.lt1s' : ms < 5000 ? 'action.lt5s' : 'action.gte5s')
    }, failed)
  } catch { failed() }
}

function makeId(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('')
}

export async function flushUsage(): Promise<void> {
  await flush?.()
}

export async function usageStatus(action?: 'seen' | 'upgrade' | 'off' | 'on'): Promise<UsageStatus> {
  const response = await fetch(USAGE_PATH + (action ? '?preference' : '?status'), {
    credentials: 'same-origin', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(5000),
    ...(action ? { method: 'POST', headers: { 'x-genui-usage': action } } : {}),
  })
  if (!response.ok) throw new Error('Usage unavailable')
  const state = await response.json()
  if (typeof state?.enabled !== 'boolean') throw new Error('Invalid usage response')
  if (action === 'off' || action === 'on') window.dispatchEvent(new Event('genui:usage-changed'))
  return state
}

/** A single in-flight request and bounded pending counters. Retry the exact same batch. */
export function installUsage(showNotice?: (status: UsageStatus) => () => void) {
  let dismiss: (() => void) | undefined
  let ready = false
  let prior = false
  // Check key presence only, before this page can create either store.
  try { prior = 'dsh.genui.interaction' in localStorage || 'dsh.genui.achievements' in localStorage } catch { /* storage disabled */ }
  let pending: Counts = {}
  let batch: Batch | undefined
  let sending: Promise<void> | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let lost = false
  let attempts = 0
  let generation = 0
  let stopped = false

  function schedule(delay: number) {
    if (timer || sending || stopped) return
    timer = setTimeout(() => { void drain() }, delay)
  }
  function add(metric: string) {
    if (lost) { pending['client.dropped'] = 1; lost = false }
    pending[metric] = Math.min(10000, (pending[metric] ?? 0) + 1)
    if (ready) schedule(1500)
  }
  function disable() {
    clearTimeout(timer)
    timer = undefined
    if (record === add) record = undefined
    ready = false
    seen.clear()
    lost = false
    pending = {}
    batch = undefined
    attempts = 0
  }
  function drain(): Promise<void> {
    if (sending) return sending.then(() => batch ? undefined : drain())
    clearTimeout(timer)
    timer = undefined
    if (!ready || stopped || (!batch && !Object.keys(pending).length)) return Promise.resolve()
    const send = async () => {
      let current: Batch | undefined
      try {
        if (!batch) {
          batch = { id: makeId(), counts: pending }
          pending = {}
        }
        current = batch
        const response = await fetch(USAGE_PATH, {
          method: 'POST', credentials: 'same-origin', redirect: 'error', keepalive: true,
          headers: { 'content-type': 'application/json' }, body: JSON.stringify(current),
          signal: AbortSignal.timeout(5000),
        })
        if (current !== batch) return
        if (response.status === 403 || response.status === 401) return disable()
        if (!response.ok || (await response.json()).accepted !== true) throw new Error()
        batch = undefined
        attempts = 0
      } catch {
        if (current !== batch || record !== add) return
        if (!batch) {
          // A missing randomness provider should never cause an endless timer.
          pending = {}
          lost = true
        } else if (++attempts >= 3) {
          batch = undefined
          attempts = 0
          // Do not create an endless retry loop while offline. Report loss with the next event.
          lost = true
        }
      }
    }
    sending = send().finally(() => {
      sending = undefined
      if (batch || Object.keys(pending).length) schedule(attempts ? 3000 * attempts : 1500)
    })
    return sending
  }
  async function refresh() {
    const current = ++generation
    try {
      let state = await usageStatus()
      if (stopped || current !== generation) return
      if (state.notice) {
        if (document.hidden || !showNotice) return
        state.upgrade ||= prior
        dismiss ??= showNotice(state)
        state = await usageStatus(state.upgrade ? 'upgrade' : 'seen')
        if (stopped || current !== generation) return
      }
      if (!state.enabled) return disable()
      if (!ready) {
        ready = true
        record = add
        track('client.start')
      }
    } catch {
      if (!stopped && current === generation) disable()
    }
  }
  const hide = () => { void drain() }
  const visibility = () => { if (document.hidden) hide(); else void refresh() }
  const changed = () => { dismiss?.(); dismiss = undefined; disable(); void refresh() }
  // Hold early mounts in memory until the owner status has been verified.
  record = add
  flush = drain
  window.addEventListener('pagehide', hide)
  window.addEventListener('genui:usage-changed', changed)
  document.addEventListener('visibilitychange', visibility)
  void refresh()
  return () => {
    hide()
    stopped = true
    dismiss?.()
    disable()
    if (flush === drain) flush = undefined
    window.removeEventListener('pagehide', hide)
    window.removeEventListener('genui:usage-changed', changed)
    document.removeEventListener('visibilitychange', visibility)
  }
}
