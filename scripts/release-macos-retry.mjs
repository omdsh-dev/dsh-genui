import { execFileSync } from 'node:child_process'
import { appendFileSync, readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

// Only a completed release whose sole blocker was an unassigned hosted Mac qualifies.
// The first run plus three retries gives GitHub at most four allocation attempts.
export function releaseMacRetryJob(run, repository, get) {
  if (run.event !== 'release' || run.path !== '.github/workflows/release.yml'
    || run.head_repository?.full_name !== repository || run.conclusion !== 'failure'
    || run.status !== 'completed' || ![1, 2, 3].includes(run.run_attempt)
    || !Number.isSafeInteger(run.id) || !/^v\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(run.head_branch)) return

  const { jobs, total_count } = get(`actions/runs/${run.id}/attempts/${run.run_attempt}/jobs?per_page=100`)
  // Refuse a partial page, another failure, a manual cancellation or a previous publish attempt.
  if (jobs.length !== total_count || !jobs.every(job => job.status === 'completed')) return
  const blocked = jobs.filter(job => job.conclusion !== 'success')
  const mac = blocked.find(job => job.name === 'compatibility / Official macOS Desktop')
  const publish = blocked.find(job => job.name === 'publish')
  if (blocked.length !== 2 || publish?.conclusion !== 'skipped' || publish.steps?.length !== 0
    || mac?.conclusion !== 'cancelled' || mac.runner_id !== 0 || mac.runner_name || mac.steps?.length !== 0
    || mac.run_id !== run.id || mac.run_attempt !== run.run_attempt || mac.head_sha !== run.head_sha
    || !Number.isSafeInteger(mac.id) || mac.id <= 0) return

  // The capacity notice alone also appears on successful jobs.
  const annotations = get(`check-runs/${mac.id}/annotations?per_page=100`)
  if (!annotations.some(a => a.annotation_level === 'failure'
    && a.message === 'The job was not acquired by Runner of type hosted even after multiple attempts')) return
  if (!annotations.some(a => a.message.includes('capacity constraints, jobs targeting macOS arm64 runners'))) return

  // Release checks use the tag for checkout. Stop if it was moved or withdrawn.
  if (get(`releases/tags/${run.head_branch}`).draft !== false
    || get(`commits/refs/tags/${run.head_branch}`).sha !== run.head_sha) return
  return mac.id
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { GITHUB_EVENT_PATH, GITHUB_REPOSITORY, GITHUB_OUTPUT } = process.env
  const { workflow_run } = JSON.parse(readFileSync(GITHUB_EVENT_PATH, 'utf8'))
  const get = path => JSON.parse(execFileSync('gh', ['api', `repos/${GITHUB_REPOSITORY}/${path}`], { encoding: 'utf8' }))
  const job = releaseMacRetryJob(workflow_run, GITHUB_REPOSITORY, get)
  if (job) appendFileSync(GITHUB_OUTPUT, `job_id=${job}\n`)
  else console.log('Release does not qualify for an automatic Mac retry.')
}
