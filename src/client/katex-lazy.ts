/**
 * On-demand KaTeX engine loader with singleton promise & subscriber notifications.
 *
 * Mirrors `icon-lazy.ts`: when `window.__GenuiAssets__.katex` is already
 * registered (standalone export preload or earlier formula on the same page),
 * `resolveKatex()` answers synchronously with zero async flicker. Otherwise
 * `ensureKatex()` triggers a single `loadGenuiAsset('katex')` request and
 * notifies mounted `InlineMath` nodes upon completion.
 * @module @changfenhuang/dsh-genui/client/katex-lazy
 */
import type { KatexOptions } from 'katex'
import { loadGenuiAsset } from './asset-loader.ts'

export interface KatexAssetApi {
  render: (expression: string, baseNode: HTMLElement, options?: KatexOptions) => void
}

interface KatexAssetGlobal {
  __GenuiAssets__?: { katex?: KatexAssetApi }
}

let cached: KatexAssetApi | undefined
let load: Promise<void> | undefined
const listeners = new Set<() => void>()

/** Resolve the KaTeX render API synchronously if already loaded or preloaded. */
export function resolveKatex(): KatexAssetApi | undefined {
  const preloaded = (globalThis as unknown as KatexAssetGlobal).__GenuiAssets__?.katex
  if (preloaded !== undefined && typeof preloaded.render === 'function') return preloaded
  return cached
}

/** Subscribe to the one-shot KaTeX bundle load. Returns an unsubscribe function. */
export function onKatexLoaded(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

/**
 * Fetch the KaTeX engine bundle once. On failure, clears the local pending
 * handle so subsequent mounts can retry once the asset loader's cooldown
 * expires, without crashing or blocking the surrounding UI.
 */
export function ensureKatex(): Promise<void> {
  if (resolveKatex() !== undefined) return Promise.resolve()
  if (load !== undefined) return load
  const task = loadGenuiAsset<KatexAssetApi>('katex')
    .then((api) => {
      cached = api
      for (const listener of [...listeners]) listener()
    })
    .catch((error: unknown) => {
      if (load === task) load = undefined
      if (typeof console !== 'undefined') console.warn('[genui] KaTeX engine unavailable', error)
    })
  load = task
  return task
}
