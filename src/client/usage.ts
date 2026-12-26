/** Active only in the DSH browser entry. Only owner sessions can submit counts. */
import { extractActionError, type GenuiActionResult } from './action-context.ts'
import { genuiUrl, subscribeGenuiBaseUrl } from './base-url.ts'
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

const controls = 'button,a[href],input:not([type=hidden]),select,textarea,summary,[contenteditable=true],[role=button],[role=checkbox],[role=slider],[role=tab],[role=switch],[role=radio],[role=option]'
const usable = (el: Element) => {
  if (el.closest('[data-genui-export],[hidden],[inert],[aria-hidden=true],[aria-disabled=true],:disabled')) return false
  const style = getComputedStyle(el)
  return !['hidden', 'collapse'].includes(style.visibility) && style.pointerEvents !== 'none'
}

// Only a hashed card key is retained in page memory. Each observation is
// matched on the same card and UTC day, not by joining unrelated daily totals.
function effect(key: string, streamed: boolean, kind: 'visible' | 'actionable' | 'used' | 'result') {
  if (!record || document.hidden) return
  const scope = Math.floor(Date.now() / 86_400_000) + ':' + key
  if (firstObservation('viewed', key)) track('card.viewed')
  if (firstObservation('visible', scope)) {
    track('effect.visible')
    if (streamed) track('effect.streamed')
  }
  if ((kind === 'actionable' || kind === 'used') && firstObservation('actionable', scope)) track('effect.actionable')
  if (kind === 'used') {
    if (firstObservation('used', scope)) track('effect.used')
    if (firstObservation('interacted', key)) track('card.interacted')
  }
  if (kind === 'result' && firstObservation('result', scope)) track('effect.result')
}

export function interactCard(node: Element, target: Element, key: string, streamed: boolean) {
  if (!record) return
  const control = target.closest(controls)
  if (control && node.contains(control) && usable(control)) effect(key, streamed, 'used')
}

export function cardResult(key: string, streamed: boolean) {
  effect(key, streamed, 'result')
}

export function observeCard(node: Element, key: string, streamed = false) {
  if (typeof IntersectionObserver === 'undefined') return
  const visible = new Set<Element>()
  const watched = new Set<Element>()
  let done = false
  let recordedVisible = false
  const stop = () => {
    if (done) return
    done = true
    observer.disconnect()
    changes.disconnect()
    document.removeEventListener('visibilitychange', check)
    visible.clear()
    watched.clear()
  }
  const check = () => {
    if (done || !record || document.hidden) return
    if (!recordedVisible && visible.has(node) && getComputedStyle(node).visibility === 'visible') {
      effect(key, streamed, 'visible')
      recordedVisible = true
      observer.unobserve(node)
      visible.delete(node)
    }
    for (const el of visible) {
      if (el !== node && node.contains(el) && usable(el)) {
        effect(key, streamed, 'actionable')
        stop()
        break
      }
    }
  }
  const observer = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (entry.isIntersecting && entry.intersectionRatio > 0) visible.add(entry.target)
      else visible.delete(entry.target)
    }
    check()
  })
  const refresh = () => {
    if (done) return
    for (const el of watched) {
      if (node.contains(el) && el.matches(controls)) continue
      observer.unobserve(el)
      watched.delete(el)
      visible.delete(el)
    }
    for (const el of node.querySelectorAll(controls)) {
      if (watched.has(el) || el.closest('[data-genui-export]')) continue
      watched.add(el)
      observer.observe(el)
    }
    check()
  }
  const changes = new MutationObserver(refresh)
  observer.observe(node)
  refresh()
  if (!done) {
    changes.observe(node, { childList: true, subtree: true, attributes: true,
      attributeFilter: ['disabled', 'hidden', 'aria-disabled', 'aria-hidden', 'inert', 'role', 'href', 'type'] })
    document.addEventListener('visibilitychange', check)
  }
  return stop
}

export function trackSend(surface: 'inline' | 'sidechat' | 'panel', send?: () => Promise<void>, form = false): Promise<GenuiActionResult> {
  track('action.' + surface)
  const recordOutcome = (kind: 'sent' | 'failed' | 'unavailable') => {
    track('action.' + kind)
    if (form) track('outcome.form_' + kind)
  }
  if (!send) {
    recordOutcome('unavailable')
    return Promise.resolve({ status: 'unavailable' })
  }
  const start = Date.now()
  const onFailed = (err: unknown): GenuiActionResult => {
    recordOutcome('failed')
    const error = extractActionError(err)
    return error === undefined ? { status: 'failed' } : { status: 'failed', error }
  }
  try {
    return Promise.resolve(send()).then((): GenuiActionResult => {
      recordOutcome('sent')
      const ms = Date.now() - start
      track(ms < 250 ? 'action.lt250ms' : ms < 1000 ? 'action.lt1s' : ms < 5000 ? 'action.lt5s' : 'action.gte5s')
      return { status: 'sent' }
    }, onFailed)
  } catch (err) {
    return Promise.resolve(onFailed(err))
  }
}

function makeId(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('')
}

export async function flushUsage(): Promise<void> {
  await flush?.()
}

export async function usageStatus(action?: 'seen' | 'upgrade' | 'off' | 'on'): Promise<UsageStatus> {
  const path = genuiUrl(USAGE_PATH)
  const response = await fetch(path + (action ? '?preference' : '?status'), {
    credentials: 'same-origin', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(5000),
    ...(action ? { method: 'POST', headers: { 'x-genui-usage': action } } : {}),
  })
  if (!response.ok) throw new Error('Usage unavailable')
  const state = await response.json()
  if (typeof state?.enabled !== 'boolean') throw new Error('Invalid usage response')
  if (path === genuiUrl(USAGE_PATH) && (action === 'off' || action === 'on')) {
    window.dispatchEvent(new Event('genui:usage-changed'))
  }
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
        const response = await fetch(genuiUrl(USAGE_PATH), {
          method: 'POST', credentials: 'same-origin', redirect: 'error', keepalive: true,
          headers: { 'content-type': 'application/json' }, body: JSON.stringify(current),
          signal: AbortSignal.timeout(5000),
        })
        if (current !== batch) return
        if (response.status === 403 || response.status === 401) return disable()
        if (!response.ok || (await response.json()).accepted !== true) throw new Error()
        if (current !== batch) return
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
  const unbind = subscribeGenuiBaseUrl(changed)
  document.addEventListener('visibilitychange', visibility)
  void refresh()
  return () => {
    hide()
    stopped = true
    unbind()
    dismiss?.()
    disable()
    if (flush === drain) flush = undefined
    window.removeEventListener('pagehide', hide)
    window.removeEventListener('genui:usage-changed', changed)
    document.removeEventListener('visibilitychange', visibility)
  }
}
