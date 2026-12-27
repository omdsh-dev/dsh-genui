/**
 * Signal-driven on-demand prefetching for heavy engine assets (`mermaid.js`, `three.js`).
 *
 * Replaces the previous unconditional prefetch of both engines on the first
 * `dsh-ui` fence mount: ordinary GenUI sessions (forms, tables, stats, cards)
 * incur zero heavy-engine prefetch traffic, while sessions that actually stream
 * or resolve `mermaid` / `scene3d` nodes still start fetching the specific
 * engine early in parallel with streaming.
 * @module @changfenhuang/dsh-genui/client/asset-prefetch
 */
import { assetUrl, isGenuiAssetActive } from './asset-loader.ts'
import { GENUI_LIMITS } from './genui-runtime/limits.ts'
import { hasInlineMath } from './inline-math.ts'
import type { GenuiSpec } from './spec.ts'

export type PrefetchableEngine = 'mermaid' | 'three' | 'katex'

const MERMAID_TYPE_RE = /"type"\s*:\s*"mermaid"/
const SCENE3D_TYPE_RE = /"type"\s*:\s*"scene3d"/

interface NavigatorConnectionLike {
  saveData?: boolean
}

function isSaveDataEnabled(): boolean {
  if (typeof navigator === 'undefined') return false
  const connection = (navigator as Navigator & { connection?: NavigatorConnectionLike }).connection
  return connection?.saveData === true
}

/**
 * Inject a single low-priority `<link rel="prefetch" as="script">` for the
 * requested heavy engine. Idempotent and skips when `saveData` is enabled or
 * the engine is already loaded / loading.
 */
export function prefetchGenuiAsset(engine: PrefetchableEngine): void {
  if (typeof document === 'undefined' || document.head === null) return
  if (isSaveDataEnabled()) return
  if (isGenuiAssetActive(engine)) return
  const href = assetUrl(`${engine}.js`)
  if (document.head.querySelector(`link[rel="prefetch"][href="${href}"]`) !== null) return
  const link = document.createElement('link')
  link.rel = 'prefetch'
  link.as = 'script'
  link.href = href
  document.head.appendChild(link)
}

/** Prefetch the specified heavy engines (defaults to `['mermaid', 'three']`). */
export function prefetchGenuiAssets(engines: Iterable<PrefetchableEngine> = ['mermaid', 'three']): void {
  for (const engine of engines) prefetchGenuiAsset(engine)
}

/**
 * Lightweight O(n) probe on partial or complete raw `dsh-ui` fence text to
 * detect whether `mermaid` or `scene3d` nodes have appeared.
 */
export function detectPrefetchEnginesFromRaw(raw: string): PrefetchableEngine[] {
  const hasMermaidHint = raw.includes('mermaid')
  const hasScene3dHint = raw.includes('scene3d')
  if (!hasMermaidHint && !hasScene3dHint) return []
  const engines: PrefetchableEngine[] = []
  if (hasMermaidHint && MERMAID_TYPE_RE.test(raw)) engines.push('mermaid')
  if (hasScene3dHint && SCENE3D_TYPE_RE.test(raw)) engines.push('three')
  return engines
}

/** Trigger single-asset prefetch for any heavy engine detected in raw fence text. */
export function prefetchEnginesForRaw(raw: string): void {
  for (const engine of detectPrefetchEnginesFromRaw(raw)) prefetchGenuiAsset(engine)
}

function scanItemsForPrefetch(items: unknown[], found: Set<PrefetchableEngine>): void {
  for (const item of items) {
    if (found.size === 3) return
    if (typeof item === 'string') {
      if (!found.has('katex') && hasInlineMath(item)) found.add('katex')
      continue
    }
    if (typeof item !== 'object' || item === null || !('type' in item) || typeof item.type !== 'string') continue
    const node = item as Record<string, unknown>
    if (node.type === 'mermaid') found.add('mermaid')
    else if (node.type === 'scene3d') found.add('three')
    if (!found.has('katex') && node.type !== 'code' && node.type !== 'mermaid' && node.type !== 'diff' && node.type !== 'json' && node.type !== 'visual') {
      for (const field of ['content', 'title', 'subtitle', 'label', 'description', 'question', 'explanation'] as const) {
        if (typeof node[field] === 'string' && hasInlineMath(node[field])) {
          found.add('katex')
          break
        }
      }
    }
    if (found.size === 3) return
    if (Array.isArray(node.items) && node.type !== 'image-group') {
      if (node.type === 'carousel') {
        scanItemsForPrefetch(node.items.slice(0, GENUI_LIMITS.maxCarouselItems), found)
      } else if (node.type === 'list') {
        scanItemsForPrefetch(node.items.filter(child => typeof child === 'object' && child !== null && 'type' in child), found)
      } else if (node.type === 'accordion') {
        for (const section of node.items) {
          if (typeof section === 'object' && section !== null && 'items' in section && Array.isArray(section.items)) {
            scanItemsForPrefetch(section.items, found)
          }
        }
      } else {
        scanItemsForPrefetch(node.items, found)
      }
    }
    if (Array.isArray(node.tabs)) {
      for (const tab of node.tabs) {
        if (typeof tab === 'object' && tab !== null && 'items' in tab && Array.isArray(tab.items)) {
          scanItemsForPrefetch(tab.items, found)
        }
      }
    }
    if (node.type === 'table' && Array.isArray(node.details)) {
      for (const row of node.details) {
        if (Array.isArray(row)) scanItemsForPrefetch(row, found)
      }
    }
  }
}

/** Recursively detect heavy engine prefetch needs in a parsed `GenuiSpec`. */
export function detectPrefetchEnginesFromSpec(spec: GenuiSpec): PrefetchableEngine[] {
  const found = new Set<PrefetchableEngine>()
  if (typeof spec.title === 'string' && hasInlineMath(spec.title)) found.add('katex')
  scanItemsForPrefetch(spec.items, found)
  return [...found]
}

/** Trigger single-asset prefetch for any heavy engine present in a resolved `GenuiSpec`. */
export function prefetchEnginesForSpec(spec: GenuiSpec): void {
  for (const engine of detectPrefetchEnginesFromSpec(spec)) prefetchGenuiAsset(engine)
}
