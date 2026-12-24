/**
 * GenUI action context, plugin-owned.
 *
 * Inline fences and the session panel share this plugin-owned context so
 * component actions reach the matching session conversation.
 */
import { createContext, useContext } from 'react'
import type { Context } from 'react'

/** Delivery outcome reported by a host action channel. */
export type GenuiActionStatus = 'sent' | 'failed' | 'unavailable'

/** Structured receipt returned by host action channels (`conversation.send`). */
export interface GenuiActionResult {
  status: GenuiActionStatus
  /** Optional concise reason when delivery failed or the session was unavailable. */
  error?: string
}

/** v2 action handler: component action + its collected data.
 *  Host channels return `Promise<GenuiActionResult>`; legacy/test callers may
 *  return `void` (treated as synchronously delivered). */
export type GenuiActionHandler = (
  action: string,
  payload: Record<string, unknown>,
) => void | GenuiActionResult | Promise<GenuiActionResult>

/** Runtime guard for thenables returned by async action handlers. */
export function isPromiseLike<T>(value: unknown): value is PromiseLike<T> {
  return (typeof value === 'object' || typeof value === 'function')
    && value !== null
    && typeof (value as { then?: unknown }).then === 'function'
}

/** Extract a concise, safe error message from an unknown rejection value. */
export function extractActionError(err: unknown): string | undefined {
  if (err instanceof Error) {
    const msg = err.message.trim()
    return msg === '' ? undefined : msg
  }
  if (typeof err === 'string') {
    const msg = err.trim()
    return msg === '' ? undefined : msg
  }
  return undefined
}

/** Normalize a handler return value into a structured `GenuiActionResult`. */
export function normalizeActionResult(value: unknown): GenuiActionResult {
  if (typeof value === 'object' && value !== null) {
    const status = (value as { status?: unknown }).status
    if (status === 'sent' || status === 'failed' || status === 'unavailable') {
      const error = typeof (value as { error?: unknown }).error === 'string'
        ? (value as { error: string }).error.trim() || undefined
        : undefined
      return error === undefined ? { status } : { status, error }
    }
  }
  return { status: 'sent' }
}

/** Plugin-owned context used by the inline renderer, panel, and embedded renderer. */
const localContext = createContext<GenuiActionHandler | undefined>(undefined)

/** Shared action context owned by this plugin. */
export const GenuiActionContext: Context<GenuiActionHandler | undefined> = localContext

/** Read the installed action handler, if any. */
export function useGenuiAction(): GenuiActionHandler | undefined {
  return useContext(GenuiActionContext)
}

/** Session identity owned by the surrounding inline block, panel, or tool card. */
export const GenuiSessionContext: Context<string | undefined> = createContext<string | undefined>(undefined)

/** Read the owning session id, or undefined outside a session-scoped render. */
export function useGenuiSessionId(): string | undefined {
  return useContext(GenuiSessionContext)
}

/** Optional composer draft writer (`conversation.input.for(scope).setDraft`).
 *  Returns `true` when the host accepted the draft, `false` when unavailable. */
export type GenuiDraftHandler = (text: string) => boolean | void

/** Shared composer draft context owned by this plugin. */
export const GenuiDraftContext: Context<GenuiDraftHandler | undefined> = createContext<GenuiDraftHandler | undefined>(undefined)

/** Read the installed composer draft handler, if any. */
export function useGenuiDraft(): GenuiDraftHandler | undefined {
  return useContext(GenuiDraftContext)
}
