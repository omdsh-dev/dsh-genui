/** Exercise the shipped CLI over loopback, using only disposable SQLite fixtures. */
import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { promisify } from 'node:util'

const cli = 'lib/genui-usage.js'
const token = () => randomBytes(24).toString('hex')
const exec = promisify(execFile)
const today = new Date().toISOString().slice(0, 10)
const headers = key => ({ authorization: 'Bearer ' + key, 'content-type': 'application/json' })

test('authenticated snapshots replace one source, sum across sources and reject unapproved fields', { timeout: 30000 }, async t => {
  const root = mkdtempSync(join(tmpdir(), 'genui-usage-'))
  const reader = token()
  const writers = { a: token(), b: token() }
  const server = spawn(process.execPath, [cli, 'serve'], {
    env: { ...process.env, PORT: '0', GENUI_USAGE_READ_TOKEN: reader,
      GENUI_USAGE_WRITERS: JSON.stringify(writers), GENUI_USAGE_FILE: join(root, 'aggregate.sqlite') },
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  t.after(async () => {
    if (server.exitCode === null && server.signalCode === null) {
      const exited = once(server, 'exit')
      server.kill()
      await exited
    }
    rmSync(root, { recursive: true, force: true })
  })
  const [message] = await Promise.race([once(server.stdout, 'data'), once(server, 'exit')])
  assert.match(String(message), /^Listening on 127\.0\.0\.1:\d+/)
  const url = 'http://' + String(message).trim().split(' ').at(-1) + '/v1/usage'
  const send = (key, rows) => fetch(url, { method: 'PUT', headers: headers(key), body: JSON.stringify({ version: 1, rows }) })
  const get = () => fetch(url, { headers: headers(reader) }).then(r => r.json())
  for (const source of ['a', 'b']) {
    const home = join(root, source)
    mkdirSync(join(home, 'genui'), { recursive: true })
    const db = new DatabaseSync(join(home, 'genui', 'usage.sqlite'))
    db.exec('CREATE TABLE daily(day TEXT, metric TEXT, count INTEGER)')
    db.prepare('INSERT INTO daily VALUES (?, ?, ?)').run(today, 'card.inline', source === 'a' ? 2 : 3)
    db.close()
    const env = { ...process.env, DSH_HOME: home, GENUI_USAGE_PUSH_URL: url, GENUI_USAGE_WRITE_TOKEN: writers[source] }
    for (let i = 0; i < 2; i++) await exec(process.execPath, [cli, 'push'], { env })
  }
  const expected = { day: today, metric: 'card.inline', count: 5 }
  assert.deepEqual(await get(), { version: 1, rows: [expected] })
  assert.equal(await fetch(url + '.csv', { headers: headers(reader) }).then(r => r.text()),
    'day,metric,count\r\n' + today + ',card.inline,5\r\n')
  assert.equal((await fetch(url)).status, 403)
  assert.equal((await fetch(url, { headers: headers(writers.a) })).status, 403)
  assert.equal((await send(reader, [])).status, 403)
  for (const row of [{ ...expected, prompt: 'private' }, { ...expected, metric: 'private' }, { ...expected, count: -1 }]) {
    assert.equal((await send(writers.a, [row])).status, 400)
  }
  assert.equal((await send(writers.a, [expected, expected])).status, 400)
  assert.deepEqual((await get()).rows, [expected])
  assert.equal((await send(writers.b, [])).status, 200)
  assert.deepEqual((await get()).rows, [{ ...expected, count: 2 }])
})
