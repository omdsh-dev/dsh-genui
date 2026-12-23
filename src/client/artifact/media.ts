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
export async function inlineStandaloneMedia(spec: GenuiSpec, baseURI: string, fetchImpl = fetch): Promise<Map<string, string>> {
  const base = new URL(baseURI)
  const sources = new Set(collectGenuiMediaRefs(spec).filter(ref => ref.image).map(ref => ref.src))
  const media = new Map<string, string>()
  for (const src of sources) {
    if (src === '') continue
    try {
      const url = new URL(src, base)
      if (url.protocol !== base.protocol || url.host !== base.host) continue
      const response = await fetchImpl(url.href, { credentials: 'same-origin' })
      const mime = response.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase()
      if (response.ok && mime?.startsWith('image/')) {
        media.set(src, bytesToDataUrl(new Uint8Array(await response.arrayBuffer()), mime))
      }
    } catch {
      // The original reference remains available in the exported spec.
    }
  }
  return media
}

/** Max size in bytes for a single file-based visual HTML inlined into standalone HTML (512 KiB). */
export const MAX_STANDALONE_VISUAL_BYTES = 512 * 1024

export interface StandaloneVisualSkip {
  src: string
  reason: 'cross-origin' | 'too-large' | 'invalid-type' | 'fetch-failed'
}

/** Collect every file-based visual `src` in a spec. */
export function collectGenuiVisualRefs(spec: GenuiSpec): Array<{ src: string; set: (next: string) => void }> {
  const refs: Array<{ src: string; set: (next: string) => void }> = []
  walkGenuiNodes(spec, node => {
    if (node.type === 'visual' && typeof node.src === 'string' && node.src.trim() !== '') {
      refs.push({ src: node.src, set: next => { node.src = next } })
    }
  })
  return refs
}

/**
 * Inline same-origin file-based visual HTML documents with `credentials: 'same-origin'`
 * and a 512 KiB per-file byte ceiling. Cross-origin, oversized, non-HTML, or failed
 * fetches are skipped non-blockingly and reported in `skipped`.
 */
export async function inlineStandaloneVisuals(
  spec: GenuiSpec,
  baseURI: string,
  fetchImpl = fetch,
  maxBytes = MAX_STANDALONE_VISUAL_BYTES,
): Promise<{ visuals: Map<string, string>; skipped: StandaloneVisualSkip[] }> {
  const base = new URL(baseURI)
  const sources = new Set(collectGenuiVisualRefs(spec).map(ref => ref.src))
  const visuals = new Map<string, string>()
  const skipped: StandaloneVisualSkip[] = []

  for (const src of sources) {
    try {
      const url = new URL(src, base)
      if (url.protocol !== base.protocol || url.host !== base.host) {
        skipped.push({ src, reason: 'cross-origin' })
        continue
      }
      const response = await fetchImpl(url.href, { credentials: 'same-origin' })
      if (!response.ok) {
        skipped.push({ src, reason: 'fetch-failed' })
        continue
      }
      const mime = response.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase() ?? ''
      if (mime !== '' && mime !== 'text/html' && mime !== 'application/xhtml+xml' && mime !== 'text/plain') {
        skipped.push({ src, reason: 'invalid-type' })
        continue
      }
      const contentLength = Number(response.headers.get('content-length') ?? '')
      if (Number.isFinite(contentLength) && contentLength > maxBytes) {
        skipped.push({ src, reason: 'too-large' })
        continue
      }
      const bytes = new Uint8Array(await response.arrayBuffer())
      if (bytes.byteLength > maxBytes) {
        skipped.push({ src, reason: 'too-large' })
        continue
      }
      visuals.set(src, new TextDecoder().decode(bytes))
    } catch {
      skipped.push({ src, reason: 'fetch-failed' })
    }
  }
  return { visuals, skipped }
}
