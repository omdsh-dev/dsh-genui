import { isVisualFileName, isVisualSrc, MAX_VISUAL_FILE_BYTES } from '../../shared/visual.ts'
import { visualFileUrl } from '../visual-file.ts'
import type { GenuiSpec } from '../spec.ts'
import { walkGenuiNodes } from '../walk-spec.ts'
import { bytesToDataUrl } from './base64.ts'

interface GenuiMediaRef {
  src: string
  set: (next: string) => void
  image: boolean
}

/** DSH Desktop serves its Web UI and file API on this protocol. */
export function isDesktopMediaUrl(url: URL): boolean {
  return url.protocol === 'dsh-app:' && url.host === 'app'
}

export const DEFAULT_MAX_IMAGE_BYTES = 2 * 1024 * 1024
export const DEFAULT_MAX_TOTAL_BYTES = 8 * 1024 * 1024
export const DEFAULT_MAX_INLINED_IMAGES = 20
export const DEFAULT_MEDIA_CONCURRENCY = 6
export const DEFAULT_MEDIA_TIMEOUT_MS = 10_000

/** Safe raster image MIME types allowed for inline data URLs (excludes image/svg+xml). */
export const SAFE_INLINE_IMAGE_MIMES: ReadonlySet<string> = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'image/avif',
])

export interface InlineStandaloneMediaOptions {
  /** Decide whether a same-origin URL path is eligible for inlining. Defaults to `/api/file`. */
  isAllowedPath?: (url: URL) => boolean
  /** Maximum bytes allowed for a single inlined image. Defaults to 2 MiB. */
  maxImageBytes?: number
  /** Maximum total bytes across all inlined images. Defaults to 8 MiB. */
  maxTotalBytes?: number
  /** Maximum number of images to inline. Defaults to 20. */
  maxImages?: number
  /** Maximum concurrent media fetch requests. Defaults to 6. */
  concurrency?: number
  /** Per-request timeout in milliseconds. Defaults to 10s. */
  timeoutMs?: number
  /** Allowed image MIME types. Defaults to safe raster image formats. */
  allowedMimeTypes?: ReadonlySet<string>
}

/** Default same-origin path whitelist: only host file endpoint (`/api/file`). */
export function isDefaultAllowedMediaPath(url: URL): boolean {
  return url.pathname === '/api/file' || url.pathname.startsWith('/api/file/')
}

/** Check whether any media reference points to the current origin or a local relative path. */
export function hasSameOriginMedia(
  urls: readonly string[],
  baseURI: string = typeof document === 'undefined' ? 'about:blank' : document.baseURI,
): boolean {
  let base: URL | null = null
  if (baseURI !== '' && baseURI !== 'about:blank') {
    try {
      base = new URL(baseURI)
    } catch {
      base = null
    }
  }
  for (const src of urls) {
    if (src === '') continue
    if (base === null) {
      if (!/^https?:\/\//i.test(src)) return true
      continue
    }
    try {
      const url = new URL(src, base)
      if (url.protocol === base.protocol && url.host === base.host) return true
    } catch {
      // Ignore malformed URLs.
    }
  }
  return false
}

function createRequestTimeoutSignal(timeoutMs: number): AbortSignal | undefined {
  if (timeoutMs <= 0 || typeof AbortSignal === 'undefined' || typeof AbortSignal.timeout !== 'function') {
    return undefined
  }
  if (typeof Request === 'function' && typeof AbortController === 'function') {
    try {
      // In mixed-realm environments (e.g. jsdom on Node 24), global AbortSignal
      // comes from jsdom while fetch/Request come from undici, which rejects
      // foreign AbortSignal instances in RequestInit. Probe with AbortController
      // first to avoid scheduling a dangling AbortSignal.timeout timer.
      new Request('http://localhost/', { signal: new AbortController().signal })
    } catch {
      return undefined
    }
  }
  return AbortSignal.timeout(timeoutMs)
}

async function fetchWithTimeout(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<Response> {
  const signal = createRequestTimeoutSignal(timeoutMs)
  if (signal !== undefined) {
    return fetchImpl(url, { ...init, signal })
  }
  if (timeoutMs <= 0) {
    return fetchImpl(url, init)
  }
  const requestPromise = fetchImpl(url, init)
  requestPromise.catch(() => {})
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      requestPromise,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error('media fetch timed out')), timeoutMs)
      }),
    ])
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

async function readResponseWithinLimit(
  response: Response,
  maxImageBytes: number,
  getRemainingTotalBytes: () => number,
): Promise<Uint8Array | null> {
  const initialLimit = Math.min(maxImageBytes, getRemainingTotalBytes())
  if (initialLimit <= 0) {
    await response.body?.cancel().catch(() => {})
    return null
  }
  const contentLengthHeader = response.headers.get('content-length')
  if (contentLengthHeader !== null) {
    const declared = Number(contentLengthHeader)
    if (Number.isFinite(declared) && declared > initialLimit) {
      await response.body?.cancel().catch(() => {})
      return null
    }
  }
  if (response.body !== null && typeof response.body.getReader === 'function') {
    const reader = response.body.getReader()
    const chunks: Uint8Array[] = []
    let received = 0
    try {
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        if (value === undefined || value.byteLength === 0) continue
        received += value.byteLength
        const currentLimit = Math.min(maxImageBytes, getRemainingTotalBytes())
        if (received > currentLimit) {
          await reader.cancel().catch(() => {})
          return null
        }
        chunks.push(value)
      }
    } finally {
      reader.releaseLock()
    }
    const merged = new Uint8Array(received)
    let offset = 0
    for (const chunk of chunks) {
      merged.set(chunk, offset)
      offset += chunk.byteLength
    }
    return merged
  }
  const buffer = new Uint8Array(await response.arrayBuffer())
  if (buffer.byteLength > Math.min(maxImageBytes, getRemainingTotalBytes())) return null
  return buffer
}

/** Collect every writable media field, including fields that are not nodes. */
export function collectGenuiMediaRefs(spec: GenuiSpec): GenuiMediaRef[] {
  const refs: GenuiMediaRef[] = []
  walkGenuiNodes(spec, node => {
    switch (node.type) {
      case 'image':
        refs.push({ src: node.src, set: next => { node.src = next }, image: true })
        break
      case 'audio':
        refs.push({ src: node.src, set: next => { node.src = next }, image: false })
        break
      case 'video':
        refs.push({ src: node.src, set: next => { node.src = next }, image: false })
        if (typeof node.poster === 'string') refs.push({ src: node.poster, set: next => { node.poster = next }, image: true })
        break
      case 'image-group':
        for (const item of node.items) refs.push({ src: item.src, set: next => { item.src = next }, image: true })
        break
      case 'compare':
        for (const side of [node.before, node.after]) refs.push({ src: side.src, set: next => { side.src = next }, image: true })
        break
      case 'entity-card':
        if (typeof node.image === 'string') refs.push({ src: node.image, set: next => { node.image = next }, image: true })
        break
      case 'x-post':
      case 'linkedin-post': {
        const author = node.author
        if (typeof author.avatar === 'string') refs.push({ src: author.avatar, set: next => { author.avatar = next }, image: true })
        const lists = node.type === 'x-post' ? node.posts.map(post => post.images) : [node.images]
        for (const images of lists) {
          if (images === undefined) continue
          images.forEach((src, index) => refs.push({ src, set: next => { images[index] = next }, image: true }))
        }
        break
      }
    }
  })
  return refs
}

/** Read same-origin images with the active host session. The HTML stores each source once. */
export async function inlineStandaloneMedia(
  spec: GenuiSpec,
  baseURI: string,
  fetchImpl: typeof fetch = fetch,
  options: InlineStandaloneMediaOptions = {},
): Promise<Map<string, string>> {
  const base = new URL(baseURI)
  const isAllowedPath = options.isAllowedPath ?? isDefaultAllowedMediaPath
  const maxImageBytes = options.maxImageBytes ?? DEFAULT_MAX_IMAGE_BYTES
  const maxTotalBytes = options.maxTotalBytes ?? DEFAULT_MAX_TOTAL_BYTES
  const maxImages = options.maxImages ?? DEFAULT_MAX_INLINED_IMAGES
  const concurrency = Math.max(1, Math.floor(options.concurrency ?? DEFAULT_MEDIA_CONCURRENCY))
  const timeoutMs = options.timeoutMs ?? DEFAULT_MEDIA_TIMEOUT_MS
  const allowedMimeTypes = options.allowedMimeTypes ?? SAFE_INLINE_IMAGE_MIMES

  const media = new Map<string, string>()
  if (maxImageBytes <= 0 || maxTotalBytes <= 0 || maxImages <= 0) return media

  const sources = new Set(collectGenuiMediaRefs(spec).filter(ref => ref.image).map(ref => ref.src))
  const candidates: Array<{ src: string; url: URL }> = []
  for (const src of sources) {
    if (src === '') continue
    try {
      const url = new URL(src, base)
      if (url.protocol !== base.protocol || url.host !== base.host) continue
      if (!isAllowedPath(url)) continue
      candidates.push({ src, url })
    } catch {
      // Skip malformed URLs; original reference remains in the exported spec.
    }
  }
  if (candidates.length === 0) return media

  const results = new Array<string | undefined>(candidates.length)
  let nextIndex = 0
  let totalBytes = 0
  let inlinedCount = 0

  const worker = async (): Promise<void> => {
    while (true) {
      if (inlinedCount >= maxImages || totalBytes >= maxTotalBytes) return
      const index = nextIndex
      nextIndex += 1
      if (index >= candidates.length) return
      const { url } = candidates[index]!
      try {
        const response = await fetchWithTimeout(fetchImpl, url.href, {
          credentials: 'same-origin',
          redirect: 'error',
        }, timeoutMs)
        if (!response.ok || response.redirected) {
          await response.body?.cancel().catch(() => {})
          continue
        }
        if (response.url !== '') {
          const finalUrl = new URL(response.url, base)
          if (finalUrl.protocol !== base.protocol || finalUrl.host !== base.host || !isAllowedPath(finalUrl)) {
            await response.body?.cancel().catch(() => {})
            continue
          }
        }
        const mime = response.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase()
        if (mime === undefined || !allowedMimeTypes.has(mime)) {
          await response.body?.cancel().catch(() => {})
          continue
        }
        const bytes = await readResponseWithinLimit(response, maxImageBytes, () => maxTotalBytes - totalBytes)
        if (bytes === null) continue
        if (inlinedCount >= maxImages || totalBytes + bytes.byteLength > maxTotalBytes) continue
        totalBytes += bytes.byteLength
        inlinedCount += 1
        results[index] = bytesToDataUrl(bytes, mime)
      } catch {
        // The original reference remains available in the exported spec.
      }
    }
  }

  const workerCount = Math.min(concurrency, candidates.length)
  await Promise.all(Array.from({ length: workerCount }, () => worker()))

  for (let index = 0; index < candidates.length; index++) {
    const dataUrl = results[index]
    if (dataUrl !== undefined) media.set(candidates[index]!.src, dataUrl)
  }
  return media
}

export const DEFAULT_MAX_VISUAL_BYTES = 512 * 1024
export const DEFAULT_MAX_TOTAL_VISUAL_BYTES = 2 * 1024 * 1024
export const DEFAULT_MAX_INLINED_VISUALS = 8

export interface InlineStandaloneVisualOptions {
  /** Decide whether a same-origin URL path is eligible for inlining. Defaults to `/api/file`. */
  isAllowedPath?: (url: URL) => boolean
  /** Maximum bytes allowed for a single inlined visual HTML file. Defaults to 512 KiB for workspace documents and 1 MiB for plugin files. */
  maxFileBytes?: number
  /** Maximum total bytes across all inlined visual HTML files. Defaults to 2 MiB. */
  maxTotalBytes?: number
  /** Maximum number of file-backed visuals to inline. Defaults to 8. */
  maxFiles?: number
  /** Per-request timeout in milliseconds. Defaults to 10s. */
  timeoutMs?: number
}

/** Collect all file-backed visual sources (plugin file keys and workspace URLs). */
export function collectGenuiVisualSrcs(spec: GenuiSpec): string[] {
  const srcs: string[] = []
  const seen = new Set<string>()
  walkGenuiNodes(spec, node => {
    if (node.type !== 'visual') return
    if (typeof node.html === 'string' && node.html.trim() !== '') return
    const src = node.file !== undefined
      ? isVisualFileName(node.file) ? `file:${node.file}` : undefined
      : isVisualSrc(node.src) ? node.src : undefined
    if (src === undefined) return
    if (!seen.has(src)) {
      seen.add(src)
      srcs.push(src)
    }
  })
  return srcs
}

/**
 * Read same-origin plugin fragments and `/api/file` HTML documents referenced by file-backed `visual`
 * nodes so standalone HTML exports can render offline without HTTP 503.
 * Enforces the endpoint-specific MIME type, per-file/total byte budgets, and per-request timeout.
 */
export async function inlineStandaloneVisuals(
  spec: GenuiSpec,
  baseURI: string,
  fetchImpl: typeof fetch = fetch,
  options: InlineStandaloneVisualOptions = {},
): Promise<Map<string, string>> {
  const base = new URL(baseURI)
  const isAllowedPath = options.isAllowedPath ?? isDefaultAllowedMediaPath
  const maxTotalBytes = options.maxTotalBytes ?? DEFAULT_MAX_TOTAL_VISUAL_BYTES
  const maxFiles = options.maxFiles ?? DEFAULT_MAX_INLINED_VISUALS
  const timeoutMs = options.timeoutMs ?? DEFAULT_MEDIA_TIMEOUT_MS

  const visuals = new Map<string, string>()
  if ((options.maxFileBytes ?? DEFAULT_MAX_VISUAL_BYTES) <= 0 || maxTotalBytes <= 0 || maxFiles <= 0) return visuals

  const sources = collectGenuiVisualSrcs(spec)
  const candidates: Array<{ src: string; url: URL; plugin: boolean }> = []
  for (const src of sources) {
    try {
      const plugin = src.startsWith('file:')
      const url = new URL(plugin ? visualFileUrl(src.slice(5)) : src, base)
      if (url.protocol !== base.protocol || url.host !== base.host) continue
      if ((!plugin || options.isAllowedPath) && !isAllowedPath(url)) continue
      candidates.push({ src, url, plugin })
    } catch {
      // Ignore malformed URLs; standalone runtime will show offline ErrorNotice.
    }
  }
  if (candidates.length === 0) return visuals

  let totalBytes = 0
  let inlinedCount = 0
  const decoder = new TextDecoder()

  for (const { src, url, plugin } of candidates) {
    if (inlinedCount >= maxFiles || totalBytes >= maxTotalBytes) break
    try {
      const response = await fetchWithTimeout(fetchImpl, url.href, {
        credentials: 'same-origin',
        redirect: 'error',
      }, timeoutMs)
      if (!response.ok || response.redirected) {
        await response.body?.cancel().catch(() => {})
        continue
      }
      if (response.url !== '') {
        const finalUrl = new URL(response.url, base)
        if (finalUrl.href !== url.href) {
          await response.body?.cancel().catch(() => {})
          continue
        }
      }
      const mime = response.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase()
      if (mime !== (plugin ? 'text/plain' : 'text/html')) {
        await response.body?.cancel().catch(() => {})
        continue
      }
      const maxFileBytes = options.maxFileBytes ?? (plugin ? MAX_VISUAL_FILE_BYTES : DEFAULT_MAX_VISUAL_BYTES)
      const bytes = await readResponseWithinLimit(response, maxFileBytes, () => maxTotalBytes - totalBytes)
      if (bytes === null || bytes.byteLength === 0) continue
      if (inlinedCount >= maxFiles || totalBytes + bytes.byteLength > maxTotalBytes) continue
      const html = decoder.decode(bytes)
      if (html.trim() === '') continue
      totalBytes += bytes.byteLength
      inlinedCount += 1
      visuals.set(src, html)
    } catch {
      // Unreadable or timed-out files gracefully degrade to ErrorNotice offline.
    }
  }
  return visuals
}
