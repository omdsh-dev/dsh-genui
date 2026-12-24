/**
 * achievement-toast.tsx — the unlock toast stack (bottom right, 3.6s auto-fade).
 *
 * Its own React root at document.body level: an unlock from the panel OR an
 * inline fence pops a toast, so it does not depend on the panel existing.
 * Consumes achievement-store's new-unlock queue.
 */
import { createElement, useCallback, useEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent } from 'react'
import { createRoot } from 'react-dom/client'
import { consumeUnlocks, subscribeAchievements } from './achievement-store.ts'
import { useT } from './i18n/index.ts'
import type { AchievementDef } from './achievements.ts'
import css from './GenuiBlock.module.css'

const TOAST_AUTO_DISMISS_MS = 3600
const MAX_VISIBLE_TOASTS = 4

interface ToastItem {
  key: number
  ach: AchievementDef
}

interface ToastTimerState {
  timerId: number | null
  remainingMs: number
  startedAt: number
}

let toastKey = 0

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

/** Fixed bottom stack: the queue rendered FIFO as a vertical stack. */
export function AchievementToasts() {
  const t = useT()
  const [, force] = useSyncExternalStore(subscribeAchievements, () => '')
  const [items, setItems] = useState<ToastItem[]>([])
  const timers = useRef<Map<number, ToastTimerState>>(new Map())
  const paused = useRef(false)

  const dismiss = useCallback((key: number) => {
    const entry = timers.current.get(key)
    if (entry?.timerId !== null && entry?.timerId !== undefined) {
      window.clearTimeout(entry.timerId)
    }
    timers.current.delete(key)
    setItems(prev => prev.filter(i => i.key !== key))
  }, [])

  const scheduleTimer = useCallback((key: number, delayMs: number) => {
    if (prefersReducedMotion()) {
      timers.current.set(key, { timerId: null, remainingMs: delayMs, startedAt: Date.now() })
      return
    }
    if (paused.current) {
      timers.current.set(key, { timerId: null, remainingMs: delayMs, startedAt: Date.now() })
      return
    }
    const timerId = window.setTimeout(() => {
      dismiss(key)
    }, delayMs)
    timers.current.set(key, { timerId, remainingMs: delayMs, startedAt: Date.now() })
  }, [dismiss])

  const pauseAll = useCallback(() => {
    if (paused.current) return
    paused.current = true
    const now = Date.now()
    for (const [key, entry] of timers.current.entries()) {
      if (entry.timerId !== null) {
        window.clearTimeout(entry.timerId)
        const elapsed = now - entry.startedAt
        timers.current.set(key, {
          timerId: null,
          remainingMs: Math.max(400, entry.remainingMs - elapsed),
          startedAt: now,
        })
      }
    }
  }, [])

  const resumeAll = useCallback(() => {
    if (!paused.current) return
    paused.current = false
    if (prefersReducedMotion()) return
    const now = Date.now()
    for (const [key, entry] of timers.current.entries()) {
      if (entry.timerId === null) {
        const timerId = window.setTimeout(() => dismiss(key), entry.remainingMs)
        timers.current.set(key, { timerId, remainingMs: entry.remainingMs, startedAt: now })
      }
    }
  }, [dismiss])

  useEffect(() => {
    const queue = consumeUnlocks()
    if (queue.length === 0) return
    const next: ToastItem[] = queue.map(ach => ({ key: ++toastKey, ach }))
    setItems(prev => {
      const merged = [...prev, ...next]
      if (merged.length <= MAX_VISIBLE_TOASTS) return merged
      const dropped = merged.slice(0, merged.length - MAX_VISIBLE_TOASTS)
      for (const item of dropped) {
        const entry = timers.current.get(item.key)
        if (entry?.timerId !== null && entry?.timerId !== undefined) window.clearTimeout(entry.timerId)
        timers.current.delete(item.key)
      }
      return merged.slice(-MAX_VISIBLE_TOASTS)
    })
    for (const item of next) {
      scheduleTimer(item.key, TOAST_AUTO_DISMISS_MS)
    }
  }, [force, scheduleTimer])

  useEffect(() => () => {
    for (const entry of timers.current.values()) {
      if (entry.timerId !== null) window.clearTimeout(entry.timerId)
    }
    timers.current.clear()
  }, [])

  const onToastKeyDown = (event: KeyboardEvent<HTMLDivElement>, key: number): void => {
    if (event.key === 'Escape') {
      event.preventDefault()
      dismiss(key)
    }
  }

  return createElement(
    'div',
    {
      className: css.achToasts,
      role: 'status',
      'aria-live': 'polite',
      'aria-atomic': 'false',
      'data-genui-achievement-toasts': true,
      onMouseEnter: pauseAll,
      onMouseLeave: resumeAll,
      onFocus: pauseAll,
      onBlur: (event: React.FocusEvent<HTMLDivElement>) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) resumeAll()
      },
    },
    items.map(item => createElement(
      'div',
      {
        key: item.key,
        className: css.achToast,
        tabIndex: -1,
        onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => onToastKeyDown(event, item.key),
      },
      createElement('span', { className: css.achToastBadge, 'aria-hidden': true }, '🏆'),
      createElement('div', { className: css.achToastBody },
        createElement('div', { className: css.achToastName }, t('ach.toast.unlocked', { name: item.ach.name })),
        createElement('div', { className: css.achToastDesc }, item.ach.description),
      ),
      createElement('button', {
        type: 'button',
        className: css.achToastClose,
        'aria-label': t('ach.toast.close'),
        title: t('ach.toast.close'),
        onClick: () => dismiss(item.key),
      }, createElement('span', { 'aria-hidden': true }, '×')),
    )),
  )
}

/** Mount the toast stack (called from apply; returns the unmount disposer). */
export function mountAchievementToasts(): () => void {
  if (typeof document === 'undefined') return () => {}
  const host = document.createElement('div')
  host.dataset.dshGenuiAchievements = '1'
  document.body.appendChild(host)
  const root = createRoot(host)
  root.render(createElement(AchievementToasts))
  return () => {
    root.unmount()
    host.remove()
  }
}
