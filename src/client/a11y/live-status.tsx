import { useCallback, useEffect, useRef, useState } from 'react'
import css from '../GenuiBlock.module.css'

export interface UseLiveStatusOptions {
  /** 防抖毫秒数（如视口平移/缩放播报设为 300ms），默认立即播报。 */
  debounceMs?: number
}

/**
 * 共享常驻实时状态播报 Hook。
 * 支持防抖以及连续触发相同文案时的清空再写入重置，确保主流屏幕阅读器稳定播报。
 */
export function useLiveStatus(options?: UseLiveStatusOptions): {
  message: string
  announce: (text: string) => void
  clear: () => void
} {
  const debounceMs = options?.debounceMs ?? 0
  const [message, setMessage] = useState('')
  const lastRef = useRef('')
  const debounceTimer = useRef<number | null>(null)
  const resetTimer = useRef<number | null>(null)

  const clearTimers = useCallback(() => {
    if (debounceTimer.current !== null) {
      window.clearTimeout(debounceTimer.current)
      debounceTimer.current = null
    }
    if (resetTimer.current !== null) {
      window.clearTimeout(resetTimer.current)
      resetTimer.current = null
    }
  }, [])

  useEffect(() => clearTimers, [clearTimers])

  const commit = useCallback((text: string) => {
    if (text === '') {
      lastRef.current = ''
      setMessage('')
      return
    }
    if (lastRef.current === text) {
      // 重复播报相同文案时先清空再写入，确保 NVDA/JAWS/VoiceOver 重新朗读。
      setMessage('')
      resetTimer.current = window.setTimeout(() => {
        resetTimer.current = null
        lastRef.current = text
        setMessage(text)
      }, 0)
      return
    }
    lastRef.current = text
    setMessage(text)
  }, [])

  const announce = useCallback((text: string) => {
    clearTimers()
    if (debounceMs > 0) {
      debounceTimer.current = window.setTimeout(() => {
        debounceTimer.current = null
        commit(text)
      }, debounceMs)
      return
    }
    commit(text)
  }, [clearTimers, commit, debounceMs])

  const clear = useCallback(() => {
    clearTimers()
    lastRef.current = ''
    setMessage('')
  }, [clearTimers])

  return { message, announce, clear }
}

export interface StatusAnnouncerProps {
  message: string
  politeness?: 'polite' | 'assertive'
  visuallyHidden?: boolean
  className?: string | undefined
  id?: string | undefined
}

/**
 * 共享常驻实时状态播报容器。
 * 始终挂载在 DOM 中（即使 message 为空），避免条件挂载导致屏幕阅读器漏播。
 */
export function StatusAnnouncer({
  message,
  politeness = 'polite',
  visuallyHidden = true,
  className,
  id,
}: StatusAnnouncerProps) {
  const role = politeness === 'assertive' ? 'alert' : 'status'
  const cls = visuallyHidden
    ? (className ? `${css.visuallyHidden} ${className}` : css.visuallyHidden)
    : className
  return (
    <span
      id={id}
      role={role}
      aria-live={politeness}
      aria-atomic="true"
      className={cls}
    >
      {message}
    </span>
  )
}
