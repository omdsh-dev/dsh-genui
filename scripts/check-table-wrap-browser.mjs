#!/usr/bin/env node
/** Actual Chromium layout regression for #382 (`table.wrap`); synthetic data only.
 * Uses the runner's installed Chrome (or BROWSER_BIN), Vite, and the standalone
 * primitive adapter. No DSH instance, model calls, credentials, or new deps.
 * Run: BROWSER_BIN=/usr/bin/google-chrome node scripts/check-table-wrap-browser.mjs
 *
 * The two contracts this pins down:
 *   1. the default data-table voice (#326) is UNCHANGED — nowrap cells, a table
 *      sized to max-content, and horizontal scrolling when it outgrows the
 *      message column;
 *   2. `wrap: true` tracks the container, wraps the cells, and gives every
 *      column a readable floor — i.e. it must not reproduce #326's
 *      column-collapse bug (a short column squeezed to one glyph per line).
 */
import { execFile } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { createServer } from 'vite'
import { renderChromiumFixture } from './render-chromium-fixture.mjs'

const exec = promisify(execFile)
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const out = resolve(root, '.e2e-artifacts/table-wrap')
let server
try {
  await mkdir(out, { recursive: true })
  const candidates = process.env.BROWSER_BIN
    ? [process.env.BROWSER_BIN]
    : [
      'google-chrome',
      'chromium',
      'chromium-browser',
      // Windows runners/users: the browser is normally Edge.
      'msedge',
      'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
      'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    ]
  let browser
  for (const candidate of candidates) {
    try { await exec(candidate, ['--version']); browser = candidate; break } catch { /* try another installed browser */ }
  }
  if (browser === undefined) throw new Error('Install Chrome/Chromium or set BROWSER_BIN to an installed browser executable')
  server = await createServer({
    root, configFile: false,
    server: { host: '127.0.0.1', port: 0, strictPort: true, watch: { ignored: ['**/.e2e-artifacts/**'] } },
    resolve: {
      dedupe: ['react', 'react-dom'],
      alias: [
        { find: /^(?:.*\/)?primitive-adapter\.ts$/, replacement: resolve(root, 'src/client/standalone/primitive-adapter.tsx') },
      ],
    },
    optimizeDeps: {
      entries: ['tests/browser/table-wrap.html'],
      include: ['react', 'react/jsx-runtime', 'react/jsx-dev-runtime', 'react-dom', 'react-dom/client'],
      force: true,
    },
  })
  await server.listen()
  const address = server.httpServer.address()
  if (address === null || typeof address === 'string') throw new Error('Vite did not bind a loopback TCP port')
  const { stdout, stderr } = await renderChromiumFixture(
    browser, `http://127.0.0.1:${address.port}/tests/browser/table-wrap.html`,
    join(out, 'layout.png'), 1200, 1800,
  )
  await writeFile(join(out, 'page.html'), stdout)
  await writeFile(join(out, 'browser.log'), stderr)
  const raw = /<pre id="results">([^<]*)<\/pre>/.exec(stdout)?.[1]
  const browserErrors = /<pre id="browser-errors">([\s\S]*?)<\/pre>/.exec(stdout)?.[1]
  /** 解码 Chromium 输出的 HTML 文本。 */
  const decodeBrowserText = value => value
    .replaceAll('&quot;', '"')
    .replaceAll('&#39;', "'")
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&amp;', '&')
  const errorSummary = browserErrors === undefined ? '' : decodeBrowserText(browserErrors).trim().slice(0, 2000)
  if (raw === undefined || raw === 'pending') {
    const detail = errorSummary === '' ? 'inspect page.html and browser.log' : `Browser errors:\n${errorSummary}`
    throw new Error(`Browser fixture did not finish; ${detail}`)
  }
  if (errorSummary !== '') throw new Error(`Browser reported client errors:\n${errorSummary}`)
  const results = JSON.parse(decodeBrowserText(raw))
  await writeFile(join(out, 'results.json'), JSON.stringify(results, null, 2) + '\n')

  if (results.length !== 10) throw new Error(`Expected 10 browser layout checks, got ${results.length}`)
  const byName = Object.fromEntries(results.map(result => [result.name, result]))
  const failures = []
  /** 记录一条失败的断言，保留完整测量结果方便对照。 */
  const check = (condition, message) => { if (!condition) failures.push(message) }

  const dataNowrap = byName['issue326 data table, nowrap']
  const dataWrap = byName['issue326 data table, wrap']
  const proseNowrap = byName['prose table, nowrap']
  const proseWrap = byName['prose table, wrap']
  for (const [label, result] of Object.entries({ dataNowrap, dataWrap, proseNowrap, proseWrap })) {
    if (result === undefined) failures.push(`missing case: ${label}`)
  }

  if (dataNowrap && dataWrap && proseNowrap && proseWrap) {
    // 1. Explicit `wrap: false` preserves #326's nowrap + horizontal scroll contract.
    check(dataNowrap.cellWhiteSpace === 'nowrap', `wrap:false data table cells must stay nowrap (got ${dataNowrap.cellWhiteSpace})`)
    check(dataNowrap.tableWidth > dataNowrap.wrapWidth, `wrap:false data table must size to max-content and exceed the column (table ${dataNowrap.tableWidth}px, column ${dataNowrap.wrapWidth}px)`)
    check(dataNowrap.overflows, 'wrap:false data table must scroll horizontally, not clip (#326)')

    // 2. Default (omitted `wrap`) tracks the container and wraps prose text while keeping readable column floors.
    check(dataWrap.cellWhiteSpace === 'normal', `default table text cells must wrap (got ${dataWrap.cellWhiteSpace})`)
    check(dataWrap.tableLayout === 'auto', `default table must keep table-layout:auto (got ${dataWrap.tableLayout})`)
    check(!dataWrap.overflows, `default table must fit its column (table ${dataWrap.tableWidth}px, column ${dataWrap.wrapWidth}px)`)
    check(dataWrap.minColWidth >= 80, `default table column floor missing: min column ${dataWrap.minColWidth}px — #326 collapse risk`)

    // 3. Explicit `wrap: false` prose table overflows (proving the opt-out switch works).
    check(proseNowrap.cellWhiteSpace === 'nowrap', `wrap:false prose table cells must stay nowrap (got ${proseNowrap.cellWhiteSpace})`)
    check(proseNowrap.overflows, `wrap:false prose table must overflow at this column width (table ${proseNowrap.tableWidth}px, column ${proseNowrap.wrapWidth}px)`)

    // 4. Default prose table fits, wraps, and keeps the column floor.
    check(proseWrap.cellWhiteSpace === 'normal', `default prose table cells must wrap (got ${proseWrap.cellWhiteSpace})`)
    check(!proseWrap.overflows, `default prose table must fit its column (table ${proseWrap.tableWidth}px, column ${proseWrap.wrapWidth}px)`)
    check(proseWrap.minColWidth >= 80, `default prose table column floor missing: min column ${proseWrap.minColWidth}px — #326 collapse risk`)
    check(proseWrap.rowHeight > proseNowrap.rowHeight, `default prose table must actually wrap (row ${proseWrap.rowHeight}px vs ${proseNowrap.rowHeight}px unwrapped)`)
  }

  for (const name of ['long token, wrap', 'inline code, wrap']) {
    const result = byName[name]
    check(result !== undefined && !result.overflows, `${name} must fit its 400px container`)
  }
  check(byName['inline code, wrap']?.codeWhiteSpace === 'pre-wrap', 'wrapped code must preserve spaces while wrapping')
  check(byName['inline code, wrap']?.codeBackdropFilter === 'none', `wrapped prose inline code must opt out of backdrop-filter (got ${byName['inline code, wrap']?.codeBackdropFilter})`)
  check(byName['inline code, wrap']?.codeBoxDecorationBreak === 'clone', `wrapped prose inline code must clone box decorations per line fragment (got ${byName['inline code, wrap']?.codeBoxDecorationBreak})`)
  const multiline = byName['explicit newlines, wrap']
  const numeric = byName['numeric values, wrap']
  check(numeric?.cellWhiteSpaces.join(',') === 'nowrap,nowrap,pre-line,normal', 'keep dates and amounts intact while preserving explicit breaks and wrapping prose')
  check(numeric?.cellAlignments[1] === 'right' && numeric.cellAlignments[2] === 'right', 'both automatic and declared numeric columns stay right aligned')
  check(multiline?.cellWhiteSpaces.join(',') === 'pre-line,pre-wrap', 'explicit prose and code newlines must keep their whitespace rules')
  check(multiline?.cellText[1] === 'print(1)\n    print(2)', 'copyable code indentation and newlines must survive')
  const narrow = byName['narrow six columns, wrap']
  check(narrow?.overflows && narrow.minColWidth >= 80, 'a narrow six-column table must scroll with readable columns')
  check(byName['nested default table']?.cellWhiteSpace === 'nowrap', 'parent wrapping must not change a nested default table')

  if (failures.length > 0) {
    throw new Error(`Browser table.wrap regression failed:\n${failures.map(line => `- ${line}`).join('\n')}\n\nmeasurements:\n${JSON.stringify(results, null, 2)}`)
  }
  await readFile(join(out, 'layout.png'))
  console.log(`Chromium table.wrap layout check passed: ${results.length} cases`)
} finally {
  await server?.close()
}
