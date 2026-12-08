/** Verify prompt assembly against the published host that introduced tools.getAll(). */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { verifyTarball } from './sidechat-acceptance/scripts/sidechat-host-contract.mjs'

const [tarball, sha256, HOST_VERSION = '0.2.3-alpha.3'] = process.argv.slice(2)
const cordis = new Map([
  ['0.2.3-alpha.3', '4.2.0-alpha.2'],
  ['0.2.3-alpha.4', '4.2.0-alpha.3'],
]).get(HOST_VERSION)
assert.ok(cordis, 'An explicit supported prompt host is required')
await verifyTarball(tarball, sha256)

const root = await mkdtemp(join(tmpdir(), 'dsh-genui-host-prompt-'))
try {
  // Install the real prompt and tool services, including their runtime peers.
  const hostPackages = [
    'agent', 'llm', 'scope', 'session', 'session-projection',
    'system-prompt', 'tool-registry-native', 'tools', 'user-approval',
  ]
  const dependencies = {
    '@deepseek-ai/cordis': cordis,
    ...Object.fromEntries(hostPackages.map(name => [`@deepseek-ai/dsh-${name}`, HOST_VERSION])),
    '@changfenhuang/dsh-genui': `file:${tarball}`,
  }
  const manifest = join(root, 'package.json')
  const { packageManager } = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))
  await writeFile(manifest, JSON.stringify({ name: 'genui-host-prompt-check', private: true, packageManager, dependencies }))
  await writeFile(join(root, '.npmrc'), 'auto-install-peers=false\n')
  execFileSync('pnpm', ['install', '--ignore-scripts'], { cwd: root, stdio: 'inherit' })

  const require = createRequire(manifest)
  const load = name => import(pathToFileURL(require.resolve(name)).href)
  const { Context } = await load('@deepseek-ai/cordis')
  const { default: SessionProjections } = await load('@deepseek-ai/dsh-session-projection')
  const { default: SystemPrompt } = await load('@deepseek-ai/dsh-system-prompt')
  const { default: Tools } = await load('@deepseek-ai/dsh-tools')
  const nativeRoot = await load('@deepseek-ai/dsh-tool-registry-native')
  const genui = await load('@changfenhuang/dsh-genui')

  const ctx = new Context()
  for (const plugin of [SessionProjections, SystemPrompt, Tools, nativeRoot, genui]) {
    await ctx.plugin(plugin)
  }
  assert.equal(ctx.tools.schemas, undefined, 'The exact host must exercise the new tool registry')
  assert.ok(ctx.tools.getAll().some(tool => tool.name === 'render_ui'), 'GenUI tool must be active')

  const { sections } = await ctx.systemPrompt.assemble()
  for (const name of ['genui:fence', 'genui:reference']) {
    assert.ok(sections.some(section => section.name === name && section.text.trim()), `Missing ${name} prompt section`)
  }
  console.log(`PASS DSH ${HOST_VERSION}: packed GenUI registers its tool and assembles the prompt`)
} finally {
  await rm(root, { recursive: true, force: true })
}
