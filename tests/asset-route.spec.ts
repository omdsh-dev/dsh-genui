// @vitest-environment jsdom
// Asset route cache contract: content-hash ETag, 304 on a match, immutable when the URL carries ?rev=.
import { mkdtempSync, writeFileSync, rmSync, unlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

const { readFileSpy } = vi.hoisted(() => ({ readFileSpy: vi.fn() }))

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>()
  readFileSpy.mockImplementation(actual.readFile)
  const mocked = {
    ...actual,
    readFile: readFileSpy,
  }
  return {
    ...mocked,
    default: mocked,
  }
})

import { assetEtag, etagMatches, serveGenuiAsset } from '../src/plugin/index.ts'

const FILE = 'zz-route-test.js'
let dir = ''

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'genui-route-')) + '/'
  writeFileSync(`${dir}${FILE}`, 'window.__GenuiAssets__={}')
})
afterAll(() => { rmSync(dir, { recursive: true, force: true }) })

interface Out { status: number; headers: Record<string, string>; body: unknown }
async function call(url: string, headers: Record<string, string> = {}, method: 'GET' | 'HEAD' = 'GET'): Promise<Out> {
  const out: Out = { status: 0, headers: {}, body: undefined }
  const res = {
    writeHead(status: number, h?: Record<string, string>) { out.status = status; out.headers = h ?? {}; return res },
    end(body?: unknown) { out.body = body },
  }
  await serveGenuiAsset({ method, url, headers } as never, res as never, dir)
  return out
}
const URL_BASE = '/plugins/@changfenhuang/dsh-genui/assets/'

describe('genui asset route caching', () => {
  it('serves a rev-pinned URL as immutable with a strong ETag', async () => {
    const r = await call(`${URL_BASE}${FILE}?rev=abc123`)
    expect(r.status).toBe(200)
    expect(r.headers['cache-control']).toBe('public, max-age=31536000, immutable')
    expect(String(r.headers.etag)).toMatch(/^"[0-9a-f]{20}"$/)
  })
  it('keeps no-cache (revalidate through the ETag) when there is no rev', async () => {
    const r = await call(`${URL_BASE}${FILE}`)
    expect(r.status).toBe(200)
    expect(r.headers['cache-control']).toBe('no-cache')
    expect(r.headers.etag).toBeTruthy()
  })
  it('answers If-None-Match with a body-less 304 carrying the same validators', async () => {
    const first = await call(`${URL_BASE}${FILE}?rev=abc123`)
    const r = await call(`${URL_BASE}${FILE}?rev=abc123`, { 'if-none-match': String(first.headers.etag) })
    expect(r.status).toBe(304)
    expect(r.body).toBeUndefined()
    expect(r.headers.etag).toBe(first.headers.etag)
    expect(r.headers['cache-control']).toBe(first.headers['cache-control'])
  })
  it('does not 304 a different validator', async () => {
    const r = await call(`${URL_BASE}${FILE}`, { 'if-none-match': '"nope"' })
    expect(r.status).toBe(200)
  })
  it('still rejects traversal and unknown files', async () => {
    expect((await call(`${URL_BASE}..%2Fpackage.json`)).status).toBe(404)
    expect((await call(`${URL_BASE}missing.js?rev=1`)).status).toBe(404)
  })
  it('reuses the in-memory cache for repeated GET 200 and GET 304 without re-reading disk', async () => {
    const file = 'cache-hit-test.js'
    writeFileSync(`${dir}${file}`, 'window.__cacheHit__=1')
    readFileSpy.mockClear()

    const first = await call(`${URL_BASE}${file}`)
    expect(first.status).toBe(200)
    expect(readFileSpy).toHaveBeenCalledTimes(1)

    const second = await call(`${URL_BASE}${file}`)
    expect(second.status).toBe(200)
    expect(second.headers.etag).toBe(first.headers.etag)
    expect(Buffer.from(second.body as Uint8Array).toString('utf8')).toBe('window.__cacheHit__=1')

    const notModified = await call(`${URL_BASE}${file}`, { 'if-none-match': String(first.headers.etag) })
    expect(notModified.status).toBe(304)
    expect(notModified.body).toBeUndefined()
    expect(notModified.headers.etag).toBe(first.headers.etag)
    expect(readFileSpy).toHaveBeenCalledTimes(1)
  })
  it('invalidates the cache immediately when the file on disk changes', async () => {
    const file = 'cache-invalidate-test.js'
    writeFileSync(`${dir}${file}`, 'window.__v__=1')
    const first = await call(`${URL_BASE}${file}`)
    expect(first.status).toBe(200)

    writeFileSync(`${dir}${file}`, 'window.__v__=2000')
    const updated = await call(`${URL_BASE}${file}`, { 'if-none-match': String(first.headers.etag) })
    expect(updated.status).toBe(200)
    expect(updated.headers.etag).not.toBe(first.headers.etag)
    expect(Buffer.from(updated.body as Uint8Array).toString('utf8')).toBe('window.__v__=2000')
  })
  it('clears stale cache and returns 404 when the file is deleted', async () => {
    const file = 'cache-delete-test.js'
    writeFileSync(`${dir}${file}`, 'window.__del__=1')
    const first = await call(`${URL_BASE}${file}`)
    expect(first.status).toBe(200)

    unlinkSync(`${dir}${file}`)
    const missing = await call(`${URL_BASE}${file}`)
    expect(missing.status).toBe(404)
    expect(missing.body).toBeUndefined()
  })
  it('coalesces concurrent cold loads into a single disk read', async () => {
    const file = 'cache-coalesce-test.js'
    writeFileSync(`${dir}${file}`, 'window.__coalesce__=true')
    readFileSpy.mockClear()

    const results = await Promise.all(
      Array.from({ length: 12 }, () => call(`${URL_BASE}${file}`)),
    )
    expect(readFileSpy).toHaveBeenCalledTimes(1)
    for (const r of results) {
      expect(r.status).toBe(200)
      expect(r.headers.etag).toBe(results[0]!.headers.etag)
      expect(Buffer.from(r.body as Uint8Array).toString('utf8')).toBe('window.__coalesce__=true')
    }
  })
  it('answers HEAD with matching headers and no response body', async () => {
    const getRes = await call(`${URL_BASE}${FILE}?rev=head1`)
    const headRes = await call(`${URL_BASE}${FILE}?rev=head1`, {}, 'HEAD')
    expect(headRes.status).toBe(200)
    expect(headRes.body).toBeUndefined()
    expect(headRes.headers).toEqual(getRes.headers)
  })
})

describe('etag helpers', () => {
  it('hashes content deterministically', () => {
    expect(assetEtag(new TextEncoder().encode('a'))).toBe(assetEtag(new TextEncoder().encode('a')))
    expect(assetEtag(new TextEncoder().encode('a'))).not.toBe(assetEtag(new TextEncoder().encode('b')))
  })
  it('matches lists, weak forms and *', () => {
    expect(etagMatches('"a", "b"', '"b"')).toBe(true)
    expect(etagMatches('W/"a"', '"a"')).toBe(true)
    expect(etagMatches('*', '"a"')).toBe(true)
    expect(etagMatches(undefined, '"a"')).toBe(false)
    expect(etagMatches(['"x"', '"a"'], '"a"')).toBe(true)
  })
})
