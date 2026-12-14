import { spawn } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { stopWebProcess } from '../scripts/e2e-process.mjs'

it.skipIf(process.platform === 'win32')('waits for the host to finish its shutdown writes before removing its directory', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'genui-stop-test-'))
  const script = `
    process.on('SIGTERM', () => setTimeout(() => {
      require('node:fs').writeFileSync(process.argv[1], 'closed')
      process.exit(0)
    }, 100))
    process.stdout.write('ready')
    setInterval(() => {}, 1000)
  `
  const child = spawn(process.execPath, ['-e', script, join(directory, 'shutdown')], { detached: true })
  const closed = new Promise(resolve => child.once('close', resolve))
  try {
    await new Promise(resolve => child.stdout.once('data', resolve))
    await stopWebProcess(child, closed)
    expect(await readFile(join(directory, 'shutdown'), 'utf8')).toBe('closed')
    await rm(directory, { recursive: true, force: true })
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
    await rm(directory, { recursive: true, force: true })
  }
})

it.skipIf(process.platform === 'win32')('stops a host that does not respond to SIGTERM', async () => {
  const child = spawn(process.execPath, ['-e', `
    process.on('SIGTERM', () => {})
    process.stdout.write('ready')
    setInterval(() => {}, 1000)
  `], { detached: true })
  const closed = new Promise(resolve => child.once('close', resolve))
  try {
    await new Promise(resolve => child.stdout.once('data', resolve))
    await stopWebProcess(child, closed, 100)
    expect(child.signalCode).toBe('SIGKILL')
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
  }
})
