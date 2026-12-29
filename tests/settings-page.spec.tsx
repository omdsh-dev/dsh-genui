// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  checkPrompt,
  GenuiSettingsPanel,
  GENUI_SETTINGS_NAMESPACE,
  GENUI_SETTINGS_SECTION_ID,
  installGenuiSettings,
  settingsOps,
  settingsValueOf,
  type ConfigFormLike,
  type ConfigFormSnapshotLike,
  type PathOp,
} from '../src/client/settings.tsx'
import { MAX_CUSTOM_PROMPT_CHARS } from '../src/shared/prompt-limits.ts'
import { customPromptCapacity } from '../src/shared/fence-prompt.ts'

afterEach(() => {
  cleanup()
})

interface StubForm extends ConfigFormLike {
  snapshot: ConfigFormSnapshotLike
  writes: Array<{ ops: readonly PathOp[]; expectedRevision: number | undefined }>
  emit(): void
  accept: boolean
  reject: boolean
}

function createStubForm(initial?: Partial<ConfigFormSnapshotLike['value'] & object>, overrides?: Partial<ConfigFormSnapshotLike>): StubForm {
  const listeners = new Set<() => void>()
  const form: StubForm = {
    snapshot: {
      status: 'ready',
      value: { fenceSection: 'full', renderUiTool: true, fenceFeedback: true, customPrompt: '', promptMode: 'append', ...initial },
      revision: 7,
      writable: true,
      ...overrides,
    },
    writes: [],
    accept: true,
    reject: false,
    emit() { for (const listener of listeners) listener() },
    getSnapshot() { return form.snapshot },
    subscribe(listener) { listeners.add(listener); return () => { listeners.delete(listener) } },
    async mutate(ops, expectedRevision) {
      form.writes.push({ ops, expectedRevision })
      if (form.reject) throw new Error('network down')
      if (!form.accept) return false
      form.snapshot = { ...form.snapshot, value: { ...(form.snapshot.value ?? {}), ...Object.fromEntries(ops.filter(op => op.op === 'set').map(op => [op.path[0], op.value])) }, revision: (form.snapshot.revision ?? 0) + 1 }
      form.emit()
      return true
    },
  }
  return form
}

describe('GenUI settings page', () => {
  it('renders all fence tiers, channel switches and the prompt editor with current host values', () => {
    const form = createStubForm({ fenceSection: 'strict', customPrompt: 'Use diagrams first.' })
    render(<GenuiSettingsPanel form={form} />)
    expect(screen.getByRole('heading', { name: 'GenUI 设置' })).toBeTruthy()
    // four tiers: full / minimal / strict / false
    for (const tier of ['full', 'minimal', 'strict', 'false']) {
      expect(document.querySelector(`[data-tier="${tier}"]`)).toBeTruthy()
    }
    const radios = screen.getAllByRole('radio') as HTMLInputElement[]
    const strict = radios.find(r => r.name === 'genui-fence-section' && r.value === 'strict')!
    expect(strict.checked).toBe(true)
    expect((screen.getByRole('switch', { name: /render_ui/ }) as HTMLInputElement).checked).toBe(true)
    expect((screen.getByRole('switch', { name: /同回合围栏修正/ }) as HTMLInputElement).checked).toBe(true)
    const textarea = screen.getByLabelText('自定义提示词文本') as HTMLTextAreaElement
    expect(textarea.value).toBe('Use diagrams first.')
    expect(screen.getByText('19 / 1200 字符')).toBeTruthy()
  })

  it('saves only changed fields with the form revision and reports success', async () => {
    const form = createStubForm()
    render(<GenuiSettingsPanel form={form} />)
    const save = screen.getByRole('button', { name: '保存' }) as HTMLButtonElement
    expect(save.disabled).toBe(true)
    fireEvent.click(document.querySelector('[data-tier="strict"] input')!)
    fireEvent.click(screen.getByRole('switch', { name: /render_ui/ }))
    fireEvent.change(screen.getByLabelText('自定义提示词文本'), { target: { value: 'Prefer mermaid.' } })
    expect(save.disabled).toBe(false)
    await act(async () => { fireEvent.click(save) })
    expect((await screen.findByText('已保存并生效')).getAttribute('role')).toBe('status')
    expect(form.writes).toHaveLength(1)
    expect(form.writes[0]!.expectedRevision).toBe(7)
    expect(form.writes[0]!.ops).toEqual([
      { op: 'set', path: ['fenceSection'], value: 'strict' },
      { op: 'set', path: ['renderUiTool'], value: false },
      { op: 'set', path: ['customPrompt'], value: 'Prefer mermaid.' },
    ])
    expect((document.querySelector('[data-tier="strict"] input') as HTMLInputElement).checked).toBe(true)
  })

  it('selects and saves the compact skill mode without changing fence tier', async () => {
    const form = createStubForm()
    render(<GenuiSettingsPanel form={form} />)
    const full = document.querySelector('[data-skill-mode="full"] input') as HTMLInputElement
    const compact = document.querySelector('[data-skill-mode="compact"] input') as HTMLInputElement
    expect(full.checked).toBe(true)
    expect(compact.checked).toBe(false)
    fireEvent.click(compact)
    expect(compact.checked).toBe(true)
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '保存' })) })
    await waitFor(() => expect(form.writes).toHaveLength(1))
    expect(form.writes[0]!.ops).toEqual([{ op: 'set', path: ['skillMode'], value: 'compact' }])
  })

  it('shows a live character counter, warns on no-skill fallback truncation without blocking save, and blocks over 1200 chars', async () => {
    const form = createStubForm({ fenceSection: 'strict' })
    render(<GenuiSettingsPanel form={form} />)
    const fallbackCapacity = customPromptCapacity({ fenceSection: 'strict', renderUiTool: true, promptMode: 'append' })
    const textarea = screen.getByLabelText('自定义提示词文本') as HTMLTextAreaElement
    fireEvent.change(textarea, { target: { value: 'x'.repeat(MAX_CUSTOM_PROMPT_CHARS + 5) } })
    expect(screen.getByText(`${MAX_CUSTOM_PROMPT_CHARS + 5} / ${MAX_CUSTOM_PROMPT_CHARS} 字符`)).toBeTruthy()
    expect(screen.getByRole('alert').textContent).toContain('超出上限')
    expect((screen.getByRole('button', { name: '保存' }) as HTMLButtonElement).disabled).toBe(true)

    // Between no-skill fallback capacity and 1200: allowed to save, with a non-blocking fallback truncation notice.
    fireEvent.change(textarea, { target: { value: 'y'.repeat(fallbackCapacity + 10) } })
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByRole('status').textContent).toContain('无 skill 降级')
    expect((screen.getByRole('button', { name: '保存' }) as HTMLButtonElement).disabled).toBe(false)

    // Override mode removes the fallback truncation notice too.
    fireEvent.click(screen.getAllByRole('radio').find(r => (r as HTMLInputElement).value === 'override')!)
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.queryByRole('status')).toBeNull()
    expect((screen.getByRole('button', { name: '保存' }) as HTMLButtonElement).disabled).toBe(false)
  })

  it('keeps the draft value when turning fenceSection off but disables prompt submission and says it is inactive', async () => {
    const form = createStubForm({ fenceSection: 'strict', customPrompt: 'Keep me' })
    render(<GenuiSettingsPanel form={form} />)
    fireEvent.click(document.querySelector('[data-tier="false"] input')!)
    const textarea = screen.getByLabelText('自定义提示词文本') as HTMLTextAreaElement
    expect(textarea.disabled).toBe(true)
    expect(textarea.value).toBe('Keep me')
    expect(screen.getByRole('note').textContent).toContain('不会注入')
    expect(screen.getByText('自定义提示词生效：0')).toBeTruthy()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '保存' })) })
    await waitFor(() => expect(form.writes).toHaveLength(1))
    expect(form.writes[0]!.ops).toEqual([{ op: 'set', path: ['fenceSection'], value: false }])
  })

  it('reports host refusal and transport failures without claiming the value was saved', async () => {
    const form = createStubForm()
    form.accept = false
    render(<GenuiSettingsPanel form={form} />)
    fireEvent.click(document.querySelector('[data-tier="minimal"] input')!)
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '保存' })) })
    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy())
    expect(screen.getByRole('alert').textContent).toContain('保存失败')
    expect((document.querySelector('[data-tier="minimal"] input') as HTMLInputElement).checked).toBe(true)

    cleanup()
    const failing = createStubForm()
    failing.reject = true
    render(<GenuiSettingsPanel form={failing} />)
    fireEvent.click(document.querySelector('[data-tier="strict"] input')!)
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '保存' })) })
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('network down'))
  })

  it('shows read-only and loading states without offering writes', () => {
    cleanup()
    render(<GenuiSettingsPanel form={createStubForm(undefined, { writable: false })} />)
    expect(screen.getByText('当前 profile 不接受修改。')).toBeTruthy()
    expect((screen.getByRole('button', { name: '保存' }) as HTMLButtonElement).disabled).toBe(true)
    cleanup()
    render(<GenuiSettingsPanel form={createStubForm(undefined, { status: 'loading', value: undefined })} />)
    expect(screen.getByText('正在读取设置…')).toBeTruthy()
    cleanup()
    render(<GenuiSettingsPanel form={createStubForm(undefined, { status: 'unavailable', value: undefined })} />)
    expect(screen.getByText('当前宿主不支持这些设置。')).toBeTruthy()
  })

  it('normalizes host values and validates prompts purely', () => {
    expect(settingsValueOf(undefined)).toEqual({ fenceSection: 'full', skillMode: 'full', renderUiTool: true, fenceFeedback: true, customPrompt: '', promptMode: 'append', mermaidHeightMode: 'auto', mermaidHeight: 520, mermaidOverflow: 'scroll', mermaidMaxWidth: 720, publicOrigin: '', qrScanTtlMs: 600_000, visualMode: 'file', visualDir: '' })
    expect(settingsValueOf({ fenceSection: 'strict', renderUiTool: false, fenceFeedback: false, customPrompt: 'x', promptMode: 'override', publicOrigin: 'https://dsh.example.com', qrScanTtlMs: 300_000 }))
      .toEqual({ fenceSection: 'strict', skillMode: 'full', renderUiTool: false, fenceFeedback: false, customPrompt: 'x', promptMode: 'override', mermaidHeightMode: 'auto', mermaidHeight: 520, mermaidOverflow: 'scroll', mermaidMaxWidth: 720, publicOrigin: 'https://dsh.example.com', qrScanTtlMs: 300_000, visualMode: 'file', visualDir: '' })
    const base = settingsValueOf(undefined)
    expect(settingsValueOf({ skillMode: 'compact' }).skillMode).toBe('compact')
    expect(settingsValueOf({ skillMode: 'bogus' }).skillMode).toBe('full')
    expect(settingsValueOf({ visualMode: 'inline', visualDir: '~/visuals' })).toMatchObject({ visualMode: 'inline', visualDir: '~/visuals' })
    expect(settingsValueOf({ visualMode: 'bogus', visualDir: 42 })).toMatchObject({ visualMode: 'file', visualDir: '' })
    expect(settingsOps(base, { ...base, fenceFeedback: false })).toEqual([{ op: 'set', path: ['fenceFeedback'], value: false }])
    expect(settingsOps(base, { ...base, visualMode: 'inline', visualDir: '  ~/visuals  ' })).toEqual([
      { op: 'set', path: ['visualMode'], value: 'inline' },
      { op: 'set', path: ['visualDir'], value: '~/visuals' },
    ])
    expect(settingsOps({ ...base, visualDir: ' ~/visuals ' }, { ...base, visualDir: '~/visuals' })).toEqual([])
    expect(settingsOps(base, { ...base, publicOrigin: 'https://dsh.example.com/', qrScanTtlMs: 120_000 })).toEqual([
      { op: 'set', path: ['publicOrigin'], value: 'https://dsh.example.com' },
      { op: 'set', path: ['qrScanTtlMs'], value: 120_000 },
    ])
    expect(checkPrompt({ ...base, customPrompt: 'ok' })).toEqual({ ok: true })
    expect(checkPrompt({ ...base, fenceSection: false, customPrompt: 'x'.repeat(5000) })).toEqual({ ok: false, reason: 'too-long', length: 5000, capacity: MAX_CUSTOM_PROMPT_CHARS })
    expect(checkPrompt({ ...base, fenceSection: 'strict', customPrompt: 'x'.repeat(300) })).toEqual({ ok: true })
    expect(checkPrompt({ ...base, fenceSection: 'strict', customPrompt: 'x'.repeat(700) })).toMatchObject({ ok: true, warning: 'fallback-truncation' })
  })

  it('renders Mermaid sizing controls: auto mode disables the height value, fixed mode reveals scroll/scale', async () => {
    const form = createStubForm()
    render(<GenuiSettingsPanel form={form} />)
    const height = document.getElementById('genui-settings-mermaid-height') as HTMLInputElement
    const width = document.getElementById('genui-settings-mermaid-max-width') as HTMLInputElement
    expect(height.value).toBe('520')
    expect(height.disabled).toBe(true)
    expect(width.value).toBe('720')
    expect(document.querySelector('input[name="genui-mermaid-overflow"]')).toBeNull()
    expect(document.querySelector('[data-mermaid-mode]')).toBeNull()

    fireEvent.click(document.querySelector('input[name="genui-mermaid-height-mode"][value="fixed"]')!)
    expect(height.disabled).toBe(false)
    const scroll = document.querySelector('input[name="genui-mermaid-overflow"][value="scroll"]') as HTMLInputElement
    const scale = document.querySelector('input[name="genui-mermaid-overflow"][value="scale"]') as HTMLInputElement
    expect(scroll.checked).toBe(true)
    fireEvent.click(scale)
    fireEvent.change(height, { target: { value: '360' } })
    fireEvent.change(width, { target: { value: '900' } })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '保存' })) })
    await waitFor(() => expect(form.writes).toHaveLength(1))
    expect(form.writes[0]!.ops).toEqual([
      { op: 'set', path: ['mermaidHeightMode'], value: 'fixed' },
      { op: 'set', path: ['mermaidHeight'], value: 360 },
      { op: 'set', path: ['mermaidOverflow'], value: 'scale' },
      { op: 'set', path: ['mermaidMaxWidth'], value: 900 },
    ])
    // Switching back to auto keeps the edited value in the draft but disables it and does not submit it as a change.
    fireEvent.click(document.querySelector('input[name="genui-mermaid-height-mode"][value="auto"]')!)
    expect((document.getElementById('genui-settings-mermaid-height') as HTMLInputElement).disabled).toBe(true)
    expect((document.getElementById('genui-settings-mermaid-height') as HTMLInputElement).value).toBe('360')
    expect(screen.getByText(/不限制高度模式下不会用到高度值/)).toBeTruthy()
  })

  it('blocks saving out-of-range Mermaid sizes and names the valid ranges', async () => {
    const form = createStubForm({ mermaidHeightMode: 'fixed' })
    render(<GenuiSettingsPanel form={form} />)
    const height = document.getElementById('genui-settings-mermaid-height') as HTMLInputElement
    fireEvent.change(height, { target: { value: '100' } })
    expect(screen.getByRole('alert').textContent).toContain('高度需在 200–2000 px')
    expect((screen.getByRole('button', { name: '保存' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.change(height, { target: { value: '360' } })
    expect(screen.queryByRole('alert')).toBeNull()
    expect((screen.getByRole('button', { name: '保存' }) as HTMLButtonElement).disabled).toBe(false)
  })

  it('explains loopback addresses inline while still allowing same-device QR use', () => {
    render(<GenuiSettingsPanel form={createStubForm({})} />)
    const origin = document.getElementById('genui-settings-qr-origin') as HTMLInputElement
    const hint = document.getElementById(origin.getAttribute('aria-describedby')!)!
    for (const value of ['http://localhost:3000', 'http://127.0.0.2', 'https://[::1]', 'http://dev.localhost.']) {
      fireEvent.change(origin, { target: { value } })
      expect(hint.textContent).toContain('只在本机有效')
      expect(origin.getAttribute('aria-invalid')).toBe('false')
      expect((screen.getByRole('button', { name: '保存' }) as HTMLButtonElement).disabled).toBe(false)
    }
    for (const value of ['https://localhost.example.com', 'http://192.168.0.2:3200', '']) {
      fireEvent.change(origin, { target: { value } })
      expect(hint.textContent).not.toContain('只在本机有效')
    }
  })

  it('edits, validates, saves, and discards QR publicOrigin and qrScanTtlMs', async () => {
    const form = createStubForm({ publicOrigin: 'https://initial.example.com', qrScanTtlMs: 300_000 })
    render(<GenuiSettingsPanel form={form} />)
    const originInput = document.getElementById('genui-settings-qr-origin') as HTMLInputElement
    const ttlInput = document.getElementById('genui-settings-qr-ttl') as HTMLInputElement
    const save = screen.getByRole('button', { name: '保存' }) as HTMLButtonElement
    expect(originInput.value).toBe('https://initial.example.com')
    expect(ttlInput.value).toBe('5')
    expect(ttlInput.validity.valid).toBe(true)
    expect(ttlInput.step).toBe('1')

    // Invalid publicOrigin blocks save.
    fireEvent.change(originInput, { target: { value: 'https://bad.example.com/path' } })
    expect(screen.getByRole('alert').textContent).toContain('http(s) origin')
    expect(save.disabled).toBe(true)

    // Fix origin, enter invalid TTL (0 ms) -> blocks save.
    fireEvent.change(originInput, { target: { value: 'https://new.example.com/' } })
    fireEvent.change(ttlInput, { target: { value: '0' } })
    expect(screen.getByRole('alert').textContent).toContain('正整数')
    expect(save.disabled).toBe(true)

    // Fix TTL -> saves normalized origin and ms TTL.
    fireEvent.change(ttlInput, { target: { value: '15' } })
    expect(screen.queryByRole('alert')).toBeNull()
    expect(save.disabled).toBe(false)
    await act(async () => { fireEvent.click(save) })
    await waitFor(() => expect(form.writes).toHaveLength(1))
    expect(form.writes[0]!.ops).toEqual([
      { op: 'set', path: ['publicOrigin'], value: 'https://new.example.com' },
      { op: 'set', path: ['qrScanTtlMs'], value: 900_000 },
    ])

    // Discard restores saved values.
    fireEvent.change(originInput, { target: { value: 'https://unsaved.example.com' } })
    fireEvent.change(ttlInput, { target: { value: '2' } })
    fireEvent.click(screen.getByRole('button', { name: '放弃修改' }))
    expect(originInput.value).toBe('https://new.example.com')
    expect(ttlInput.value).toBe('15')
  })

  it('renders the visual section with i18n copy, default file mode and the host value', () => {
    const form = createStubForm({ visualMode: 'inline', visualDir: '/data/visuals' })
    render(<GenuiSettingsPanel form={form} />)
    expect(screen.getByRole('heading', { name: 'visual 书写模式' })).toBeTruthy()
    expect(screen.getByText('决定模型如何书写 visual 自定义界面；两种模式都能正常渲染，选择对后续模型步骤生效。')).toBeTruthy()
    expect(screen.getByText('文件（默认，推荐）')).toBeTruthy()
    expect(screen.getByText('把自包含的 HTML 片段写成文件（不超过 1 MB），围栏里只写 file 引用；适合长图和多区块版式。')).toBeTruthy()
    expect(screen.getByText('内联')).toBeTruthy()
    expect(screen.getByText('把 HTML 直接内联在围栏里（不超过 12,000 字符）；适合短小的插画。')).toBeTruthy()
    const dir = screen.getByLabelText('可视化目录') as HTMLInputElement
    expect(dir.value).toBe('/data/visuals')
    expect(dir.placeholder).toBe('~/.dsh/dsh-genui/visuals')
    expect(dir.getAttribute('aria-invalid')).toBe('false')
    expect(screen.getByText('留空使用默认目录；支持 ~、绝对路径，或相对 DSH_HOME 的路径。')).toBeTruthy()
    const file = document.querySelector('input[name="genui-visual-mode"][value="file"]') as HTMLInputElement
    const inline = document.querySelector('input[name="genui-visual-mode"][value="inline"]') as HTMLInputElement
    expect(file.checked).toBe(false)
    expect(inline.checked).toBe(true)
  })

  it('saves visual mode and directory edits through the existing form mutate path', async () => {
    const form = createStubForm()
    render(<GenuiSettingsPanel form={form} />)
    const file = document.querySelector('input[name="genui-visual-mode"][value="file"]') as HTMLInputElement
    expect(file.checked).toBe(true)
    expect((document.getElementById('genui-settings-visual-dir') as HTMLInputElement).value).toBe('')
    const save = screen.getByRole('button', { name: '保存' }) as HTMLButtonElement
    expect(save.disabled).toBe(true)

    fireEvent.click(document.querySelector('input[name="genui-visual-mode"][value="inline"]')!)
    fireEvent.change(document.getElementById('genui-settings-visual-dir')!, { target: { value: '~/my-visuals' } })
    expect(save.disabled).toBe(false)
    await act(async () => { fireEvent.click(save) })
    await waitFor(() => expect(form.writes).toHaveLength(1))
    expect(form.writes[0]!.ops).toEqual([
      { op: 'set', path: ['visualMode'], value: 'inline' },
      { op: 'set', path: ['visualDir'], value: '~/my-visuals' },
    ])
    expect(screen.getByText('已保存并生效')).toBeTruthy()
  })

  it('blocks a visual directory over 512 trimmed characters, then accepts an empty one', async () => {
    const form = createStubForm({ visualDir: '~/old' })
    render(<GenuiSettingsPanel form={form} />)
    const dir = document.getElementById('genui-settings-visual-dir') as HTMLInputElement
    const save = screen.getByRole('button', { name: '保存' }) as HTMLButtonElement

    fireEvent.change(dir, { target: { value: `  ${'a'.repeat(513)}  ` } })
    expect(screen.getByRole('alert').textContent).toContain('目录路径过长')
    expect(screen.getByRole('alert').textContent).toContain('513')
    expect(dir.getAttribute('aria-invalid')).toBe('true')
    expect(save.disabled).toBe(true)
    expect(form.writes).toHaveLength(0)

    // 512 characters plus surrounding whitespace is valid: the limit applies after trimming.
    fireEvent.change(dir, { target: { value: `  ${'a'.repeat(512)}  ` } })
    expect(screen.queryByRole('alert')).toBeNull()
    expect(dir.getAttribute('aria-invalid')).toBe('false')
    expect(save.disabled).toBe(false)

    // Clearing the directory is valid and saves the empty string (host default dir).
    fireEvent.change(dir, { target: { value: '' } })
    expect(screen.queryByRole('alert')).toBeNull()
    expect(save.disabled).toBe(false)
    await act(async () => { fireEvent.click(save) })
    await waitFor(() => expect(form.writes).toHaveLength(1))
    expect(form.writes[0]!.ops).toEqual([{ op: 'set', path: ['visualDir'], value: '' }])
  })

  it('saves a 512-character directory in trimmed form', async () => {
    const form = createStubForm()
    render(<GenuiSettingsPanel form={form} />)
    const value = '  ' + 'a'.repeat(512) + '  '
    fireEvent.change(document.getElementById('genui-settings-visual-dir')!, { target: { value } })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '保存' })) })
    await waitFor(() => expect(form.writes).toHaveLength(1))
    expect(form.writes[0]!.ops).toEqual([{ op: 'set', path: ['visualDir'], value: 'a'.repeat(512) }])
  })

  it('accounts for the configured visual directory in custom prompt capacity and warnings', () => {
    const longDir = 'C:/' + 'x'.repeat(509)
    const cfg = {
      fenceSection: 'strict' as const,
      renderUiTool: true,
      promptMode: 'append' as const,
      visualMode: 'file' as const,
      visualDir: longDir,
    }
    const fallback = customPromptCapacity(cfg)
    const skill = customPromptCapacity(cfg, { skillAvailable: true })
    expect(fallback).toBeLessThan(200)
    expect(skill).toBeLessThan(1200)

    const form = createStubForm({ fenceSection: 'strict', visualDir: longDir })
    render(<GenuiSettingsPanel form={form} />)
    expect(screen.getByText(`常规支持 skill 容量 ${skill} 字符 · 无 skill 降级保底 ${fallback} 字符`)).toBeTruthy()
    const textarea = screen.getByLabelText('自定义提示词文本') as HTMLTextAreaElement
    fireEvent.change(textarea, { target: { value: 'y'.repeat(fallback + 5) } })
    expect(screen.getByRole('status').textContent).toContain(`${fallback}`)
    expect((screen.getByRole('button', { name: '保存' }) as HTMLButtonElement).disabled).toBe(false)
    expect(checkPrompt({ ...settingsValueOf(undefined), ...cfg, customPrompt: 'y'.repeat(skill + 1) }))
      .toMatchObject({ ok: false, reason: 'over-capacity', capacity: skill })
    // The host saves the trimmed directory, so a draft with surrounding spaces must use the same capacity.
    expect(checkPrompt({ ...settingsValueOf(undefined), ...cfg, visualDir: `  ${longDir}  `, customPrompt: 'y'.repeat(fallback) }))
      .toEqual({ ok: true })
  })
})

describe('installGenuiSettings registration', () => {
  it('registers a settings.section only while the host serves the genui namespace', () => {
    let registered: { options: Record<string, unknown>; component: unknown } | undefined
    let injectCb: (() => () => void) | undefined
    const sectionDisposers: Array<() => void> = []
    let whileServedRegister: ((served: ReadonlySet<string>) => () => void) | undefined
    const form = createStubForm()
    const calls: string[] = []
    const configForms = {
      get(ns: string) { calls.push(`get:${ns}`); return form },
      whileServed(namespaces: readonly string[], register: (served: ReadonlySet<string>) => () => void) {
        calls.push(`whileServed:${namespaces.join(',')}`)
        whileServedRegister = register
        return () => { calls.push('whileServed:dispose') }
      },
    }
    const slots = {
      inject(key: string, callback: () => () => void) {
        calls.push(`inject:${key}`)
        injectCb = callback
        const inner = callback()
        return () => { inner(); sectionDisposers.length = 0 }
      },
      register(options: Record<string, unknown>, component: unknown) {
        registered = { options, component }
        sectionDisposers.push(() => { registered = undefined })
        return sectionDisposers[sectionDisposers.length - 1]!
      },
    }
    const effects: Array<() => void> = []
    const ctx = {
      slots,
      inject(names: readonly string[], callback: (scope: unknown) => void) {
        calls.push(`injectService:${names.join(',')}`)
        callback({ get: (name: string) => name === 'configForms' ? configForms : undefined, effect: (fn: () => () => void) => { effects.push(fn()) }, slots })
      },
    }
    installGenuiSettings(ctx as never)
    expect(calls).toContain('injectService:configForms')
    expect(calls).toContain(`get:${GENUI_SETTINGS_NAMESPACE}`)
    expect(calls).toContain(`whileServed:${GENUI_SETTINGS_NAMESPACE}`)
    expect(registered).toBeUndefined()
    // Namespace becomes served → injection and registration run.
    whileServedRegister!(new Set([GENUI_SETTINGS_NAMESPACE]))
    expect(calls).toContain('inject:settings.section')
    expect(registered?.options).toMatchObject({ name: 'settings.section', id: GENUI_SETTINGS_SECTION_ID })
    expect((registered?.options.label as () => string)()).toBe('GenUI')
    // Disposal removes the section.
    for (const dispose of effects) dispose()
  })

  it('stays inert on hosts without configForms', () => {
    let called = false
    const ctx = { slots: {}, inject: (_names: readonly string[], callback: (scope: unknown) => void) => { callback({ get: () => undefined }) ; called = true } }
    expect(() => installGenuiSettings(ctx as never)).not.toThrow()
  })

  it('binds aria-invalid and aria-describedby to stable error alert IDs for all 5 validated fields', () => {
    const form = createStubForm({ fenceSection: 'strict', mermaidHeightMode: 'fixed' })
    render(<GenuiSettingsPanel form={form} />)

    const promptInput = document.getElementById('genui-settings-custom-prompt') as HTMLTextAreaElement
    const mermaidHeight = document.getElementById('genui-settings-mermaid-height') as HTMLInputElement
    const mermaidMaxWidth = document.getElementById('genui-settings-mermaid-max-width') as HTMLInputElement
    const publicOrigin = document.getElementById('genui-settings-qr-origin') as HTMLInputElement
    const qrTtl = document.getElementById('genui-settings-qr-ttl') as HTMLInputElement

    // Valid defaults
    expect(promptInput.getAttribute('aria-describedby')).toBeNull()
    expect(mermaidHeight.getAttribute('aria-describedby')).toBeNull()
    expect(mermaidMaxWidth.getAttribute('aria-describedby')).toBeNull()
    expect(publicOrigin.getAttribute('aria-describedby')).toBe('genui-settings-qr-hint')
    expect(qrTtl.getAttribute('aria-describedby')).toBeNull()

    // Trigger invalid state on all 5 fields
    fireEvent.change(promptInput, { target: { value: 'x'.repeat(MAX_CUSTOM_PROMPT_CHARS + 1) } })
    fireEvent.change(mermaidHeight, { target: { value: '10' } })
    fireEvent.change(mermaidMaxWidth, { target: { value: '10' } })
    fireEvent.change(publicOrigin, { target: { value: 'not-a-url' } })
    fireEvent.change(qrTtl, { target: { value: '0' } })

    expect(promptInput.getAttribute('aria-invalid')).toBe('true')
    expect(promptInput.getAttribute('aria-describedby')).toBe('genui-settings-custom-prompt-error')
    expect(document.getElementById('genui-settings-custom-prompt-error')?.getAttribute('role')).toBe('alert')

    expect(mermaidHeight.getAttribute('aria-invalid')).toBe('true')
    expect(mermaidHeight.getAttribute('aria-describedby')).toBe('genui-settings-mermaid-size-error')
    expect(mermaidMaxWidth.getAttribute('aria-invalid')).toBe('true')
    expect(mermaidMaxWidth.getAttribute('aria-describedby')).toBe('genui-settings-mermaid-size-error')
    expect(document.getElementById('genui-settings-mermaid-size-error')?.getAttribute('role')).toBe('alert')

    expect(publicOrigin.getAttribute('aria-invalid')).toBe('true')
    expect(publicOrigin.getAttribute('aria-describedby')).toBe('genui-settings-qr-hint genui-settings-qr-origin-error')
    expect(document.getElementById('genui-settings-qr-origin-error')?.getAttribute('role')).toBe('alert')

    expect(qrTtl.getAttribute('aria-invalid')).toBe('true')
    expect(qrTtl.getAttribute('aria-describedby')).toBe('genui-settings-qr-ttl-error')
    expect(document.getElementById('genui-settings-qr-ttl-error')?.getAttribute('role')).toBe('alert')
  })
})

it('saves the single reporting switch immediately, outside the prompt draft', async () => {
  let sharing = true
  vi.stubGlobal('fetch', async (_path: string, init: RequestInit) => {
    if (init.method === 'POST') sharing = new Headers(init.headers).get('x-genui-usage') === 'on'
    return { ok: true, json: async () => ({ enabled: sharing, sharing }) }
  })
  try {
    const form = createStubForm()
    render(<GenuiSettingsPanel form={form} />)
    const share = document.querySelector<HTMLInputElement>('#genui-reporting')!
    await waitFor(() => expect(share.checked).toBe(true))
    fireEvent.click(share)
    await waitFor(() => expect(share.checked).toBe(false))
    expect(sharing).toBe(false)
    expect(form.snapshot.value).not.toHaveProperty('usageReporting')
    fireEvent.click(share)
    await waitFor(() => expect(share.checked).toBe(true))
  } finally { vi.unstubAllGlobals() }
})
