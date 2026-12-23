// Standalone export: embed the same-origin images the page can read, and keep
// everything else external. Issue #453 — an exported file opened from file://
// has no host process, no cookie, and no token, so /api/file images showed the
// "图片无法加载" fallback.
import { createServer, type ServerResponse } from 'node:http'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  collectGenuiMediaRefs,
  inlineStandaloneMedia,
} from '../src/client/artifact/media.ts'
import type { GenuiSpec } from '../src/client/spec.ts'

/** 1×1 transparent PNG. */
const PNG = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='), character => character.charCodeAt(0))

let closers: Array<() => Promise<void>> = []

/** Start a local origin that answers with the given handler. */
async function originOf(handler: (url: URL, response: ServerResponse) => void): Promise<string> {
  const server = createServer((request, response) => handler(new URL(request.url ?? '/', 'http://127.0.0.1'), response))
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('local test server did not bind to a TCP port')
  closers.push(() => new Promise<void>((resolve, reject) => server.close(error => error === undefined ? resolve() : reject(error))))
  return `http://127.0.0.1:${address.port}`
}

afterEach(async () => {
  for (const closer of closers) await closer()
  closers = []
})

describe('collectGenuiMediaRefs', () => {
  it('reaches media fields that are not nodes', () => {
    const spec = {
      items: [
        { type: 'image', src: '/a.png' },
        { type: 'image-group', items: [{ src: '/b.png' }, { src: '/c.png' }] },
        { type: 'compare', before: { src: '/d.png' }, after: { src: '/e.png' } },
        { type: 'entity-card', name: 'n', image: '/f.png' },
        { type: 'video', src: '/clip.mp4', poster: '/g.png' },
        { type: 'card', items: [{ type: 'image', src: '/nested.png' }] },
      ],
    } as unknown as GenuiSpec

    const refs = collectGenuiMediaRefs(spec)
    expect(refs.map(ref => ref.src)).toEqual(['/a.png', '/b.png', '/c.png', '/d.png', '/e.png', '/f.png', '/clip.mp4', '/g.png', '/nested.png'])
    expect(refs.filter(ref => ref.image).map(ref => ref.src)).toEqual(['/a.png', '/b.png', '/c.png', '/d.png', '/e.png', '/f.png', '/g.png', '/nested.png'])
  })

  it('writes replacements back into the spec tree', () => {
    const spec = { items: [{ type: 'compare', before: { src: '/d.png' }, after: { src: '/e.png' } }] } as unknown as GenuiSpec
    for (const ref of collectGenuiMediaRefs(spec)) ref.set(`https://example.com${ref.src}`)
    expect(JSON.stringify(spec)).toContain('https://example.com/d.png')
    expect(JSON.stringify(spec)).toContain('https://example.com/e.png')
  })
})

describe('inlineStandaloneMedia', () => {
  it('embeds a same-origin image as a data URL', async () => {
    const origin = await originOf((_url, response) => {
      response.writeHead(200, { 'content-type': 'image/png' }).end(Buffer.from(PNG))
    })
    const spec = { items: [{ type: 'image', src: `${origin}/api/file?path=%2Fa.png` }] } as unknown as GenuiSpec

    const media = await inlineStandaloneMedia(spec, `${origin}/`)
    const embedded = media.get(`${origin}/api/file?path=%2Fa.png`)

    expect(embedded?.startsWith('data:image/png;base64,')).toBe(true)
    expect(atob(embedded!.split(',')[1]!)).toBe(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='))
  })

  it('reads a shared source once', async () => {
    let requests = 0
    const origin = await originOf((_url, response) => {
      requests += 1
      response.writeHead(200, { 'content-type': 'image/png' }).end(Buffer.from(PNG))
    })
    const spec = { items: [
      { type: 'image', src: `${origin}/api/file?path=%2Fshot.png` },
      { type: 'image-group', items: [{ src: `${origin}/api/file?path=%2Fshot.png` }] },
    ] } as unknown as GenuiSpec

    await inlineStandaloneMedia(spec, `${origin}/`)
    expect(requests).toBe(1)
  })

  it('keeps another origin external', async () => {
    const origin = await originOf((_url, response) => {
      response.writeHead(200, { 'content-type': 'image/png' }).end(Buffer.from(PNG))
    })
    const spec = { items: [{ type: 'image', src: 'https://cdn.example.com/a.png' }] } as unknown as GenuiSpec

    const media = await inlineStandaloneMedia(spec, `${origin}/`)
    expect(media.size).toBe(0)
  })

  it('keeps a rejected request external instead of failing the export', async () => {
    const origin = await originOf((_url, response) => {
      response.writeHead(401).end('unauthorized')
    })
    const spec = { items: [{ type: 'image', src: `${origin}/api/file?path=%2Fa.png` }] } as unknown as GenuiSpec

    const media = await inlineStandaloneMedia(spec, `${origin}/`)
    expect(media.size).toBe(0)
  })

  it('keeps a non-image response external', async () => {
    const origin = await originOf((_url, response) => {
      response.writeHead(200, { 'content-type': 'text/html' }).end('<html>not an image</html>')
    })
    const spec = { items: [{ type: 'image', src: `${origin}/api/file?path=%2Flogin.html` }] } as unknown as GenuiSpec

    const media = await inlineStandaloneMedia(spec, `${origin}/`)
    expect(media.size).toBe(0)
  })

  it('embeds an authenticated Desktop source without changing its relative key', async () => {
    const fetchImage = vi.fn(async () => new Response(PNG, { headers: { 'content-type': 'image/png' } }))
    const src = '/api/file?path=%2Fa.png'
    const spec: GenuiSpec = { items: [{ type: 'image', src }] }
    const media = await inlineStandaloneMedia(spec, 'dsh-app://app/', fetchImage)
    expect(fetchImage).toHaveBeenCalledWith(
      'dsh-app://app' + src,
      expect.objectContaining({ credentials: 'same-origin', redirect: 'error' }),
    )
    expect(media.get(src)).toMatch(/^data:image\/png;base64,/)
  })

  it('skips non-whitelisted same-origin paths without issuing fetch requests', async () => {
    const fetchedPaths: string[] = []
    const origin = await originOf((url, response) => {
      fetchedPaths.push(url.pathname)
      response.writeHead(200, { 'content-type': 'image/png' }).end(Buffer.from(PNG))
    })
    const spec = {
      items: [{
        type: 'accordion',
        items: [{
          title: 'Details',
          items: [
            { type: 'image', src: `${origin}/api/private-audit-marker.png` },
            { type: 'image', src: `${origin}/api/file?path=%2Fallowed.png` },
          ],
        }],
      }],
    } as unknown as GenuiSpec

    const media = await inlineStandaloneMedia(spec, `${origin}/`)
    expect(fetchedPaths).toEqual(['/api/file'])
    expect(media.get(`${origin}/api/private-audit-marker.png`)).toBeUndefined()
    expect(media.get(`${origin}/api/file?path=%2Fallowed.png`)).toMatch(/^data:image\/png;base64,/)
  })

  it('blocks same-origin redirect responses', async () => {
    const origin = await originOf((url, response) => {
      if (url.pathname === '/api/file') {
        response.writeHead(302, { location: `${origin}/api/private-secret.png` }).end()
        return
      }
      response.writeHead(200, { 'content-type': 'image/png' }).end(Buffer.from(PNG))
    })
    const spec = { items: [{ type: 'image', src: `${origin}/api/file?path=%2Fredirect.png` }] } as unknown as GenuiSpec

    const media = await inlineStandaloneMedia(spec, `${origin}/`)
    expect(media.size).toBe(0)
  })

  it('rejects unsafe image/svg+xml responses by default', async () => {
    const origin = await originOf((_url, response) => {
      response.writeHead(200, { 'content-type': 'image/svg+xml' }).end('<svg xmlns="http://www.w3.org/2000/svg"></svg>')
    })
    const spec = { items: [{ type: 'image', src: `${origin}/api/file?path=%2Fvector.svg` }] } as unknown as GenuiSpec

    const media = await inlineStandaloneMedia(spec, `${origin}/`)
    expect(media.size).toBe(0)
  })

  it('aborts and skips oversized images (chunked without Content-Length) and respects total byte budget', async () => {
    const origin = await originOf((url, response) => {
      const path = url.searchParams.get('path')
      if (path === '/oversized.png') {
        response.writeHead(200, { 'content-type': 'image/png' })
        // Stream chunks without Content-Length exceeding maxImageBytes.
        const chunk = Buffer.alloc(64 * 1024, 0x41)
        for (let i = 0; i < 6; i++) response.write(chunk)
        response.end()
        return
      }
      if (path === '/chunk-a.png' || path === '/chunk-b.png') {
        response.writeHead(200, { 'content-type': 'image/png' }).end(Buffer.alloc(120 * 1024, 0x42))
        return
      }
      response.writeHead(200, { 'content-type': 'image/png' }).end(Buffer.from(PNG))
    })
    const spec = {
      items: [
        { type: 'image', src: `${origin}/api/file?path=%2Foversized.png` },
        { type: 'image', src: `${origin}/api/file?path=%2Fchunk-a.png` },
        { type: 'image', src: `${origin}/api/file?path=%2Fchunk-b.png` },
      ],
    } as unknown as GenuiSpec

    const media = await inlineStandaloneMedia(spec, `${origin}/`, fetch, {
      maxImageBytes: 200 * 1024,
      maxTotalBytes: 200 * 1024,
      concurrency: 1,
    })

    expect(media.get(`${origin}/api/file?path=%2Foversized.png`)).toBeUndefined()
    expect(media.get(`${origin}/api/file?path=%2Fchunk-a.png`)).toMatch(/^data:image\/png;base64,/)
    expect(media.get(`${origin}/api/file?path=%2Fchunk-b.png`)).toBeUndefined()
  })

  it('fetches multiple same-origin images concurrently with bounded concurrency, fault isolation, and deterministic key order', async () => {
    const count = 8
    const maxConcurrency = 3
    let inFlight = 0
    let maxObservedConcurrency = 0
    const delays = [45, 5, 35, 10, 40, 15, 30, 8]

    const fetchImage = vi.fn(async (input: string | URL | Request) => {
      const url = new URL(String(input))
      const index = Number(url.searchParams.get('i'))
      inFlight += 1
      maxObservedConcurrency = Math.max(maxObservedConcurrency, inFlight)
      try {
        await new Promise(resolve => setTimeout(resolve, delays[index] ?? 10))
        if (index === 2) return new Response('missing', { status: 404 })
        if (index === 5) throw new Error('network error')
        return new Response(Uint8Array.from([0x89, 0x50, 0x4e, 0x47, index]), {
          status: 200,
          headers: { 'content-type': 'image/png' },
        })
      } finally {
        inFlight -= 1
      }
    })

    const urls = Array.from({ length: count }, (_, i) => `https://app.example/api/file?i=${i}`)
    const spec = { items: urls.map(src => ({ type: 'image', src })) } as unknown as GenuiSpec

    const media = await inlineStandaloneMedia(spec, 'https://app.example/', fetchImage, { concurrency: maxConcurrency })

    expect(maxObservedConcurrency).toBeGreaterThan(1)
    expect(maxObservedConcurrency).toBeLessThanOrEqual(maxConcurrency)
    const expectedKeys = urls.filter((_, i) => i !== 2 && i !== 5)
    expect([...media.keys()]).toEqual(expectedKeys)
  })

  it('skips same-origin images that exceed timeoutMs', async () => {
    let releaseServer: (() => void) | undefined
    const origin = await originOf((_url, response) => {
      releaseServer = () => {
        if (!response.writableEnded) response.writeHead(200, { 'content-type': 'image/png' }).end(Buffer.from(PNG))
      }
    })
    const spec = { items: [{ type: 'image', src: `${origin}/api/file?path=%2Fslow.png` }] } as unknown as GenuiSpec

    try {
      const media = await inlineStandaloneMedia(spec, `${origin}/`, fetch, { timeoutMs: 40 })
      expect(media.size).toBe(0)
    } finally {
      releaseServer?.()
    }
  })
})
