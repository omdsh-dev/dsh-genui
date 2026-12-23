import { randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import { Agent, request } from 'node:https'
import type { DatabaseSync } from 'node:sqlite'
import { REMOTE_V1_METRICS, type HostMetric } from '../shared/usage.ts'

const endpoint = 'https://cczh-usage.taekchef.workers.dev/v1/genui/days'
// Gate remote uploads to the collector's v1 allowlist so newly added local
// metrics never cause a 400 rejection of an entire daily batch before the
// remote worker vocabulary is updated.
const allowed = REMOTE_V1_METRICS
const version: string = createRequire(import.meta.url)('@changfenhuang/dsh-genui/package.json').version
const os = ({ darwin: 'mac', win32: 'win', linux: 'linux' } as Record<string, string>)[process.platform] ?? 'other'
const interval = 5 * 60_000

// No redirects, inherited cookies or DSH credentials. Respect system proxy variables
// on Node versions with proxyEnv support, without changing the host's global agent.
export function postReport(body: string, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const options = { keepAlive: false, proxyEnv: process.env }
    const req = request(endpoint, {
      method: 'POST', agent: new Agent(options), signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
      headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) },
    }, res => {
      res.resume()
      if (res.statusCode === 204) resolve()
      else reject(new Error('GenUI report not accepted'))
    })
    req.on('error', reject)
    req.end(body)
  })
}

export function reporter(consent: () => boolean, open: () => DatabaseSync, now: () => number, send = postReport, origin?: () => HostMetric[]) {
  let source: HostMetric[] | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let inflight: AbortController | undefined
  let closed = false
  let nextSend = 0
  const oldest = () => new Date(now() - 3 * 86_400_000).toISOString().slice(0, 10)
  function schedule() {
    if (closed || timer || inflight || !consent()) return
    timer = setTimeout(() => { timer = undefined; void upload() }, Math.max(2000, nextSend - now()))
    timer.unref?.()
  }

  // Called inside the receipt transaction. The shared snapshot is independent of
  // local history, so granting consent never backfills local-only counters.
  function record(db: DatabaseSync, day: string, entries: [string, number][]) {
    if (!consent() || !entries.length) return
    db.prepare('INSERT OR IGNORE INTO report_identity VALUES (1, ?)').run(randomUUID())
    if (origin) {
      // A profile can change during a day. Preserve distinct methods as
      // flags, never multiply by launches or retry attempts.
      if (!source) {
        try { source = origin() } catch { source = ['distribution.unknown'] }
      }
      const flag = db.prepare('INSERT OR IGNORE INTO report_counts VALUES (?,?,?,1,0)')
      for (const key of source) {
        if (allowed.has(key) && (key.startsWith('distribution.') || key === 'entry.script')) flag.run(day, version, key)
      }
      const old = db.prepare('SELECT version FROM shared_release WHERE slot=1').get()?.version
      if (old !== version) {
        const previous = typeof old === 'string' ? old : db.prepare(
          'SELECT version FROM report_counts WHERE version<>? ORDER BY day DESC LIMIT 1',
        ).get(version)?.version
        const ids = (v: string) => v.split('.').map(Number)
        const earlier = typeof previous === 'string' ? ids(previous) : []
        const current = ids(version)
        const part = current.findIndex((v, i) => v !== earlier[i])
        if (earlier.length === 3 && part >= 0 && current[part]! > earlier[part]!) flag.run(day, version, 'version.upgrade')
        if (!earlier.length || (part >= 0 && current[part]! > earlier[part]!)) {
          db.prepare('INSERT OR REPLACE INTO shared_release VALUES (1, ?)').run(version)
        }
      }
    }
    const add = db.prepare(`INSERT INTO report_counts VALUES (?,?,?,?,0)
      ON CONFLICT(day,version,metric) DO UPDATE SET count=count+excluded.count`)
    for (const [metric, count] of entries) {
      if (allowed.has(metric)) add.run(day, version, metric, count)
    }
    schedule()
  }

  async function upload() {
    if (closed || inflight || !consent()) return
    const ctrl = new AbortController()
    inflight = ctrl
    nextSend = now() + interval
    let retry = false
    try {
      const db = open()
      const pending = db.prepare('SELECT DISTINCT day,version FROM report_counts WHERE count>sent AND day>=? ORDER BY day DESC').all(oldest())
      const id = db.prepare('SELECT id FROM report_identity WHERE slot=1').get()?.id
      for (const row of pending) {
        if (!id || !consent() || ctrl.signal.aborted) return
        const counts = db.prepare('SELECT metric,count FROM report_counts WHERE day=? AND version=?').all(row.day!, row.version!)
          .filter(x => allowed.has(String(x.metric))).map(x => [x.metric, x.count] as const)
        if (!counts.length) continue
        const body = JSON.stringify({ v: 1, install_id: id, day: row.day, version: row.version, os, counts: Object.fromEntries(counts) })
        await send(body, ctrl.signal)
        if (ctrl.signal.aborted || !consent()) return
        // Do not acknowledge counters that arrived while this request was in flight.
        const ack = db.prepare('UPDATE report_counts SET sent=max(sent,?) WHERE day=? AND version=? AND metric=?')
        for (const [metric, n] of counts) ack.run(n!, row.day!, row.version!, metric!)
      }
      retry = !!db.prepare('SELECT 1 FROM report_counts WHERE count>sent AND day>=? LIMIT 1').get(oldest())
    } catch {
      retry = true
    } finally {
      if (inflight === ctrl) {
        inflight = undefined
        if (retry) schedule()
      }
    }
  }
  function cancel() {
    nextSend = 0
    clearTimeout(timer)
    timer = undefined
    inflight?.abort()
    inflight = undefined
  }
  // Give the owner the first normal batching interval to opt out from the notice.
  function deferFirstUpload() { nextSend = now() + interval }
  return { record, schedule, cancel, deferFirstUpload, close() { closed = true; cancel() } }
}
