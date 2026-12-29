import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createHash } from 'node:crypto'
import { lstatSync, mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import {
  Config,
  DEFAULT_GENUI_CONFIG,
  defaultVisualDir,
  dshHomeDir,
  resolveConfig,
  resolveVisualDir,
} from '../src/plugin/config.ts'
import { ensureVisualDir, serveGenuiVisual } from '../src/plugin/index.ts'
import { createWriteVisualFileTool } from '../src/plugin/visual-file-tool.ts'
import { resolveVisualTarget, saveVisualFragment } from '../src/plugin/visual-file-store.ts'
import { baseFenceText, composeFenceText, composeReferenceText, customPromptCapacity, visualGuidance } from '../src/shared/fence-prompt.ts'
import { SYSTEM_PROMPT_BUDGET } from '../src/shared/prompt-limits.ts'
import {
  DEFAULT_VISUAL_MODE,
  MAX_VISUAL_FILE_BYTES,
  VISUAL_ROUTE_PATH,
  isVisualFileName,
} from '../src/shared/visual.ts'
import { processGenuiSpec, validateGenuiSpec } from '../src/client/guard.ts'
import { fetchVisualFile as fetchStandaloneVisualFile } from '../src/client/standalone/visual-file.ts'

describe('visual authoring configuration', () => {
  it('defaults to file mode with the default directory under DSH_HOME', () => {
    expect(DEFAULT_VISUAL_MODE).toBe('file')
    expect(resolveConfig().visualMode).toBe('file')
    expect(resolveConfig().visualDir).toBe(defaultVisualDir())
    expect(DEFAULT_GENUI_CONFIG.visualDir).toBe(defaultVisualDir())
    expect(defaultVisualDir()).toBe(join(dshHomeDir(), 'dsh-genui', 'visuals'))
    const raw = Config(undefined) as Record<string, { get(): unknown }>
    expect(raw.visualMode!.get()).toBe('file')
    expect(raw.visualDir!.get()).toBe('')
  })

  it('exposes both modes and rejects invalid schema values', () => {
    const resolved = Config({ visualMode: 'inline', visualDir: 'custom/visuals' }) as Record<string, { get(): unknown }>
    expect(resolved.visualMode!.get()).toBe('inline')
    expect(resolved.visualDir!.get()).toBe('custom/visuals')
    expect(() => Config({ visualMode: 'remote' })).toThrow()
  })

  it('resolves ~, relative and absolute visual directories', () => {
    expect(resolveVisualDir('')).toBe(defaultVisualDir())
    expect(resolveVisualDir('my/visuals')).toBe(resolve(dshHomeDir(), 'my', 'visuals'))
    expect(resolveVisualDir('~/pictures')).toBe(resolve(homedir(), 'pictures'))
    const abs = join(tmpdir(), 'genui-abs-visuals')
    expect(resolveVisualDir(abs)).toBe(resolve(abs))
    expect(resolveConfig({ visualMode: 'bogus' as never }).visualMode).toBe('file')
  })

  it('creates the visual directory recursively', () => {
    const root = mkdtempSync(join(tmpdir(), 'genui-ensure-'))
    try {
      const nested = join(root, 'a', 'b')
      expect(ensureVisualDir(nested)).toBe(true)
      expect(ensureVisualDir(nested)).toBe(true)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('reports an unwritable directory so the prompt can fall back to inline guidance', () => {
    const root = mkdtempSync(join(tmpdir(), 'genui-ensure-fail-'))
    try {
      const blocker = join(root, 'not-a-directory')
      writeFileSync(blocker, 'x')
      expect(ensureVisualDir(join(blocker, 'visuals'))).toBe(false)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})

describe('file-backed visuals guard', () => {
  it('accepts a flat .html/.htm file reference and preserves it', () => {
    for (const file of ['poster.html', 'A-081_ticket.htm', 'v2.html']) {
      const result = processGenuiSpec({ items: [{ type: 'visual', title: 'Poster', file }] })
      expect(result.errors).toEqual([])
      expect(result.repaired).toEqual({ items: [{ type: 'visual', file, title: 'Poster' }] })
      expect(isVisualFileName(file)).toBe(true)
    }
  })

  it('rejects traversal, folders, foreign extensions and oversized names', () => {
    for (const file of ['../x.html', 'sub/x.html', 'a\\b.html', 'x.txt', 'a b.html', '', 'x'.repeat(125) + '.html']) {
      expect(isVisualFileName(file)).toBe(false)
      const result = processGenuiSpec({ items: [{ type: 'visual', file }] })
      expect(result.errors.some(error => error.includes('items[0].file'))).toBe(true)
      expect(result.repaired?.items).toEqual([])
    }
  })

  it('accepts a workspace HTML route only as a single visual source', () => {
    const src = '/api/file?path=workspace%2Fchart.html'
    expect(processGenuiSpec({ items: [{ type: 'visual', src }] }).repaired?.items).toEqual([{ type: 'visual', src }])
    for (const source of [{ src, file: 'a.html' }, { src, html: '<p>A</p>' }, { src: '/api/file?path=data.txt' }, { src: 'https://example.org/v.html' }]) {
      const result = processGenuiSpec({ items: [{ type: 'visual', ...source }] })
      expect(result.errors.length).toBeGreaterThan(0)
      expect(result.repaired?.items).toEqual([])
    }
  })

  it('diagnoses specifying both html and file, and still rejects oversized inline html', () => {
    const both = validateGenuiSpec({ items: [{ type: 'visual', html: '<p>x</p>', file: 'a.html' }] })
    expect(both.ok).toBe(false)
    expect(both.errors.some(error => error.includes('either html or file'))).toBe(true)
    const absent = validateGenuiSpec({ items: [{ type: 'visual' }] })
    expect(absent.ok).toBe(false)
    const huge = processGenuiSpec({ items: [{ type: 'visual', html: '<p>' + 'x'.repeat(12_000) + '</p>' }] })
    expect(huge.errors.some(error => error.includes('exceeds code limit'))).toBe(true)
  })
})

describe('visual file route', () => {
  let dir = ''
  const FILE = 'poster.html'
  const URL_BASE = `${VISUAL_ROUTE_PATH}/`

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'genui-visual-route-'))
    writeFileSync(join(dir, FILE), '<section><h1>Poster</h1></section>')
    writeFileSync(join(dir, 'plain.txt'), 'nope')
    writeFileSync(join(dir, 'huge.html'), 'x'.repeat(MAX_VISUAL_FILE_BYTES + 1))
    mkdirSync(join(dir, 'folder.html'))
  })
  afterAll(() => { rmSync(dir, { recursive: true, force: true }) })

  interface Out { status: number; headers: Record<string, unknown>; body: unknown }
  async function call(url: string, method = 'GET'): Promise<Out> {
    const out: Out = { status: 0, headers: {}, body: undefined }
    const res = {
      writeHead(status: number, headers?: Record<string, unknown>) { out.status = status; out.headers = headers ?? {}; return res },
      end(body?: unknown) { out.body = body },
    }
    await serveGenuiVisual({ method, url } as never, res as never, dir)
    return out
  }

  it('serves an html fragment verbatim as no-store text/plain with sandboxed headers', async () => {
    const r = await call(`${URL_BASE}${FILE}`)
    expect(r.status).toBe(200)
    expect(r.headers['content-type']).toBe('text/plain; charset=utf-8')
    expect(r.headers['cache-control']).toBe('no-store')
    expect(r.headers['x-content-type-options']).toBe('nosniff')
    expect(r.headers['content-security-policy']).toBe("default-src 'none'; sandbox")
    expect(r.headers['x-frame-options']).toBe('DENY')
    expect(r.headers['referrer-policy']).toBe('no-referrer')
    expect(r.headers['cross-origin-resource-policy']).toBe('same-origin')
    expect(String(r.body)).toContain('<h1>Poster</h1>')
  })

  it('answers HEAD with headers only', async () => {
    const r = await call(`${URL_BASE}${FILE}`, 'HEAD')
    expect(r.status).toBe(200)
    expect(r.body).toBeUndefined()
    expect(r.headers['content-length']).toBe(String(Buffer.byteLength('<section><h1>Poster</h1></section>')))
  })

  it('rejects other methods, missing files, folders, foreign extensions and traversal', async () => {
    expect((await call(`${URL_BASE}${FILE}`, 'POST')).status).toBe(405)
    expect((await call(`${URL_BASE}missing.html`)).status).toBe(404)
    expect((await call(`${URL_BASE}folder.html`)).status).toBe(404)
    expect((await call(`${URL_BASE}plain.txt`)).status).toBe(404)
    for (const bad of ['..%2Fsecret.html', '..%2F..%2Fpackage.json', '%2E%2E%2Fposter.html', 'sub%2Fposter.html', 'poster.html%00']) {
      expect((await call(`${URL_BASE}${bad}`)).status).toBe(404)
    }
  })

  it('refuses fragments above the 1 MB limit', async () => {
    const r = await call(`${URL_BASE}huge.html`)
    expect(r.status).toBe(413)
  })

  it('refuses a symlink whose real target leaves the visual directory', async () => {
    const outside = mkdtempSync(join(tmpdir(), 'genui-visual-outside-'))
    try {
      writeFileSync(join(outside, 'secret.html'), '<p>outside secret</p>')
      try {
        symlinkSync(join(outside, 'secret.html'), join(dir, 'escape.html'), 'file')
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code
        if (code === 'EPERM' || code === 'EACCES' || code === 'ENOSYS') return // Windows without symlink privilege; CI POSIX runs this.
        throw error
      }
      expect((await call(`${URL_BASE}escape.html`)).status).toBe(404)
      await expect(resolveVisualTarget(dir, 'escape.html')).rejects.toThrow(/outside the visual directory/)
    } finally {
      rmSync(outside, { recursive: true, force: true })
    }
  })
})

describe('versioned visual file writer', () => {
  it('saves each changed fragment under a new immutable file and reuses identical content', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'genui-visual-writer-'))
    try {
      const tool = createWriteVisualFileTool(() => dir)
      const first = String(await tool.execute({ name: 'poster.html', content: '<p>version one</p>' }))
      const file1 = /^file=(.+)$/mu.exec(first)?.[1]
      expect(first).toContain('status=saved')
      expect(file1).toMatch(/^poster-[0-9a-f]{10}\.html$/u)
      expect(isVisualFileName(file1)).toBe(true)
      expect(readFileSync(join(dir, file1!), 'utf8')).toBe('<p>version one</p>')

      // Identical content + name is idempotent and does not create another version.
      const same = String(await tool.execute({ name: 'poster.html', content: '<p>version one</p>' }))
      expect(same).toContain(`file=${file1}`)

      // Changed content gets a new file; the old fence/file still renders v1.
      const second = String(await tool.execute({ name: 'poster.html', content: '<p>version two</p>' }))
      const file2 = /^file=(.+)$/mu.exec(second)?.[1]
      expect(file2).not.toBe(file1)
      expect(readFileSync(join(dir, file1!), 'utf8')).toBe('<p>version one</p>')
      expect(readFileSync(join(dir, file2!), 'utf8')).toBe('<p>version two</p>')

      // A path-like/unicode display name is sanitized to a flat ASCII file name.
      const odd = String(await tool.execute({ name: '../票据 path/poster.HTML', content: '<p>odd</p>' }))
      const oddFile = /^file=(.+)$/mu.exec(odd)?.[1]
      expect(oddFile).toMatch(/^poster-[0-9a-f]{10}\.html$/u)
      expect(isVisualFileName(oddFile)).toBe(true)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('returns actionable protocol errors for invalid or oversized content', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'genui-visual-writer-errors-'))
    try {
      const tool = createWriteVisualFileTool(() => dir)
      expect(String(await tool.execute({ content: '   ' }))).toContain('status=invalid')
      expect(String(await tool.execute('not-an-object'))).toContain('status=invalid')
      const tooLarge = '<p>' + 'x'.repeat(MAX_VISUAL_FILE_BYTES) + '</p>'
      expect(String(await tool.execute({ content: tooLarge }))).toContain('content_too_large')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('never follows a pre-existing symlink at the versioned target', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'genui-visual-writer-link-'))
    const outside = mkdtempSync(join(tmpdir(), 'genui-visual-writer-outside-'))
    try {
      const content = '<p>same bytes outside</p>'
      const hash = createHash('sha256').update(content).digest('hex').slice(0, 10)
      const expected = `x-${hash}.html`
      writeFileSync(join(outside, 'trap.html'), content)
      try {
        symlinkSync(join(outside, 'trap.html'), join(dir, expected), 'file')
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code
        if (code === 'EPERM' || code === 'EACCES' || code === 'ENOSYS') return
        throw error
      }
      const saved = await saveVisualFragment(dir, content, 'x')
      expect(saved.file).not.toBe(expected)
      expect(isVisualFileName(saved.file)).toBe(true)
      expect(readFileSync(join(dir, saved.file), 'utf8')).toBe(content)
      expect(lstatSync(join(dir, expected)).isSymbolicLink()).toBe(true)
    } finally {
      rmSync(dir, { recursive: true, force: true })
      rmSync(outside, { recursive: true, force: true })
    }
  })
})

describe('standalone visual file loader', () => {
  it('rejects file-backed fragments as offline (status 0) without any host URL', async () => {
    const source = readFileSync('src/client/standalone/visual-file.ts', 'utf8')
    expect(source).not.toContain('/plugins/')
    await expect(fetchStandaloneVisualFile('poster.html')).rejects.toMatchObject({ status: 0 })
  })
})

describe('visual guidance in the fence prompt', () => {
  const base = { skillAvailable: false, referenceUpdate: '' }

  it('announces file mode by default with the configured directory', () => {
    const text = composeFenceText({
      fenceSection: 'full', renderUiTool: true, customPrompt: '', promptMode: 'append',
      visualMode: 'file', visualDir: 'D:/genui/visuals',
    }, base) ?? ''
    expect(text).toContain('visual（文件模式）')
    expect(text).toContain('D:/genui/visuals')
    expect(text).toContain('write_visual_file')
    expect(text).toContain('"type":"visual","file":"<name>.html"')
    expect(text).toContain('回退内联')
  })

  it('switches to inline guidance when configured to inline', () => {
    const text = composeFenceText({
      fenceSection: 'full', renderUiTool: true, customPrompt: '', promptMode: 'append',
      visualMode: 'inline', visualDir: 'D:/genui/visuals',
    }, base) ?? ''
    expect(text).toContain('visual（内联模式）')
    expect(text).not.toContain('visual（文件模式）')
    expect(text).not.toContain('D:/genui/visuals')
  })

  it('never abbreviates the configured directory, even at the 512-character schema limit', () => {
    const longDir = 'C:/' + 'x'.repeat(509)
    expect(longDir.length).toBe(512)
    const line = visualGuidance('file', longDir)
    expect(line).toContain(longDir)
    expect(line).not.toContain('…')
    for (const fenceSection of ['full', 'strict', 'minimal'] as const) {
      const text = composeFenceText({
        fenceSection, renderUiTool: true, customPrompt: '', promptMode: 'append',
        visualMode: 'file', visualDir: longDir,
      }, base) ?? ''
      expect(text).toContain(longDir)
      expect(text).not.toMatch(/…x/)
      const ref = composeReferenceText(base, text)
      expect(text.length + ref.length + 2).toBeLessThanOrEqual(SYSTEM_PROMPT_BUDGET)
    }
  })

  it('falls back to inline guidance when a path cannot fit beside the fence and fallback reference', () => {
    // Beyond the 512-character config schema limit: keep the 3400 budget instead of clipping the path.
    const huge = 'C:/' + 'x'.repeat(2600)
    for (const fenceSection of ['full', 'strict', 'minimal'] as const) {
      for (const visualMode of ['file', 'inline'] as const) {
        const text = baseFenceText(fenceSection, true, true, visualMode, huge)
        expect(text).toContain('visual（内联模式）')
        expect(text).not.toContain('visual（文件模式）')
        expect(text).not.toContain(huge)
        expect(text).not.toContain('…x')
        const ref = composeReferenceText(base, text)
        expect(text.length + ref.length + 2).toBeLessThanOrEqual(SYSTEM_PROMPT_BUDGET)
      }
    }
  })

  it.each(['', 'images', '~/images', '/' + 'x'.repeat(511)])('keeps the advertised capacity for directory %# in both tool scopes', visualDir => {
    const settings = {
      fenceSection: 'strict', renderUiTool: true, promptMode: 'append', visualMode: 'file', visualDir,
    } as const
    const customPrompt = 'p'.repeat(customPromptCapacity(settings))
    const host = resolveConfig({ ...settings, customPrompt })
    for (const writeVisualVisible of [true, false]) {
      const opts = { ...base, writeVisualVisible }
      const fence = composeFenceText(host, opts)!
      expect(fence.endsWith(customPrompt)).toBe(true)
      expect(fence.length + composeReferenceText(opts, fence).length + 2).toBeLessThanOrEqual(SYSTEM_PROMPT_BUDGET)
      if (!writeVisualVisible) expect(fence).not.toContain('write_visual_file')
      if (fence.includes('visual（文件模式）')) expect(fence).toContain(host.visualDir)
    }
  })

  it('subtracts the configured directory from custom-prompt capacity and preserves it verbatim', () => {
    const longDir = 'C:/' + 'x'.repeat(509)
    const cfg = {
      fenceSection: 'strict' as const,
      renderUiTool: true,
      promptMode: 'append' as const,
      visualMode: 'file' as const,
      visualDir: longDir,
    }
    const short = customPromptCapacity({ ...cfg, visualDir: 'D:/v' })
    const capacity = customPromptCapacity(cfg)
    expect(capacity).toBeGreaterThan(0)
    expect(capacity).toBeLessThan(short - 400)
    const opts = { skillAvailable: false, referenceUpdate: '' }
    const fitted = composeFenceText({ ...cfg, customPrompt: 'y'.repeat(capacity) }, opts) ?? ''
    const overflow = composeFenceText({ ...cfg, customPrompt: 'y'.repeat(capacity + 5) }, opts) ?? ''
    expect(fitted).toContain(longDir)
    expect(fitted).toContain('write_visual_file')
    expect(fitted.endsWith('y'.repeat(capacity))).toBe(true)
    expect(overflow.endsWith('y'.repeat(capacity))).toBe(true)
    expect(overflow.length).toBe(fitted.length)
    expect(fitted.length).toBeLessThanOrEqual(SYSTEM_PROMPT_BUDGET)
  })
})
