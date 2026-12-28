/**
 * Asset-bundle loader: fetches one of the plugin's lazy engine bundles
 * (`lib/assets/mermaid.js` / `lib/assets/three.js`) by script injection and
 * hands back the engine surface the bundle registered on
 * `window.__GenuiAssets__`.
 *
 * The bundles are served by the plugin's OWN node-half HTTP route
 * (`/plugins/@changfenhuang/dsh-genui/assets/*`), registered through the host
 * webserver service — no host source change needed, and the longest-prefix
 * rule lets this route win over the generic `/plugins` bundle route. Each
 * file is loaded at most once per page (promise memoized); a rejection is
 * final for the page (the node's fallback UI takes over).
 *
 * The rev query rides the boot graph: the plugin's own row in
 * `window.__DSH_BOOT__` carries the client bundle rev, so a plugin rebuild
 * busts the asset cache together with the main bundle. Absent graph = no
 * query and the route answers `no-cache` (still revalidated by ETag); with a
 * rev the URL names one build, so the route marks it immutable.
 * @module @changfenhuang/dsh-genui/client/asset-loader
 */

import { createMermaidRenderDocument, loadAssetScript, type MermaidRenderDocument } from './asset-script.ts'
import { genuiUrl } from './base-url.ts'

export type GenuiAssetName = 'mermaid' | 'three' | 'echarts-core' | 'echarts-full' | 'icons' | 'maplibre' | 'katex'

export interface LoadGenuiAssetOptions {
  /** Explicit user-initiated retry: bypass the 3-second failure cooldown. */
  bypassCooldown?: boolean
}

/** Short per-asset cooldown after failure to prevent request storms on missing routes. */
export const ASSET_RETRY_COOLDOWN_MS = 3_000

/** The plugin's entry id — mirrors the loader entry name (package name). */
const PLUGIN_ID = '@changfenhuang/dsh-genui'

/** Assets directory served by the node-half route. */
const ASSET_DIR = `/plugins/${PLUGIN_ID}/assets`
let embeddedAssetBase: string | undefined

/** Set once before rendering when the host bundles engines locally. */
export function setGenuiAssetBase(baseURL: string): void {
  embeddedAssetBase = new URL(baseURL, document.baseURI).href.replace(/\/?$/, '/')
}

/** Boot graph shape read from `window.__DSH_BOOT__` (subset, defensive). */
interface BootGraphLike {
  entries?: Array<{ id?: string; rev?: string }>
}

/** The global the asset bundles register their engines on. */
interface AssetGlobal {
  __GenuiAssets__?: Record<string, unknown>
}

/** Resolve an engine API registered by an inline standalone bundle. */
function preloadedAsset(name: string): unknown {
  const key = name.replace(/-(\w)/g, (_match, char: string) => char.toUpperCase())
  return (window as unknown as AssetGlobal).__GenuiAssets__?.[key]
}

/** Resolve an asset URL, appending the bundle rev for cache busting when the
 * boot graph exposes it. A configured `baseUrl` prefixes the path and keeps
 * the rev query; an embedded base still wins. */
export function assetUrl(file: string): string {
  if (embeddedAssetBase !== undefined) return new URL(file, embeddedAssetBase).href
  const graph = (window as unknown as { __DSH_BOOT__?: BootGraphLike }).__DSH_BOOT__
  const rev = graph?.entries?.find(entry => entry.id === PLUGIN_ID)?.rev
  return `${genuiUrl(`${ASSET_DIR}/${file}`)}${rev === undefined ? '' : `?rev=${rev}`}`
}

const pending = new Map<string, Promise<unknown>>()
const failedCooldown = new Map<string, { url: string; until: number; promise: Promise<never> }>()

/** Whether an asset is already registered globally or has an active/resolved load. */
export function isGenuiAssetActive(name: GenuiAssetName): boolean {
  return preloadedAsset(name) !== undefined || pending.has(`${name}.js`)
}

/**
 * Load one asset bundle and return the engines it registered. Memoized per
 * file while active or succeeded; failures evict the pending entry, clean up
 * any injected script/iframe, and enter a short cooldown window before
 * allowing automatic retry on subsequent requests.
 * @param name - 'mermaid', 'three', 'echarts-core', 'echarts-full', 'icons', or 'maplibre'.
 * @returns the registered engine surface.
 */
export function loadGenuiAsset<T>(name: GenuiAssetName, options?: LoadGenuiAssetOptions): Promise<T> {
  const preloaded = preloadedAsset(name)
  if (preloaded !== undefined) return Promise.resolve(preloaded as T)
  const file = `${name}.js`
  const existing = pending.get(file)
  if (existing !== undefined) return existing as Promise<T>
  const url = assetUrl(file)
  const cooldown = failedCooldown.get(file)
  if (cooldown !== undefined) {
    if (options?.bypassCooldown !== true && url === cooldown.url && Date.now() < cooldown.until) {
      return cooldown.promise as Promise<T>
    }
    failedCooldown.delete(file)
  }
  let failed = false
  let mermaidFrame: MermaidRenderDocument | undefined
  const task = (async (): Promise<T> => {
    try {
      let owner: Document
      if (name === 'mermaid') {
        mermaidFrame = createMermaidRenderDocument()
        owner = mermaidFrame.document
      } else {
        owner = document
      }
      const key = name.replace(/-(\w)/g, (_match, char: string) => char.toUpperCase())
      return await loadAssetScript(owner, url, file, key) as T
    } catch (error) {
      failed = true
      mermaidFrame?.remove()
      pending.delete(file)
      // The host may have delivered its prefix during the failed root request.
      if (assetUrl(file) !== url) return loadGenuiAsset<T>(name)
      const rejected = Promise.reject(error)
      // Prevent unhandled rejection if no caller re-reads the cooldown entry.
      rejected.catch(() => {})
      failedCooldown.set(file, { url, until: Date.now() + ASSET_RETRY_COOLDOWN_MS, promise: rejected })
      throw error
    }
  })()
  if (!failed) pending.set(file, task)
  return task
}
