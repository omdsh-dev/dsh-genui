#!/usr/bin/env node
/** Optional operations tool. Only an explicit 'push' contacts another host. Node 22.19+. */
import { createServer } from 'node:http'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { CLIENT_METRICS, HOST_METRICS, RETENTION_DAYS, usageCsv } from '../src/shared/usage.ts'

const allowed = new Set([...CLIENT_METRICS, ...HOST_METRICS])
const day = offset => new Date(Date.now() - offset * 86_400_000).toISOString().slice(0, 10)
const from = () => day(RETENTION_DAYS - 1)
const env = process.env
const validToken = s => typeof s === 'string' && /^[a-zA-Z0-9_-]{32,128}$/.test(s)

function validate(rows) {
  if (!Array.isArray(rows) || rows.length > RETENTION_DAYS * allowed.size) return false
  const dates = new Set(Array.from({ length: RETENTION_DAYS }, (_, i) => day(i)))
  return rows.every(r => r && Object.keys(r).length === 3 && dates.has(r.day) && allowed.has(r.metric)
    && Number.isSafeInteger(r.count) && r.count > 0 && r.count <= 1e10)
}

function readLocal() {
  const file = join(env.DSH_HOME?.trim() || join(homedir(), '.dsh'), 'genui', 'usage.sqlite')
  if (!existsSync(file)) throw new Error('No local usage database. Check DSH_HOME, enable usage statistics and record an event first.')
  const db = new DatabaseSync(file, { readOnly: true })
  try {
    const rows = db.prepare('SELECT day,metric,count FROM daily WHERE day BETWEEN ? AND ? ORDER BY day,metric').all(from(), day(0))
    if (!validate(rows)) throw new Error('Unexpected usage counters. Check your plugin version.')
    return { version: 1, rows }
  } finally { db.close() }
}

async function push() {
  const url = new URL(env.GENUI_USAGE_PUSH_URL)
  if (url.username || url.password || url.search || url.hash || url.pathname !== '/v1/usage'
    || !(url.protocol === 'https:' || (url.protocol === 'http:' && url.hostname === '127.0.0.1'))) {
    throw new Error('Use an HTTPS /v1/usage endpoint or local loopback.')
  }
  if (!validToken(env.GENUI_USAGE_WRITE_TOKEN)) throw new Error('Set GENUI_USAGE_WRITE_TOKEN.')
  const snapshot = readLocal()
  const response = await fetch(url, {
    method: 'PUT', redirect: 'error', signal: AbortSignal.timeout(10000),
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + env.GENUI_USAGE_WRITE_TOKEN },
    body: JSON.stringify(snapshot),
  })
  if (!response.ok || (await response.json()).stored !== snapshot.rows.length) throw new Error('Snapshot rejected, HTTP ' + response.status)
  console.log('Stored ' + snapshot.rows.length + ' daily counts.')
}

function serve() {
  const readers = env.GENUI_USAGE_READ_TOKEN
  let sources
  try { sources = JSON.parse(env.GENUI_USAGE_WRITERS || '{}') } catch { /* never print tokens */ }
  if (!sources || typeof sources !== 'object' || Array.isArray(sources)) throw new Error('Expected GENUI_USAGE_WRITERS to be a JSON object.')
  const writers = Object.entries(sources)
  if (!validToken(readers) || !writers.length || writers.some(([key, token]) => !/^[a-z0-9_-]{1,48}$/.test(key) || !validToken(token))
    || new Set([readers, ...writers.map(([, token]) => token)]).size !== writers.length + 1) {
    throw new Error('Set distinct read and per-source write tokens (32–128 URL-safe characters).')
  }
  process.umask(0o077)
  const db = new DatabaseSync(env.GENUI_USAGE_FILE || 'genui-rollup.sqlite')
  db.exec('CREATE TABLE IF NOT EXISTS snapshots (source TEXT, day TEXT, metric TEXT, count INTEGER, PRIMARY KEY(source,day,metric))')
  const put = db.prepare('INSERT INTO snapshots VALUES (?,?,?,?)')
  const prune = () => db.prepare('DELETE FROM snapshots WHERE day < ?').run(from())
  prune()
  setInterval(() => {
    try { prune() } catch { console.error('Usage retention cleanup failed. Check the rollup database.') }
  }, 3600000).unref()
  const server = createServer(async (req, res) => {
    const reply = (status, data) => {
      res.writeHead(status, { 'content-type': typeof data === 'string' ? 'text/csv; charset=utf-8' : 'application/json', 'cache-control': 'no-store' })
      res.end(typeof data === 'string' ? data : JSON.stringify(data))
    }
    try {
      const auth = req.headers.authorization
      if (req.method === 'GET' && (req.url === '/v1/usage' || req.url === '/v1/usage.csv')) {
        if (auth !== 'Bearer ' + readers) return reply(403, {})
        const rows = db.prepare('SELECT day,metric,SUM(count) AS count FROM snapshots WHERE day BETWEEN ? AND ? GROUP BY day,metric ORDER BY day,metric').all(from(), day(0))
        return reply(200, req.url.endsWith('.csv') ? usageCsv(rows) : { version: 1, rows })
      }
      if (req.method !== 'PUT' || req.url !== '/v1/usage') return reply(404, {})
      const source = writers.find(([, token]) => auth === 'Bearer ' + token)?.[0]
      if (!source) return reply(403, {})
      if (req.headers['content-type'] !== 'application/json') return reply(415, {})
      const chunks = []
      let bytes = 0
      for await (const chunk of req) {
        bytes += chunk.length
        if (bytes > 1024 * 1024) return reply(413, {})
        chunks.push(chunk)
      }
      let snapshot
      try { snapshot = JSON.parse(Buffer.concat(chunks).toString()) } catch { return reply(400, {}) }
      if (snapshot?.version !== 1 || Object.keys(snapshot).length !== 2 || !validate(snapshot.rows)) return reply(400, {})
      // Replace this operator-assigned source only. Replaying a snapshot never adds its counts twice.
      db.exec('BEGIN IMMEDIATE')
      try {
        db.prepare('DELETE FROM snapshots WHERE source = ?').run(source)
        for (const row of snapshot.rows) put.run(source, row.day, row.metric, row.count)
        db.exec('COMMIT')
      } catch {
        db.exec('ROLLBACK')
        return reply(400, {})
      }
      reply(200, { stored: snapshot.rows.length })
    } catch { reply(503, {}) }
  })
  server.listen(Number(env.PORT || 9419), '127.0.0.1', () => console.log('Listening on 127.0.0.1:' + server.address().port))
}

switch (process.argv[2]) {
  case 'serve': serve(); break
  case 'push': await push(); break
  case 'json': console.log(JSON.stringify(readLocal())); break
  case 'csv': process.stdout.write(usageCsv(readLocal().rows)); break
  default: console.error('Usage: node lib/genui-usage.js json|csv|serve|push'); process.exitCode = 1
}
