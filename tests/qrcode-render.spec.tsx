// @vitest-environment jsdom
import './setup.ts'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { GenuiBlock } from '../src/client/GenuiBlock.tsx'
import { processGenuiSpec, repairGenuiSpec, validateGenuiSpec } from '../src/client/guard.ts'
import type { GenuiSpec } from '../src/client/spec.ts'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

/** Complete a count of the captured fetch mock. */
function mockMint(url = 'https://dsh.example.com/api/genui/qr/scan/token-1') {
  const fetchMock = vi.fn(async () => ({ ok: true, json: async () => ({ url }) }))
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

describe('qrcode schema and repair', () => {
  it('accepts content-only and scan-carrying qrcode nodes', () => {
    expect(validateGenuiSpec({ items: [{ type: 'qrcode', content: 'https://example.com' }] }).ok).toBe(true)
    expect(validateGenuiSpec({
      items: [{
        type: 'qrcode', content: 'fallback', size: 160, caption: '扫码', alt: '二维码',
        scan: { message: '帮我总结', once: false },
      }],
    }).ok).toBe(true)
    expect(validateGenuiSpec({ items: [{ type: 'qrcode', content: 'x', scan: { message: 'hi' } }] }).ok).toBe(true)
  })

  it('rejects missing content and an empty scan message', () => {
    expect(validateGenuiSpec({ items: [{ type: 'qrcode' }] }).ok).toBe(false)
    expect(validateGenuiSpec({ items: [{ type: 'qrcode', content: 'x', scan: { message: ' ' } }] }).ok).toBe(false)
    expect(validateGenuiSpec({ items: [{ type: 'qrcode', content: 'x', scan: { message: 'm', once: 'yes' } }] }).ok).toBe(false)
  })

  it('repairs aliases, clamps size and drops an invalid scan without dropping the code', () => {
    const processed = processGenuiSpec({ items: [{ type: 'qrcode', url: 'https://example.com', size: 9999 }] })
    expect(processed.errors).toEqual([])
    expect(processed.spec?.items[0]).toEqual({ type: 'qrcode', content: 'https://example.com', size: 512 })
    expect(repairGenuiSpec({ items: [{ type: 'qrcode', text: 'hello', scan: { message: '' } }] })?.items[0])
      .toEqual({ type: 'qrcode', content: 'hello' })
  })
})

describe('qrcode rendering', () => {
  it('keeps the rest of the card usable when UTF-8 exceeds QR capacity', () => {
    render(<GenuiBlock spec={{ items: [{ type: 'qrcode', content: '字'.repeat(1200) }, { type: 'text', content: 'ok' }] }} />)
    expect(screen.getByRole('alert').textContent).toContain('二维码容量')
    expect(screen.getByText('ok')).toBeTruthy()
  })

  it('renders a static QR code locally with its caption', () => {
    const fetchMock = mockMint()
    const spec = repairGenuiSpec({
      items: [{ type: 'qrcode', content: 'https://example.com/hello', size: 160, caption: '扫码打开', alt: '示例二维码' }],
    })!
    const { container } = render(<GenuiBlock spec={spec} />)
    const svg = container.querySelector('svg[role="img"]')
    expect(svg).not.toBeNull()
    expect(svg?.getAttribute('aria-label')).toBe('示例二维码')
    expect(screen.getByText('扫码打开')).toBeTruthy()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('mints a session-bound scan URL and renders the QR once it arrives', async () => {
    const fetchMock = mockMint()
    const spec: GenuiSpec = {
      items: [{ type: 'qrcode', content: 'fallback', caption: '扫码继续', scan: { message: '帮我总结', once: true } }],
    }
    const { container } = render(<GenuiBlock spec={spec} sessionId="session-1" />)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(screen.getByText('帮我总结')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '允许并生成扫码链接' }))
    expect(screen.getByText('正在生成扫码二维码…')).toBeTruthy()
    await waitFor(() => {
      expect(container.querySelector('svg[role="img"]')).not.toBeNull()
    })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('/api/genui/qr/mint')
    expect(init).toMatchObject({ method: 'POST', credentials: 'include' })
    expect(JSON.parse(String(init.body))).toEqual({ sessionId: 'session-1', message: '帮我总结', once: true })
    expect(screen.getAllByText('扫码继续').length).toBeGreaterThan(0)
  })

  it('falls back to the content QR and explains when no session is available', () => {
    const fetchMock = mockMint()
    const spec: GenuiSpec = {
      items: [{ type: 'qrcode', content: 'https://example.com', scan: { message: 'hi' } }],
    }
    const { container } = render(<GenuiBlock spec={spec} />)
    expect(container.querySelector('svg[role="img"]')).not.toBeNull()
    expect(screen.getByText('扫码发送仅在已打开的会话中可用，当前显示普通二维码。')).toBeTruthy()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('shows a failure note and keeps the plain QR code when minting fails', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 503, json: async () => ({}) })))
    const spec: GenuiSpec = {
      items: [{ type: 'qrcode', content: 'https://example.com', scan: { message: 'hi' } }],
    }
    const { container } = render(<GenuiBlock spec={spec} sessionId="session-1" />)
    fireEvent.click(screen.getByRole('button', { name: '允许并生成扫码链接' }))
    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain('无法生成扫码链接')
    })
    expect(container.querySelector('svg[role="img"]')).not.toBeNull()
  })
})
