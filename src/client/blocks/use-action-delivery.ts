/**
 * Shared delivery state machine for interactive GenUI action controls
 * (`ClickFeedbackButton`, `ChoicesNode`, `SubmitNode`):
 * - In-flight lock (synchronous ref + state) prevents duplicate clicks while
 *   `conversation.send()` is pending.
 * - Distinct queued confirmation (`sent`) vs host failure (`failed`) vs
 *   missing session (`unavailable`), without claiming business execution completed.
 * - One-click retry replays the exact last attempt without losing local input.
 * - Legacy synchronous `void` handlers remain backwards-compatible (`source: 'legacy'`).
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { extractActionError, isPromiseLike, normalizeActionResult, type GenuiActionResult } from '../action-context.ts'

export type ActionDeliveryPhase = 'idle' | 'sending' | 'sent' | 'failed' | 'unavailable'

export interface ActionDeliveryState {
  phase: ActionDeliveryPhase
  /** True when `sent` came from a legacy synchronous `void` handler rather than a host receipt. */
  legacy: boolean
  error: string | undefined
  sending: boolean
  canRetry: boolean
  dispatch: (run: () => void | GenuiActionResult | Promise<GenuiActionResult>) => void
  retry: () => void
  reset: () => void
}

export function useActionDelivery(options: { clearSentAfterMs?: number } = {}): ActionDeliveryState {
  const clearSentAfterMs = options.clearSentAfterMs
  const [state, setState] = useState<{ phase: ActionDeliveryPhase; legacy: boolean; error: string | undefined }>({
    phase: 'idle',
    legacy: false,
    error: undefined,
  })
  const inFlightRef = useRef(false)
  const mountedRef = useRef(true)
  const seqRef = useRef(0)
  const lastRunRef = useRef<(() => void | GenuiActionResult | Promise<GenuiActionResult>) | null>(null)
  const clearTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const clearTimer = useCallback(() => {
    if (clearTimerRef.current !== null) {
      clearTimeout(clearTimerRef.current)
      clearTimerRef.current = null
    }
  }, [])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      clearTimer()
    }
  }, [clearTimer])

  const scheduleClearSent = useCallback((seq: number) => {
    if (clearSentAfterMs === undefined) return
    clearTimer()
    clearTimerRef.current = setTimeout(() => {
      if (!mountedRef.current || seqRef.current !== seq) return
      setState(prev => (prev.phase === 'sent' ? { phase: 'idle', legacy: false, error: undefined } : prev))
    }, clearSentAfterMs)
  }, [clearSentAfterMs, clearTimer])

  const applyResult = useCallback((seq: number, result: GenuiActionResult, legacy: boolean) => {
    if (!mountedRef.current || seqRef.current !== seq) return
    inFlightRef.current = false
    // An edit invalidates the snapshot immediately. Keep the lock until the
    // outstanding call settles, then discard both its receipt and retry.
    if (lastRunRef.current === null) {
      setState({ phase: 'idle', legacy: false, error: undefined })
      return
    }
    setState({ phase: result.status, legacy, error: result.error })
    if (result.status === 'sent') {
      lastRunRef.current = null
      scheduleClearSent(seq)
    }
  }, [scheduleClearSent])

  const dispatch = useCallback((run: () => void | GenuiActionResult | Promise<GenuiActionResult>) => {
    if (inFlightRef.current) return
    clearTimer()
    lastRunRef.current = run
    const seq = ++seqRef.current
    try {
      const raw = run()
      if (isPromiseLike<GenuiActionResult>(raw)) {
        inFlightRef.current = true
        setState({ phase: 'sending', legacy: false, error: undefined })
        Promise.resolve(raw).then(
          res => applyResult(seq, normalizeActionResult(res), false),
          err => applyResult(seq, {
            status: 'failed',
            ...(extractActionError(err) === undefined ? {} : { error: extractActionError(err)! }),
          }, false),
        )
        return
      }
      if (raw === undefined) {
        applyResult(seq, { status: 'sent' }, true)
        return
      }
      applyResult(seq, normalizeActionResult(raw), false)
    } catch (err) {
      const error = extractActionError(err)
      applyResult(seq, error === undefined ? { status: 'failed' } : { status: 'failed', error }, false)
    }
  }, [applyResult, clearTimer])

  const retry = useCallback(() => {
    if (inFlightRef.current || lastRunRef.current === null) return
    dispatch(lastRunRef.current)
  }, [dispatch])

  const reset = useCallback(() => {
    lastRunRef.current = null
    if (inFlightRef.current) return
    clearTimer()
    seqRef.current += 1
    setState(prev => (prev.phase === 'idle' && prev.error === undefined ? prev : { phase: 'idle', legacy: false, error: undefined }))
  }, [clearTimer])

  return {
    phase: state.phase,
    legacy: state.legacy,
    error: state.error,
    sending: state.phase === 'sending',
    canRetry: (state.phase === 'failed' || state.phase === 'unavailable') && lastRunRef.current !== null,
    dispatch,
    retry,
    reset,
  }
}
