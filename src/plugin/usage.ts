/** Local daily counters and the owner’s installation-wide preference. No browser or conversation identity on disk. */
import type { ResolvedGenuiConfig } from './config.ts'
import { reporter, type postReport } from './usage-report.ts'
import { existsSync, mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { DatabaseSync } from 'node:sqlite'
import { CLIENT_METRICS, HOST_METRICS, RETENTION_DAYS, usageCsv, type HostMetric, type CountHost, type UsageRow, type UsageStatus } from '../shared/usage.ts'

const DAY = 86_400_000
const date = (time: number) => new Date(time).toISOString().slice(0, 10)
const batchKey = /^[0-9a-f]{32}$/

function parseBatch(body: unknown) {
  if (!body || typeof body !== 'object' || Object.keys(body).length !== 2) return
  const { id, counts } = body as Record<string, unknown>
  if (typeof id !== 'string' || !batchKey.test(id) || !counts || typeof counts !== 'object' || Array.isArray(counts)) return
  const entries = Object.entries(counts)
  if (!entries.length || entries.some(([k, n]) => !CLIENT_METRICS.has(k) || !Number.isSafeInteger(n) || n < 1 || n > 10000)) return
  return { id, entries: entries as [string, number][] }
}

interface UsageOptions {
  mode: () => ResolvedGenuiConfig['usageMode']
  blocked?: boolean
  file?: string
  now?: () => number
  send?: typeof postReport
  origin?: () => HostMetric[]
}

export function createUsage({ mode, blocked = false, now = Date.now, send, origin,
  file = join(process.env.DSH_HOME?.trim() || join(homedir(), '.dsh'), 'genui', 'usage.sqlite'),
}: UsageOptions) {
  let db: DatabaseSync | undefined
  let pruned = ''
  let timer: ReturnType<typeof setTimeout> | undefined
  const pending = new Map<string, number>()
  let dropped = 0
  const shared = new Map<string, number>()
  // The first visible owner page records the notice before automatic reporting starts.
  // Read the same preference on every flush, including in other DSH profiles.
  function status(): UsageStatus {
    const previous = mode()
    const handle = db || (existsSync(file) ? open() : undefined)
    const pref = handle?.prepare('SELECT choice FROM usage_preference WHERE slot=1').get()
    const current = pref?.choice ?? previous
    const sharing = !blocked && (current === 'on' || current === 'default')
    const notice = !pref && !blocked
    const upgrade = notice && (previous !== 'default' || !!handle?.prepare('SELECT 1 FROM daily LIMIT 1').get())
    return { enabled: sharing || current === 'local' || current === 'on', sharing, notice, upgrade, locked: blocked }
  }
  const enabled = () => {
    const state = status()
    return state.enabled && (!state.notice || mode() !== 'default')
  }
  function sharing() {
    try {
      const state = status()
      return state.sharing && !state.notice
    } catch { return false }
  }
  const reports = reporter(sharing, open, now, send, origin)
  if (existsSync(file)) reports.schedule()

  function open(): DatabaseSync {
    if (!db) {
      // Lazy lookup keeps the renderer and model tools usable on shells without SQLite.
      const sqlite = process.getBuiltinModule('node:sqlite') as typeof import('node:sqlite') | undefined
      if (!sqlite) throw new Error('SQLite unavailable')
      mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
      const handle = new sqlite.DatabaseSync(file)
      try {
        handle.exec(`
          CREATE TABLE IF NOT EXISTS usage_preference (slot INTEGER PRIMARY KEY, choice TEXT);
          CREATE TABLE IF NOT EXISTS daily (
            day TEXT NOT NULL, metric TEXT NOT NULL, count INTEGER NOT NULL, PRIMARY KEY(day,metric)
          );
          CREATE TABLE IF NOT EXISTS report_identity (slot INTEGER PRIMARY KEY, id TEXT NOT NULL);
          CREATE TABLE IF NOT EXISTS report_counts (
            day TEXT NOT NULL, version TEXT NOT NULL, metric TEXT NOT NULL, count INTEGER NOT NULL,
            sent INTEGER NOT NULL, PRIMARY KEY(day,version,metric)
          );
          CREATE TABLE IF NOT EXISTS shared_release (slot INTEGER PRIMARY KEY, version TEXT NOT NULL);
          CREATE TABLE IF NOT EXISTS receipts (id TEXT PRIMARY KEY, day TEXT NOT NULL);
        `)
        db = handle
      } catch (error) {
        handle.close()
        throw error
      }
    }
    const today = date(now())
    if (pruned !== today) {
      db.prepare('DELETE FROM daily WHERE day < ?').run(date(now() - (RETENTION_DAYS - 1) * DAY))
      db.prepare('DELETE FROM receipts WHERE day < ?').run(date(now() - DAY))
      db.prepare('DELETE FROM report_counts WHERE day < ?').run(date(now() - 3 * DAY))
      pruned = today
    }
    return db
  }

  function write(entries: [string, number][], id?: string): void {
    const handle = open()
    const day = date(now())
    handle.exec('BEGIN IMMEDIATE')
    try {
      const fresh = !id || handle.prepare('INSERT OR IGNORE INTO receipts VALUES (?, ?)').run(id, day).changes === 1
      if (fresh) {
        const add = handle.prepare('INSERT INTO daily VALUES (?, ?, ?) ON CONFLICT(day,metric) DO UPDATE SET count=count+excluded.count')
        for (const [metric, value] of entries) add.run(day, metric, value)
        reports.record(handle, day, id ? entries : [...shared])
      }
      handle.exec('COMMIT')
    } catch (error) {
      handle.exec('ROLLBACK')
      throw error
    }
  }

  function flush(): void {
    clearTimeout(timer)
    timer = undefined
    if (!pending.size) return
    try {
      if (enabled()) write([...pending])
    } catch {
      for (const count of pending.values()) dropped += count
    } finally {
      pending.clear()
      shared.clear()
    }
  }

  const count: CountHost = (metric, amount = 1) => {
    if (!HOST_METRICS.includes(metric) || !Number.isSafeInteger(amount) || amount < 1) return
    try { if (!enabled()) return } catch { dropped += amount; return }
    if (sharing()) shared.set(metric, (shared.get(metric) ?? 0) + amount)
    pending.set(metric, (pending.get(metric) ?? 0) + amount)
    timer ??= setTimeout(flush, 1000)
    timer.unref?.()
  }

  async function handler(req: IncomingMessage, res: ServerResponse, peer?: { principal?: { kind?: string } }) {
    const reply = (status: number, data: unknown) => {
      res.writeHead(status, { 'cache-control': 'no-store', 'content-type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify(data))
    }
    if (peer?.principal?.kind !== 'owner') return reply(403, { error: 'owner-required' })
    try {
      const params = new URL(req.url ?? '/', 'http://localhost').searchParams
      if (req.method === 'GET') {
        if (params.has('status')) {
          if (!sharing()) reports.cancel()
          return reply(200, status())
        }
        const days = Number(params.get('days') ?? RETENTION_DAYS)
        if (!Number.isInteger(days) || days < 1 || days > RETENTION_DAYS) return reply(400, { error: 'invalid-days' })
        flush()
        const rows = !db && !existsSync(file) ? [] : open().prepare('SELECT day,metric,count FROM daily WHERE day BETWEEN ? AND ? ORDER BY day,metric')
          .all(date(now() - (days - 1) * DAY), date(now())) as unknown as UsageRow[]
        if (params.get('format') === 'csv') {
          res.writeHead(200, {
            'cache-control': 'no-store', 'content-type': 'text/csv; charset=utf-8',
            'content-disposition': 'attachment; filename="genui-usage.csv"',
          })
          res.end(usageCsv(rows))
          return
        }
        return reply(200, { version: 1, enabled: enabled(), days, dropped, rows })
      }
      if (req.method === 'DELETE') {
        if (req.headers['x-genui-confirm'] !== 'clear') return reply(400, { error: 'confirmation-required' })
        reports.cancel()
        if (db || existsSync(file)) open().exec('DELETE FROM daily; DELETE FROM report_counts; DELETE FROM report_identity; DELETE FROM shared_release')
        shared.clear()
        pending.clear()
        dropped = 0
        return reply(200, { cleared: true })
      }
      if (req.method !== 'POST') return reply(405, { error: 'method-not-allowed' })
      if (params.has('preference')) {
        const action = req.headers['x-genui-usage']
        if (action !== 'seen' && action !== 'upgrade' && action !== 'off' && action !== 'on') {
          return reply(400, { error: 'invalid-preference' })
        }
        if (blocked) return reply(403, { error: 'blocked' })
        const handle = open()
        if (action === 'seen' || action === 'upgrade') {
          const upgrade = status().upgrade || action === 'upgrade'
          // A late acknowledgement from another tab cannot overwrite an explicit choice.
          const fresh = handle.prepare('INSERT OR IGNORE INTO usage_preference VALUES (1,NULL)').run().changes
          if (fresh && sharing()) {
            reports.deferFirstUpload()
            count(upgrade ? 'onboarding.upgrade' : 'onboarding.first_seen')
            reports.schedule()
          }
        } else {
          reports.cancel()
          shared.clear()
          pending.clear()
          handle.exec('BEGIN IMMEDIATE')
          try {
            handle.prepare('INSERT OR REPLACE INTO usage_preference VALUES (1,?)').run(action)
            if (action === 'off') handle.exec('DELETE FROM shared_release; DELETE FROM report_counts WHERE sent=0; UPDATE report_counts SET count=sent')
            handle.exec('COMMIT')
          } catch (error) {
            handle.exec('ROLLBACK')
            throw error
          }
        }
        return reply(200, status())
      }
      if (!enabled()) return reply(403, { error: 'disabled' })
      if (req.headers['content-type'] !== 'application/json') return reply(415, { error: 'expected-json' })
      const chunks: Buffer[] = []
      let size = 0
      for await (const chunk of req) {
        const buf = Buffer.from(chunk)
        size += buf.length
        if (size > 16384) return reply(413, { error: 'too-large' })
        chunks.push(buf)
      }
      let batch
      try { batch = parseBatch(JSON.parse(Buffer.concat(chunks).toString())) } catch { /* invalid JSON */ }
      if (!batch) return reply(400, { error: 'invalid-batch' })
      if (!enabled()) return reply(403, { error: 'disabled' })
      write(batch.entries, batch.id)
      return reply(200, { accepted: true })
    } catch {
      return reply(503, { error: 'usage-unavailable' })
    }
  }

  return { count, handler, close() { flush(); reports.close(); db?.close(); db = undefined } }
}
