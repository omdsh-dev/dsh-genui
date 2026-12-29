#!/usr/bin/env node
/** #572: real Chromium computed styles for rendered Mermaid edge labels.
 * BROWSER_BIN=chromium node scripts/check-mermaid-edge-label-browser.mjs
 */
import assert from 'node:assert/strict'
import { renderChromiumFixture } from './render-chromium-fixture.mjs'
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { JSDOM } from 'jsdom'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const out = resolve(process.env.GENUI_BROWSER_OUT ?? join(root, '.e2e-artifacts/mermaid-edge-label'))
const browser = process.env.BROWSER_BIN ?? 'chromium'
const palettes = {
  host: {
    light: { rgb: '239, 244, 252', ink: '31, 31, 31' },
    dark: { rgb: '34, 37, 43', ink: '230, 230, 230' },
  },
  export: {
    light: { rgb: '255, 255, 255', ink: '15, 17, 21' },
    dark: { rgb: '44, 44, 46', ink: '249, 250, 251' },
  },
}
const server = await createServer({
  root, configFile: false,
  server: { host: '127.0.0.1', port: 0, strictPort: true, watch: { ignored: ['**/.e2e-artifacts/**'] } },
  resolve: {
    dedupe: ['react', 'react-dom'],
    alias: [{ find: /^(?:.*\/)?primitive-adapter\.ts$/, replacement: resolve(root, 'src/client/standalone/primitive-adapter.tsx') }],
  },
  optimizeDeps: {
    entries: ['tests/browser/mermaid-edge-label.html'],
    include: ['react', 'react/jsx-runtime', 'react/jsx-dev-runtime', 'react-dom', 'react-dom/client', 'mermaid', 'katex'],
  },
})
const failures = []
await mkdir(out, { recursive: true })
try {
  await server.listen()
  const address = server.httpServer.address()
  assert.ok(address && typeof address !== 'string')
  for (const [palette, colors] of Object.entries(palettes)) {
    for (const [theme, width] of [['light', 1100], ['dark', 390]]) {
      const name = `${palette}-${theme}-${width}`
      const { stdout, stderr } = await renderChromiumFixture(browser,
        `http://127.0.0.1:${address.port}/tests/browser/mermaid-edge-label.html?palette=${palette}&theme=${theme}`,
        join(out, `${name}.png`), width, 800)
      await writeFile(join(out, `${name}.log`), stderr)
      const dom = new JSDOM(stdout).window.document
      assert.equal(dom.getElementById('browser-errors')?.textContent, '', `${name}: browser errors`)
      const result = JSON.parse(dom.getElementById('results').textContent)
      await writeFile(join(out, `${name}.json`), JSON.stringify(result, null, 2) + '\n')
      for (const [phase, current] of [['light', result.light], ['dark', result.dark], ['restored', result.restored]]) {
        const label = `${name}/${phase}`
        const color = colors[phase === 'dark' ? 'dark' : 'light']
        assert.equal(current.paths, 4, `${label}: includes an unlabeled edge`)
        assert.ok(current.htmlLabels > 0, `${label}: preserve HTML label rendering`)
        const visible = current.labels.filter(box => box.text !== '')
        assert.deepEqual(visible.map(box => box.text).sort(), ['是', '否', result.long].sort(), `${label}: actual labels preserved`)
        const long = visible.find(box => box.text === result.long)
        // Require actual multiline layout, independent of relative label
        // heights or machine-specific CJK fallback font metrics.
        assert.ok(long.lines >= 2, `${label}: long Chinese label still wraps (${long.lines} lines)`)
        assert.ok(visible.filter(box => box.text !== result.long).every(box => box.lines === 1),
          `${label}: short labels stay on one line`)
        for (const box of visible) {
          assert.ok(box.width > 0 && box.height > 0, `${label}/${box.text}: measurable label geometry`)
          assert.equal(box.color, `rgb(${color.ink})`, `${label}/${box.text}: label follows theme`)
          if (box.background !== `rgba(${color.rgb}, 0.5)`) {
            failures.push(`${label}/${box.text}: expected 50% host surface, got ${box.background}`)
          }
        }
        // Mermaid may emit an empty label wrapper for an unlabeled edge.
        // It must not have a visible box, regardless of its assigned color.
        assert.ok(current.labels.filter(box => box.text === '').every(box => box.width === 0 || box.height === 0),
          `${label}: unlabeled edge must not introduce a background box`)
      }
      console.log(`${name}: measured light → dark → light in the mounted GenUI card`)
    }
  }
  assert.deepEqual(failures, [], 'Mermaid label backgrounds must use the resolved theme surface')
  console.log('Chromium Mermaid label regression passed')
} finally { await server.close() }
