// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { setLocale } from '../src/client/i18n/index.ts'
import { defaultPanelSpec } from '../src/client/panel-command.ts'
import { GENUI_NATIVE_TYPES } from '../src/client/genui-runtime/schema.ts'
import { genuiTemplates } from '../src/client/templates.ts'
import { checkQrSettings, GenuiSettingsPanel, settingsOps, settingsValueOf } from '../src/client/settings.tsx'
import { ExportableGenuiBlock } from '../src/client/artifact/ExportableGenuiBlock.tsx'
import { getPanelTemplateToken } from '../src/client/panel-store.ts'
import { CLIENT_METRICS, HOST_METRICS, REMOTE_V1_METRICS } from '../src/shared/usage.ts'
import { UsageSummary } from '../src/client/UsageSummary.tsx'
import { reporter } from '../src/plugin/usage-report.ts'
import { createUsage } from '../src/plugin/usage.ts'
import { QrScanTokenStore } from '../src/plugin/qr-scan.ts'
import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

function createStubForm(initial?: Record<string, unknown>) {
  let state = {
    status: 'ready' as const,
    value: initial ?? settingsValueOf(undefined),
    canEdit: true,
    saving: false,
    error: undefined as string | undefined,
  }
  const listeners = new Set<() => void>()
  return {
    getSnapshot: () => state,
    subscribe: (fn: () => void) => {
      listeners.add(fn)
      return () => { listeners.delete(fn) }
    },
    apply: vi.fn(async () => ({ ok: true as const })),
    setState(next: Partial<typeof state>) {
      state = { ...state, ...next }
      for (const fn of listeners) fn()
    },
  }
}

beforeEach(() => {
  setLocale('zh-CN')
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('Solution 2: dynamic panel spec, 12 templates, QR settings & export menu templates entry', () => {
  it('derives defaultPanelSpec component count dynamically from GENUI_NATIVE_TYPES', () => {
    const spec = defaultPanelSpec()
    const stats = spec.items
      .flatMap(item => (item.type === 'grid' || item.type === 'row') ? item.items : [item])
      .filter(item => item.type === 'stat')
    expect(stats.some(s => s.value === String(GENUI_NATIVE_TYPES.size))).toBe(true)
  })

  it('provides 12 refreshed templates covering echart, computed, choices, gantt, and x-post', () => {
    const templates = genuiTemplates()
    expect(templates).toHaveLength(12)
    const ids = new Set(templates.map(t => t.id))
    for (const expected of ['tpl-echart', 'tpl-computed', 'tpl-choices', 'tpl-gantt', 'tpl-x-post']) {
      expect(ids.has(expected)).toBe(true)
    }
  })

  it('validates publicOrigin and qrScanTtlMs purely with localhost warning', () => {
    const base = settingsValueOf(undefined)
    expect(checkQrSettings(base)).toEqual({ originValid: true, originLocalhost: false, ttlValid: true, ok: true })
    expect(checkQrSettings({ ...base, publicOrigin: 'http://localhost:3000' })).toEqual({ originValid: true, originLocalhost: true, ttlValid: true, ok: true })
    expect(checkQrSettings({ ...base, publicOrigin: 'http://127.0.0.1:8080' })).toEqual({ originValid: true, originLocalhost: true, ttlValid: true, ok: true })
    expect(checkQrSettings({ ...base, publicOrigin: 'javascript:alert(1)' }).ok).toBe(false)
    expect(checkQrSettings({ ...base, publicOrigin: 'not-a-url' }).ok).toBe(false)
    expect(checkQrSettings({ ...base, qrScanTtlMs: 5000 }).ttlValid).toBe(false)
    expect(checkQrSettings({ ...base, qrScanTtlMs: 9_999_999 }).ttlValid).toBe(false)
    expect(settingsOps(base, { ...base, publicOrigin: 'https://dsh.example.com', qrScanTtlMs: 300_000 })).toEqual([
      { op: 'set', path: ['publicOrigin'], value: 'https://dsh.example.com' },
      { op: 'set', path: ['qrScanTtlMs'], value: 300_000 },
    ])
  })

  it('renders QR settings in GenuiSettingsPanel, warns on localhost, and blocks invalid origin', () => {
    const form = createStubForm()
    render(<GenuiSettingsPanel form={form} />)
    const originInput = document.getElementById('genui-settings-public-origin') as HTMLInputElement
    const ttlInput = document.getElementById('genui-settings-qr-ttl') as HTMLInputElement
    expect(originInput).toBeTruthy()
    expect(ttlInput.value).toBe('600000')

    fireEvent.change(originInput, { target: { value: 'http://localhost:3000' } })
    expect(screen.getByText(/localhost 或回环地址通常无法从局域网中的手机直接访问/)).toBeTruthy()

    fireEvent.change(originInput, { target: { value: 'ftp://invalid' } })
    expect(screen.getByText(/请输入有效的 http:\/\/ 或 https:\/\/ Origin/)).toBeTruthy()
    expect((screen.getByRole('button', { name: '保存' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('hot-reloads qrScanTtlMs in QrScanTokenStore without restart', () => {
    let ttlMs = 120_000
    let now = 1_000_000
    const store = new QrScanTokenStore(() => ttlMs, () => now)
    const first = store.mint({ sessionId: 's1', message: 'hi', once: true })
    expect(first.expiresAt).toBe(now + 120_000)

    ttlMs = 300_000
    now = 2_000_000
    const second = store.mint({ sessionId: 's1', message: 'hi2', once: true })
    expect(second.expiresAt).toBe(now + 300_000)
  })

  it('exposes Templates entry inside ArtifactExportMenu and triggers panel templates request', () => {
    const before = getPanelTemplateToken('sess-42')
    render(
      <ExportableGenuiBlock
        spec={{ title: 'Demo', items: [{ type: 'text', content: 'Hello' }] }}
        sessionId="sess-42"
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: '导出' }))
    fireEvent.click(screen.getByRole('menuitem', { name: '模板中心' }))
    expect(getPanelTemplateToken('sess-42')).toBeGreaterThan(before)
  })
})

describe('Solution 3: closed-vocabulary metrics, remote v1 allowlist gating & UsageSummary', () => {
  it('keeps REMOTE_V1_METRICS as a strict subset of CLIENT_METRICS ∪ HOST_METRICS excluding new local-only metrics', () => {
    const allSet = new Set<string>([...CLIENT_METRICS, ...HOST_METRICS])
    for (const m of REMOTE_V1_METRICS) {
      expect(allSet.has(m)).toBe(true)
    }
    const localOnly = [
      'local.table_sort',
      'config.fence.full',
      'native.unmapped.echart',
      'native.unsupported.table_details_or_graphic',
      'template.insert.echart',
      'chart.zoom',
      'validate.invalid.table',
      'render.error.chart',
    ]
    for (const m of localOnly) {
      expect(allSet.has(m)).toBe(true)
      expect(REMOTE_V1_METRICS.has(m)).toBe(false)
    }
  })

  it('filters non-v1 metrics before uploading to remote collector while keeping them in local SQLite', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'genui-usage-v1-'))
    const dbPath = join(dir, 'usage.sqlite')
    const prevDnt = process.env.DO_NOT_TRACK
    delete process.env.DO_NOT_TRACK
    try {
      const uploads: Array<Record<string, unknown>> = []
      const now = () => Date.UTC(2026, 3, 10, 12, 0, 0)
      const usage = createUsage({
        mode: () => 'local',
        now,
        file: dbPath,
      })
      usage.count('native.unmapped.echart', 2)
      usage.count('config.fence.full', 1)
      usage.count('validate.valid', 4)
      usage.close()

      // Local SQLite preserves ALL metrics including new local-only metrics
      const db = new DatabaseSync(dbPath)
      const rows = db.prepare('SELECT metric, count FROM daily').all() as Array<{ metric: string; count: number }>
      expect(rows.some(r => r.metric === 'native.unmapped.echart' && r.count === 2)).toBe(true)
      expect(rows.some(r => r.metric === 'config.fence.full' && r.count === 1)).toBe(true)

      // Reporter filters out non-v1 metrics before recording into report_counts for remote upload
      const rep = reporter(
        () => true,
        () => db,
        now,
        async (body) => { uploads.push(JSON.parse(body)) },
      )
      rep.record(db, '2026-04-10', [
        ['card.inline', 3],
        ['local.table_sort', 7],
        ['native.unmapped.echart', 2],
        ['config.fence.full', 1],
      ])
      const pendingRemote = db.prepare('SELECT metric, count FROM report_counts').all() as Array<{ metric: string; count: number }>
      expect(pendingRemote).toEqual([{ metric: 'card.inline', count: 3 }])
      rep.close()
      db.close()
    } finally {
      if (prevDnt !== undefined) process.env.DO_NOT_TRACK = prevDnt
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('renders derived ratios, zero-denominator dashes, local & native sections, and anti-misreading note in UsageSummary', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({
      version: 1,
      days: 30,
      enabled: true,
      dropped: 0,
      rows: [
        { day: '2026-04-10', metric: 'fence.inline', count: 9 },
        { day: '2026-04-10', metric: 'fence.invalid_json', count: 1 },
        { day: '2026-04-10', metric: 'local.table_sort', count: 5 },
        { day: '2026-04-10', metric: 'native.unmapped.echart', count: 2 },
      ],
    }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    }))
    vi.stubGlobal('fetch', fetchMock)

    render(<UsageSummary writable={true} />)
    const viewBtn = await screen.findByRole('button', { name: '查看统计' })
    fireEvent.click(viewBtn)

    // Derived ratio: fence fallback = 1 / (9 + 1) = 10%
    expect(await screen.findByText('10%')).toBeTruthy()
    // Zero-denominator ratio (action delivery rate) shows em-dash
    expect(screen.getByText('—')).toBeTruthy()
    // Local interactions & native fallbacks sections appear with exact counts
    expect(screen.getByText('本地高频交互')).toBeTruthy()
    expect(screen.getByText('5')).toBeTruthy()
    expect(screen.getByText('dsh-go 原生降级')).toBeTruthy()
    expect(screen.getByText('2')).toBeTruthy()
    // Anti-misreading note present
    expect(screen.getByText(/当分母为 0 时/)).toBeTruthy()
  })
})
