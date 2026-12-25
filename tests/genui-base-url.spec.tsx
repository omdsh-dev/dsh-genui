// @vitest-environment jsdom
// baseUrl: client URL derivation (unset / relative / absolute / rejected) and
// the pure validator. Host-side scan links live in qrcode-scan.spec.ts.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { assetUrl } from '../src/client/asset-loader.ts'
import { genuiUrl, setGenuiBaseUrl } from '../src/client/base-url.ts'
import { GenuiBlock } from '../src/client/GenuiBlock.tsx'
import { UsageSummary } from '../src/client/UsageSummary.tsx'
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
