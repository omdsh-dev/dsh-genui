/**
 * Live `baseUrl` prefix for the plugin's own root-relative URLs, bound to the
 * host's shared `genui` config form by the settings install. Unset (hosts
 * without `configForms`, standalone artifacts) keeps every path unchanged.
 */
import { isAbsoluteBaseUrl, normalizeBaseUrl } from '../shared/base-url.ts'

/** Structural view of the host's shared config form (see settings.tsx). */
export interface BaseUrlSource {
  getSnapshot(): { value: Record<string, unknown> | undefined }
  subscribe(listener: () => void): () => void
}

let base = ''
let binding: object | undefined
const listeners = new Set<() => void>()

/** React and non-React consumers follow committed prefix changes. */
export function subscribeGenuiBaseUrl(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/**
 * Update the live prefix. Invalid input is treated as unset and warned instead
 * of thrown: a client exception would break asset loading and rendering,
 * whereas the Host mint route can fail loud (HTTP 400) on the same value.
 */
export function setGenuiBaseUrl(raw: unknown): void {
  let next = ''
  try {
    if (typeof raw === 'string') next = normalizeBaseUrl(raw)
  } catch (error) {
    console.warn('[genui] baseUrl ignored:', error instanceof Error ? error.message : error)
  }
  if (next === base) return
  base = next
  for (const listener of listeners) listener()
}

/**
 * Prefix one root-relative plugin path. An absolute base is used as-is; a
 * relative one resolves against `document.baseURI` so a path-prefixed gateway
 * inherits its prefix.
 */
export function genuiUrl(path: string): string {
  if (base === '') return path
  const prefixed = `${base}${path}`
  return isAbsoluteBaseUrl(base) ? prefixed : new URL(prefixed, document.baseURI).href
}

/** Follow one host config form: every committed settings change reaches later requests. */
export function bindGenuiBaseUrl(source: BaseUrlSource): () => void {
  const current = binding = {}
  const sync = (): void => {
    if (binding === current) setGenuiBaseUrl(source.getSnapshot().value?.baseUrl)
  }
  const unsubscribe = source.subscribe(sync)
  sync()
  return () => {
    unsubscribe()
    if (binding !== current) return
    binding = undefined
    setGenuiBaseUrl('')
  }
}
