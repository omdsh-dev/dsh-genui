import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const pause = ms => new Promise(resolve => setTimeout(resolve, ms))

/** CDP waits for the fixture rather than Chromium's dump-dom load heuristic.
 * Vite modules (and optional host tokens) finish asynchronously after load. */
export async function renderChromiumFixture(browser, url, screenshot, width = 1100, height = 1300) {
  const profile = await mkdtemp(join(tmpdir(), 'genui-fixture-chrome-'))
  const process = spawn(browser, [
    '--headless=new', '--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu',
    '--disable-background-networking', '--disable-extensions', '--disable-sync', '--no-first-run',
    `--user-data-dir=${profile}`, '--remote-debugging-port=0', 'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe'] })
  let stderr = ''
  process.stderr.on('data', chunk => { stderr += chunk })
  let socket
  try {
    let port
    for (let i = 0; i < 100; i++) {
      try { port = (await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split('\n')[0]; break } catch { await pause(100) }
    }
    assert.ok(port, `Chromium CDP did not start: ${stderr}`)
    const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()
    socket = new WebSocket(targets.find(target => target.type === 'page').webSocketDebuggerUrl)
    await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject })
    let next = 0
    const pending = new Map()
    socket.onmessage = event => {
      const message = JSON.parse(event.data)
      if (message.id) pending.get(message.id)?.(message)
    }
    const command = (method, params = {}) => new Promise((resolve, reject) => {
      const id = ++next
      const timer = setTimeout(() => { pending.delete(id); reject(new Error(`CDP timeout: ${method}`)) }, 10000)
      pending.set(id, message => {
        clearTimeout(timer)
        pending.delete(id)
        if (message.error) reject(new Error(JSON.stringify(message.error)))
        else resolve(message.result)
      })
      socket.send(JSON.stringify({ id, method, params }))
    })
    const evaluate = async expression => (await command('Runtime.evaluate', { expression, returnByValue: true })).result.value
    await command('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
    await command('Page.navigate', { url })
    let ready = false
    for (let i = 0; i < 300; i++) {
      ready = await evaluate("Boolean(document.getElementById('results') && document.getElementById('results').textContent !== 'pending')")
      if (ready) break
      const error = await evaluate("document.getElementById('browser-errors')?.textContent")
      assert.ok(!error, `Browser fixture error: ${error}`)
      await pause(100)
    }
    assert.ok(ready, `Browser fixture did not finish: ${stderr}`)
    await command('Runtime.evaluate', { expression: 'document.fonts.ready', awaitPromise: true })
    await command('Runtime.evaluate', {
      expression: 'Promise.all(document.getAnimations().filter(a => Number.isFinite(a.effect.getComputedTiming().endTime)).map(a => a.finished.catch(() => {})))',
      awaitPromise: true,
    })
    const shot = await command('Page.captureScreenshot', { captureBeyondViewport: true })
    await writeFile(screenshot, Buffer.from(shot.data, 'base64'))
    return { stdout: await evaluate('document.documentElement.outerHTML'), stderr }
  } finally {
    socket?.close()
    process.kill('SIGTERM')
    for (let i = 0; i < 30 && process.exitCode === null && process.signalCode === null; i++) await pause(100)
    if (process.exitCode === null && process.signalCode === null) process.kill('SIGKILL')
    await rm(profile, { recursive: true, force: true, maxRetries: 4 })
  }
}
