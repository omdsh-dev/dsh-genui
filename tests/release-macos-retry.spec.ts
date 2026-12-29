import { readFile } from 'node:fs/promises'
import { describe, expect, it, vi } from 'vitest'
import { parse } from 'yaml'
import { releaseMacRetryJob } from '../scripts/release-macos-retry.mjs'

const repo = 'owner/genui'
const run = {
  id: 123, run_attempt: 1, event: 'release', path: '.github/workflows/release.yml',
  head_repository: { full_name: repo }, head_sha: 'abc', head_branch: 'v0.23.0',
  status: 'completed', conclusion: 'failure',
}
const noRunner = { annotation_level: 'failure', message: 'The job was not acquired by Runner of type hosted even after multiple attempts' }
const capacity = { annotation_level: 'notice', message: 'Due to capacity constraints, jobs targeting macOS arm64 runners may experience longer queue times.' }

function fixture(attempt = 1) {
  const event = { ...run, run_attempt: attempt }
  const mac = {
    id: 456, run_id: run.id, run_attempt: attempt, head_sha: run.head_sha,
    name: 'compatibility / Official macOS Desktop', status: 'completed', conclusion: 'cancelled',
    runner_id: 0, runner_name: '', steps: [] as object[],
  }
  const host = { name: 'host-api (0.4.0-rc.1)', status: 'completed', conclusion: 'success' }
  const publish = { name: 'publish', status: 'completed', conclusion: 'skipped', steps: [] as object[] }
  const page = { jobs: [host, mac, publish], total_count: 3 }
  const annotations = [noRunner, capacity]
  const tag = { sha: run.head_sha }
  const routes = new Map<string, unknown>([
    [`actions/runs/123/attempts/${attempt}/jobs?per_page=100`, page],
    ['check-runs/456/annotations?per_page=100', annotations],
    ['releases/tags/v0.23.0', { draft: false }],
    ['commits/refs/tags/v0.23.0', tag],
  ])
  const get = vi.fn((path: string) => {
    if (!routes.has(path)) throw new Error(path)
    return routes.get(path)
  })
  return { event, mac, host, publish, page, tag, annotations, get, select: () => releaseMacRetryJob(event, repo, get) }
}

describe('release Mac allocation retries', () => {
  it('selects just the cancelled Mac, for up to three retries', () => {
    for (const attempt of [1, 2, 3]) expect(fixture(attempt).select()).toBe(456)
    const last = fixture(4)
    expect(last.select()).toBeUndefined()
    expect(last.get).not.toHaveBeenCalled()
  })

  it.each([
    { event: 'pull_request' }, { head_repository: { full_name: 'fork/genui' } },
    { path: '.github/workflows/other.yml' }, { conclusion: 'cancelled' }, { conclusion: 'success' },
  ])('ignores unrelated or cancelled runs %j', fields => {
    const f = fixture()
    Object.assign(f.event, fields)
    expect(f.select()).toBeUndefined()
    expect(f.get).not.toHaveBeenCalled()
  })

  it('requires both GitHub allocation diagnostics, not a generic cancellation or capacity notice alone', () => {
    for (const annotations of [[], [capacity], [noRunner]]) {
      const f = fixture()
      f.annotations.splice(0, 2, ...annotations)
      expect(f.select()).toBeUndefined()
    }
  })

  it.each<[string, (f: ReturnType<typeof fixture>) => void]>([
    ['desktop test failure', f => { f.mac.conclusion = 'failure' }],
    ['assigned runner', f => { f.mac.runner_id = 42 }],
    ['started replay', f => { f.mac.steps.push({ name: 'Replay a conversation in Desktop' }) }],
    ['failed host API', f => { f.host.conclusion = 'failure' }],
    ['failed publication', f => { f.publish.conclusion = 'failure' }],
    ['prior npm attempt', f => { f.publish.steps.push({ name: 'Publish to npm' }) }],
    ['incomplete jobs page', f => { f.page.total_count++ }],
    ['different attempt', f => { f.mac.run_attempt++ }],
    ['moved tag', f => { f.tag.sha = 'changed' }],
  ])('refuses to retry on %s', (_, mutate) => {
    const f = fixture()
    mutate(f)
    expect(f.select()).toBeUndefined()
  })

  it('keeps the write token out of the checkout and retries by job ID only', async () => {
    const workflow = parse(await readFile('.github/workflows/retry-release-macos.yml', 'utf8'))
    expect(workflow.on).toEqual({ workflow_run: { workflows: ['Release'], types: ['completed'] } })
    const { inspect, retry } = workflow.jobs
    expect(inspect.permissions).toEqual({ actions: 'read', checks: 'read', contents: 'read' })
    expect(inspect.steps[0].with.ref).toBe('${{ github.sha }}')
    expect(retry.permissions).toEqual({ actions: 'write' })
    expect(retry.needs).toBe('inspect')
    expect(retry.if).toBe("needs.inspect.outputs.job_id != ''")
    expect(retry.steps).toHaveLength(1)
    expect(retry.steps[0].run).toContain('gh api --method POST "$api/jobs/$JOB_ID/rerun"')
    expect(retry.steps[0].run).toContain('$ATTEMPT completed failure')
  })
})
