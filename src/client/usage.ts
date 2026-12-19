/** Enabled only by the DSH browser entry after the owner opts in. */
import { CLIENT_METRICS, USAGE_PATH } from '../shared/usage.ts'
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

/** A single in-flight request and bounded pending counters. Retry the exact same batch. */
export function installUsage() {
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
    schedule(1500)
  }
  function disable() {
    clearTimeout(timer)
    timer = undefined
    if (record === add) record = undefined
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
    if (stopped || (!batch && !Object.keys(pending).length)) return Promise.resolve()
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
      const response = await fetch(USAGE_PATH + '?status', {
        credentials: 'same-origin', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(5000),
      })
      const enabled = response.ok && (await response.json()).enabled === true
      if (stopped || current !== generation) return
      if (!enabled) return disable()
      if (record !== add) {
        record = add
        track('client.start')
      }
    } catch {
      if (!stopped && current === generation) disable()
    }
  }
  const hide = () => { void drain() }
  const visibility = () => { if (document.hidden) hide(); else void refresh() }
  const changed = () => { disable(); void refresh() }
  flush = drain
  window.addEventListener('pagehide', hide)
  window.addEventListener('genui:usage-changed', changed)
  document.addEventListener('visibilitychange', visibility)
  void refresh()
  return () => {
    hide()
    stopped = true
    disable()
    if (flush === drain) flush = undefined
    window.removeEventListener('pagehide', hide)
    window.removeEventListener('genui:usage-changed', changed)
    document.removeEventListener('visibilitychange', visibility)
  }
}
