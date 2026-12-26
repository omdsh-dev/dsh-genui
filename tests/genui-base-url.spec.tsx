// @vitest-environment jsdom
// baseUrl: client URL derivation (unset / relative / absolute / rejected) and
// the pure validator. Host-side scan links live in qrcode-scan.spec.ts.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { assetUrl } from '../src/client/asset-loader.ts'
import { bindGenuiBaseUrl, genuiUrl, setGenuiBaseUrl } from '../src/client/base-url.ts'
import { GenuiBlock } from '../src/client/GenuiBlock.tsx'
import { UsageSummary } from '../src/client/UsageSummary.tsx'
import { UsageControl } from '../src/client/usage-notice.tsx'
import { installUsage, track, flushUsage } from '../src/client/usage.ts'
import { normalizeBaseUrl } from '../src/shared/base-url.ts'
import { USAGE_PATH } from '../src/shared/usage.ts'
import { resolveConfig } from '../src/plugin/config.ts'

const PLUGIN_ID = '@changfenhuang/dsh-genui'
const ASSET_DIR = `/plugins/${PLUGIN_ID}/assets`
const bootGraph = (rev: string): void => {
  ;(window as unknown as Record<string, unknown>).__DSH_BOOT__ = { entries: [{ id: PLUGIN_ID, rev }] }
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  setGenuiBaseUrl('')
  delete (window as unknown as Record<string, unknown>).__DSH_BOOT__
  document.querySelector('base')?.remove()
})

describe('baseUrl derivation', () => {
  it('keeps every path unchanged when baseUrl is unset', () => {
    expect(assetUrl('mermaid.js')).toBe(`${ASSET_DIR}/mermaid.js`)
    bootGraph('bbbbbbbbbbbb')
    expect(assetUrl('three.js')).toBe(`${ASSET_DIR}/three.js?rev=bbbbbbbbbbbb`)
    expect(genuiUrl(USAGE_PATH)).toBe(USAGE_PATH)
  })

  it('resolves a relative base against document.baseURI and keeps the rev query', () => {
    const base = document.createElement('base')
    base.href = 'https://gw.example.com/'
    document.head.appendChild(base)
    bootGraph('bbbbbbbbbbbb')
    setGenuiBaseUrl('ws-1')
    expect(assetUrl('mermaid.js')).toBe(`https://gw.example.com/ws-1${ASSET_DIR}/mermaid.js?rev=bbbbbbbbbbbb`)
    // The prefix follows the document directory, so a gateway prefix in the page URL is kept.
    base.href = 'https://gw.example.com/app/'
    setGenuiBaseUrl('ws-2')
    expect(genuiUrl(USAGE_PATH)).toBe('https://gw.example.com/app/ws-2/api/genui/usage')
  })

  it('inherits the document base when baseUrl is "."', () => {
    const base = document.createElement('base')
    base.href = 'https://gw.example.com/cloud/u/dsh/.ework/web/m1/outer/c1/'
    document.head.appendChild(base)
    bootGraph('bbbbbbbbbbbb')
    setGenuiBaseUrl('.')
    expect(assetUrl('mermaid.js')).toBe(`https://gw.example.com/cloud/u/dsh/.ework/web/m1/outer/c1${ASSET_DIR}/mermaid.js?rev=bbbbbbbbbbbb`)
    expect(genuiUrl(USAGE_PATH)).toBe('https://gw.example.com/cloud/u/dsh/.ework/web/m1/outer/c1/api/genui/usage')
  })

  it('uses an absolute base as-is and keeps the rev query', () => {
    bootGraph('bbbbbbbbbbbb')
    setGenuiBaseUrl('https://gw.example.com/ws-1/')
    expect(assetUrl('three.js')).toBe(`https://gw.example.com/ws-1${ASSET_DIR}/three.js?rev=bbbbbbbbbbbb`)
    expect(genuiUrl('/api/genui/qr/mint')).toBe('https://gw.example.com/ws-1/api/genui/qr/mint')
  })

  it('keeps an embedded asset base in front of the configured base', async () => {
    vi.resetModules()
    const fresh = await import('../src/client/asset-loader.ts')
    const live = await import('../src/client/base-url.ts')
    live.setGenuiBaseUrl('https://gw.example.com/ws-1')
    fresh.setGenuiAssetBase('file:///Applications/WeiBei.app/Contents/Resources/GenUI/')
    expect(fresh.assetUrl('mermaid.js')).toBe('file:///Applications/WeiBei.app/Contents/Resources/GenUI/mermaid.js')
  })

  it('prefixes the usage fetch, both download links and the QR mint request', async () => {
    setGenuiBaseUrl('https://gw.example.com/ws-1')
    const fetchMock = vi.fn(async (url: string) => ({
      ok: true,
      json: async () => (url.endsWith('/qr/mint') ? { url: 'https://gw.example.com/ws-1/api/genui/qr/scan/token-1' } : { version: 1, rows: [], dropped: 0 }),
    }))
    vi.stubGlobal('fetch', fetchMock)
    render(<UsageSummary writable />)
    fireEvent.click(screen.getByRole('button', { name: '查看统计' }))
    expect(await screen.findByText('导出 CSV')).toBeTruthy()
    expect(screen.getByText('导出 CSV').getAttribute('href')).toBe(`https://gw.example.com/ws-1${USAGE_PATH}?format=csv`)
    expect(screen.getByText('导出 JSON').getAttribute('href')).toBe(`https://gw.example.com/ws-1${USAGE_PATH}`)
    render(<GenuiBlock spec={{ items: [{ type: 'qrcode', content: 'fallback', scan: { message: '帮我总结' } }] }} sessionId="session-1" />)
    fireEvent.click(screen.getByRole('button', { name: '允许并生成扫码链接' }))
    await waitFor(() => expect(fetchMock.mock.calls.map(([url]) => url)).toContain('https://gw.example.com/ws-1/api/genui/qr/mint'))
  })

  it('follows a replacement form and clears the prefix only on active binding disposal', () => {
    const source = (baseUrl: string) => ({
      getSnapshot: () => ({ value: { baseUrl } }),
      subscribe: () => () => {},
    })
    const a = bindGenuiBaseUrl(source('https://gw.example.com/a'))
    const b = bindGenuiBaseUrl(source('https://gw.example.com/b'))
    a()
    expect(genuiUrl(USAGE_PATH)).toBe('https://gw.example.com/b' + USAGE_PATH)
    b()
    expect(genuiUrl(USAGE_PATH)).toBe(USAGE_PATH)
  })

  it('recovers usage after root status fails and never sends an old-host batch to the new host', async () => {
    const baseA = 'https://gw.example.com/a'
    const baseB = 'https://gw.example.com/b'
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === USAGE_PATH + '?status') return { ok: false }
      return { ok: true, json: async () => init?.method === 'POST' ? { accepted: true } : { enabled: true, sharing: false } }
    })
    vi.stubGlobal('fetch', fetchMock)
    const dispose = installUsage()
    try {
      await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(USAGE_PATH + '?status', expect.anything()))
      setGenuiBaseUrl(baseA)
      await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(baseA + USAGE_PATH + '?status', expect.anything()))
      // Wait for status processing, then verify actual recording (not just the status GET).
      await flushUsage()
      track('panel.expand')
      setGenuiBaseUrl(baseB)
      await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(baseB + USAGE_PATH + '?status', expect.anything()))
      await flushUsage()
      track('panel.collapse')
      await flushUsage()
      const posts = fetchMock.mock.calls.filter(([, init]) => init?.method === 'POST')
      expect(posts.some(([url]) => url === baseA + USAGE_PATH)).toBe(true)
      const bCounts = posts.filter(([url]) => url === baseB + USAGE_PATH).map(([, init]) => JSON.parse(String(init?.body)).counts)
      expect(bCounts).toContainEqual({ 'client.start': 1 })
      expect(bCounts).toContainEqual({ 'panel.collapse': 1 })
      expect(bCounts.every(counts => !counts['panel.expand'])).toBe(true)
    } finally { dispose() }
  })

  it('discards a late root status result after the prefixed status succeeds', async () => {
    let resolveRoot!: (value: { ok: boolean }) => void
    const root = new Promise<{ ok: boolean }>(resolve => { resolveRoot = resolve })
    const prefixed = 'https://gw.example.com/a' + USAGE_PATH
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => url === USAGE_PATH + '?status' ? root : ({
      ok: true, json: async () => init?.method === 'POST' ? { accepted: true } : { enabled: true, sharing: false },
    }))
    vi.stubGlobal('fetch', fetchMock)
    const dispose = installUsage()
    try {
      setGenuiBaseUrl('https://gw.example.com/a')
      await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(prefixed + '?status', expect.anything()))
      resolveRoot({ ok: false })
      await new Promise(resolve => setTimeout(resolve, 0))
      track('panel.expand')
      await flushUsage()
      expect(fetchMock).toHaveBeenCalledWith(prefixed, expect.objectContaining({ method: 'POST', body: expect.stringContaining('panel.expand') }))
    } finally { dispose() }
  })

  it('invalidates clear confirmation and download links when the target changes', async () => {
    setGenuiBaseUrl('https://gw.example.com/a')
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => ({
      ok: true, json: async () => init?.method === 'DELETE' ? { cleared: true } : {
        version: 1, rows: [{ day: '2026-01-01', metric: 'card.inline', count: 1 }], dropped: 0,
      },
    }))
    vi.stubGlobal('fetch', fetchMock)
    render(<UsageSummary writable />)
    fireEvent.click(screen.getByRole('button', { name: '查看统计' }))
    await screen.findByText('清除统计')
    fireEvent.click(screen.getByText('清除统计'))
    expect(screen.getByText('确认永久清除')).toBeTruthy()
    act(() => setGenuiBaseUrl('https://gw.example.com/b'))
    expect(screen.queryByText('确认永久清除')).toBeNull()
    expect(screen.queryByText('导出 CSV')).toBeNull()
    expect(fetchMock.mock.calls.every(([, init]) => init?.method !== 'DELETE')).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: '查看统计' }))
    await screen.findByText('清除统计')
    expect(screen.getByText('导出 CSV').getAttribute('href')).toBe('https://gw.example.com/b' + USAGE_PATH + '?format=csv')
    fireEvent.click(screen.getByText('清除统计'))
    fireEvent.click(screen.getByText('确认永久清除'))
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('https://gw.example.com/b' + USAGE_PATH, expect.objectContaining({ method: 'DELETE' })))
  })

  it('reads reporting preferences from the new target instead of showing the last host’s choice', async () => {
    setGenuiBaseUrl('https://gw.example.com/a')
    const fetchMock = vi.fn(async (url: string) => ({
      ok: true, json: async () => ({ enabled: true, sharing: url.includes('/a/'), notice: false, locked: false }),
    }))
    vi.stubGlobal('fetch', fetchMock)
    render(<UsageControl disabled={false} />)
    const checked = () => (screen.getByRole('switch') as HTMLInputElement).checked
    await waitFor(() => expect(checked()).toBe(true))
    act(() => setGenuiBaseUrl('https://gw.example.com/b'))
    await waitFor(() => expect((screen.getByRole('switch') as HTMLInputElement).disabled).toBe(false))
    expect(checked()).toBe(false)
    expect(fetchMock).toHaveBeenCalledWith('https://gw.example.com/b' + USAGE_PATH + '?status', expect.anything())
  })

  it('rejects values that could smuggle a dangerous URL or drop the prefix', () => {
    expect(normalizeBaseUrl('')).toBe('')
    expect(normalizeBaseUrl('  ws-1/  ')).toBe('ws-1')
    expect(normalizeBaseUrl('https://gw.example.com/ws-1/')).toBe('https://gw.example.com/ws-1')
    // A leading slash would re-anchor to the origin root; protocol-relative values would move the origin.
    for (const bad of ['/ws-1', '//evil.example.com', 'javascript:alert(1)', 'data:text/html,<script>', 'ftp://gw.example.com', 'https://user:pass@gw.example.com', 'https://gw.example.com/?x=1', 'ws 1']) {
      expect(() => normalizeBaseUrl(bad)).toThrow(/baseUrl/)
    }
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    setGenuiBaseUrl('javascript:alert(1)')
    expect(genuiUrl(USAGE_PATH)).toBe(USAGE_PATH)
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
    expect(resolveConfig().baseUrl).toBe('')
    expect(resolveConfig({ baseUrl: ' ws-1 ' }).baseUrl).toBe('ws-1')
  })
})
