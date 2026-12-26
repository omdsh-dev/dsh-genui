import { fingerprint } from '../interaction-store.ts'
import type { GenuiVisual } from '../spec.ts'

export const VISUAL_MAX_STATE_BYTES = 16 * 1024
export const VISUAL_MAX_STATE_DEPTH = 4
export const VISUAL_MAX_ACTION_PAYLOAD_BYTES = 4 * 1024
export const VISUAL_ACTION_MIN_INTERVAL_MS = 1500
export const VISUAL_ACTION_MAX_PER_MINUTE = 10

/** Stable state slot for a visual node: changing html starts from a clean slate. */
export function visualStateSlot(id: string, html: string): string {
  return `${id}@${fingerprint(html)}`
}

/**
 * Stable local state slot for a visual node. Inline nodes hash their HTML;
 * file-backed nodes hash the immutable versioned file reference so GenuiBlock
 * can register the slot before the fragment is fetched, and a new version gets
 * a fresh slot.
 */
export function visualNodeSlot(node: Pick<GenuiVisual, 'id' | 'html' | 'file'>): string | undefined {
  if (typeof node.id !== 'string' || node.id.trim() === '') return undefined
  if (typeof node.file === 'string') return visualStateSlot(node.id, `file:${node.file}`)
  if (typeof node.html === 'string') return visualStateSlot(node.id, node.html)
  return undefined
}

function utf8ByteLength(text: string): number {
  return new TextEncoder().encode(text).length
}

function isPlainJsonValue(value: unknown, depth: number, maxDepth: number, seen: Set<object>): boolean {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return true
  if (typeof value === 'number') return Number.isFinite(value)
  if (typeof value !== 'object') return false
  if (depth >= maxDepth) return false
  if (seen.has(value)) return false
  seen.add(value)
  try {
    if (Array.isArray(value)) {
      return value.every(item => isPlainJsonValue(item, depth + 1, maxDepth, seen))
    }
    const proto = Object.getPrototypeOf(value)
    if (proto !== Object.prototype && proto !== null) return false
    for (const entry of Object.values(value as Record<string, unknown>)) {
      if (!isPlainJsonValue(entry, depth + 1, maxDepth, seen)) return false
    }
    return true
  } finally {
    seen.delete(value)
  }
}

/** Validate that a visual state or action payload is plain JSON within depth & byte limits. */
export function validateVisualJsonValue(
  value: unknown,
  maxDepth: number,
  maxBytes: number,
): { ok: true; serialized: string; parsed: unknown } | { ok: false; reason: 'invalid' | 'too-large' } {
  if (!isPlainJsonValue(value, 0, maxDepth, new Set())) {
    return { ok: false, reason: 'invalid' }
  }
  let serialized: string
  try {
    serialized = JSON.stringify(value)
  } catch {
    return { ok: false, reason: 'invalid' }
  }
  if (typeof serialized !== 'string') return { ok: false, reason: 'invalid' }
  if (utf8ByteLength(serialized) > maxBytes) return { ok: false, reason: 'too-large' }
  return { ok: true, serialized, parsed: JSON.parse(serialized) as unknown }
}

// Only the local interaction store may restore visual JSON. Apply the same
// limits on hydration as on save, even if storage is corrupt or out of date.
export function restoreVisualStates(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const entries: [string, string][] = []
  for (const [slot, value] of Object.entries(raw)) {
    if (typeof value !== 'string' || value.length > VISUAL_MAX_STATE_BYTES || !slot.includes('@')) continue
    try {
      const checked = validateVisualJsonValue(JSON.parse(value), VISUAL_MAX_STATE_DEPTH, VISUAL_MAX_STATE_BYTES)
      if (checked.ok) entries.push([slot, checked.serialized])
    } catch {
      // A malformed slot must not discard other valid visuals on the card.
    }
  }
  return Object.fromEntries(entries)
}
