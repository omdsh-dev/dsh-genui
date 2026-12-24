/** Smoke the official packaged macOS Desktop renderer using a keyless replay and an isolated profile. */
import assert from 'node:assert/strict'
import { spawn, execFileSync } from 'node:child_process'
import { copyFile, mkdir, mkdtemp, readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { gallerySmokeEnvironment, prepareGalleryConversation } from './e2e-gallery-host.mjs'

const [app, tarball, sha256, registryRoot, desktopVersionArg] = process.argv.slice(2)
const desktopVersion = desktopVersionArg ?? process.env.DSH_DESKTOP_VERSION ?? '0.2.3-alpha.4'
assert.match(desktopVersion, /^\d+\.\d+\.\d+(?:-(?:alpha|beta|rc)\.\d+)?$/, 'Expected a valid Desktop version')
assert.equal(process.platform, 'darwin')
assert.equal(process.arch, 'arm64')
assert.equal(createHash('sha256').update(await readFile(tarball)).digest('hex'), sha256)
const plist = join(app, 'Contents/Info.plist')
const plistValue = key => execFileSync('/usr/libexec/PlistBuddy', ['-c', `Print :${key}`, plist], { encoding: 'utf8' }).trim()
assert.equal(plistValue('CFBundleShortVersionString'), desktopVersion)
const executable = join(app, 'Contents/MacOS', plistValue('CFBundleExecutable'))
const cli = join(app, 'Contents/Resources/runtime/cli/bin/dsh')
const temp = await mkdtemp(join(process.env.RUNNER_TEMP, 'genui-native-'))
const home = join(temp, 'dsh-home')
const userHome = join(temp, 'user-home')
const profile = join(home, 'profiles/desktop')
await mkdir(userHome, { recursive: true })
const env = { ...gallerySmokeEnvironment(process.env, home), HOME: userHome }
const require = createRequire(join(registryRoot, 'package.json'))
const { chromium } = require('playwright')
const replayPackage = join(registryRoot, 'node_modules/@deepseek-ai/dsh-llm-replay/lib/index.js')
const fixture = await prepareGalleryConversation({
  dshHome: home, compatibility: true,
  publishedHost: { hostVersion: desktopVersion, modules: { replayModule: replayPackage } },
  spec: { items: [
    { type: 'carousel', title: 'Gallery browser cards', items: [
      { type: 'card', title: 'Desktop compatibility', items: [{ type: 'button', label: 'Choose One', action: 'gallery-choose-one' }] },
    ] },
    { type: 'table', columns: ['Result'], rows: [['Exact host replay rendered']] },
    { type: 'schedule', view: 'week', axis: { start: '09:00', end: '18:00' },
      rows: [{ group: 'Monday', items: [{ label: 'Compatibility release slot', start: '09:30', end: '11:00' }] }] },
  ] },
})
const waitFor = async (label, check, timeout = 90000) => {
  const until = Date.now() + timeout
  do {
    const result = await check()
    if (result) return result
    await delay(500)
  } while (Date.now() < until)
  throw new Error(`Timed out: ${label}`)
}
const endpoint = 'http://127.0.0.1:18922'
let appProcess
const start = () => {
  appProcess = spawn(executable, ['--remote-debugging-port=18922', '--remote-debugging-address=127.0.0.1',
    `--user-data-dir=${join(temp, 'electron')}`], { env, cwd: fixture.cwd, stdio: ['ignore', 'ignore', 'inherit'] })
}
const stop = async () => {
  if (!appProcess || appProcess.exitCode !== null || appProcess.signalCode !== null) return
  appProcess.kill('SIGTERM')
  await waitFor('packaged Desktop shutdown', () => appProcess.exitCode !== null || appProcess.signalCode !== null, 20000)
}
let browser
try {
  start()
  await waitFor('first-launch Desktop profile', () => readFile(join(profile, 'package.json')).catch(() => null))
  await waitFor('first-launch renderer', async () => (await fetch(`${endpoint}/json/list`).catch(() => null))?.ok)
  await stop()
  console.log('Installing candidate via the official Desktop CLI')
  execFileSync(cli, ['plugin', '--profile', 'desktop', 'add', tarball], { env, cwd: fixture.cwd, stdio: 'inherit', timeout: 180000 })
  const installed = JSON.parse(await readFile(join(profile, 'node_modules/@changfenhuang/dsh-genui/package.json'), 'utf8'))
  const candidate = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))
  assert.equal(installed.name, candidate.name)
  assert.equal(installed.version, candidate.version)
  await copyFile(fixture.webArgs[1], join(home, 'cordis.patch.yml'))
  start()
  await waitFor('packaged Electron DevTools', async () => (await fetch(`${endpoint}/json/version`).catch(() => null))?.ok)
  browser = await chromium.connectOverCDP(endpoint)
  const pages = () => browser.contexts().flatMap(c => c.pages())
  // Electron preloads the application document offscreen before the Host is
  // assigned. Finding dsh-app://app/ alone does not mean it can service RPCs.
  const welcome = await waitFor('native sign-in choices', async () => {
    for (const candidate of pages()) {
      if (await candidate.locator('#api-key').isVisible().catch(() => false)) return candidate
    }
    return null
  }, 45000)
  await welcome.locator('#api-key').click({ timeout: 10000 })
  await welcome.locator('#skip-key').click({ timeout: 10000 })
  const page = await waitFor('native workspace', async () => pages().find(p => p.url().startsWith('dsh-app://app/')))
  const waitForBoot = async () => {
    await page.waitForFunction(() => Boolean(globalThis.__DSH_BOOT_READY__?.promise), null, { timeout: 45000 })
    await Promise.race([
      page.evaluate(async () => { await globalThis.__DSH_BOOT_READY__.promise }),
      delay(45000, undefined, { ref: false }).then(() => { throw new Error('Desktop boot did not complete') }),
    ])
  }
  const pageErrors = []
  page.on('pageerror', error => pageErrors.push(error.message))
  const dismiss = async () => {
    await waitForBoot()
    const action = page.getByRole('button', { name: /^(继续|Continue|稍后配置|Configure later)$/u })
    if (await action.count() === 1 && await action.isVisible()) await action.click({ timeout: 5000 })
  }
  // Use the Electron renderer's authenticated custom-protocol route, not a
  // detached browser HTTP client or a second dsh web server.
  const desktopPage = new Proxy(page, {
    get(instance, key) {
      if (key === 'request') return { post: async (url, { data }) => {
        const { status, payload } = await page.evaluate(async ({ url, data }) => {
          const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) })
          return { status: res.status, payload: res.ok ? await res.json() : null }
        }, { url, data })
        assert.ok(status >= 200 && status < 300, `Desktop renderer RPC ${new URL(url).pathname} returned HTTP ${status}`)
        return { ok: () => true, status: () => status, json: async () => payload }
      } }
      const value = instance[key]
      return typeof value === 'function' ? value.bind(instance) : value
    },
  })
  await dismiss()
  const root = await fixture.openConversation({ page: desktopPage, dismissCredentialsOverlay: dismiss })
  await root.getByRole('cell', { name: 'Exact host replay rendered', exact: true }).waitFor()
  await root.getByText('Compatibility release slot', { exact: true }).waitFor()
  await fixture.verifyChoose({ page: desktopPage, renderedRoot: root, dismissCredentialsOverlay: dismiss })
  assert.deepEqual(pageErrors, [])
  await page.screenshot({ path: join(dirname(tarball), `desktop-${desktopVersion}.png`) })
  console.log(`PASS official Desktop ${desktopVersion}: packaged plugin, native renderer and real replay action`)
} finally {
  await browser?.close().catch(() => {})
  await stop()
}
