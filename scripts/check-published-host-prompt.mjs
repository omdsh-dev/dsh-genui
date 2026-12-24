/** Verify prompt assembly against the published host that introduced tools.getAll(). */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { minVersion } from 'semver'
import { stringify } from 'yaml'
import { mergeExactVersionExceptions } from './host-dependency-policy.mjs'
import { verifyTarball } from './sidechat-acceptance/scripts/sidechat-host-contract.mjs'

const [tarball, sha256, HOST_VERSION = '0.2.3-alpha.3'] = process.argv.slice(2)
assert.match(HOST_VERSION, /^\d+\.\d+\.\d+(?:-(?:alpha|beta|rc)\.\d+)?$/, 'An explicit published prompt host version is required')
const hostDeps = JSON.parse(execFileSync('pnpm', ['view', `@deepseek-ai/dsh@${HOST_VERSION}`, 'dependencies', '--json'], { encoding: 'utf8' }))
const cordisRange = hostDeps?.['@deepseek-ai/cordis']
const cordis = typeof cordisRange === 'string' ? minVersion(cordisRange)?.version : undefined
assert.ok(cordis, `Expected a versioned @deepseek-ai/cordis dependency in @deepseek-ai/dsh@${HOST_VERSION}`)
await verifyTarball(tarball, sha256)

const root = await mkdtemp(join(tmpdir(), 'dsh-genui-host-prompt-'))
try {
  // Install the real prompt and tool services, including their runtime peers.
  const projectionPeers = JSON.parse(execFileSync('pnpm', ['view', `@deepseek-ai/dsh-session-projection@${HOST_VERSION}`, 'peerDependencies', '--json'], { encoding: 'utf8' }) || '{}')
  const needsSessionData = '@deepseek-ai/dsh-session-data' in projectionPeers
  const hostPackages = [
    'agent', 'llm', 'scope', 'session', 'session-projection',
    ...(needsSessionData ? ['session-data'] : []),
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
  await writeFile(join(root, 'pnpm-workspace.yaml'), stringify({
    minimumReleaseAgeExclude: mergeExactVersionExceptions([
      `@deepseek-ai/cordis@${cordis}`,
      ...hostPackages.map(name => `@deepseek-ai/dsh-${name}@${HOST_VERSION}`),
    ]),
  }))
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
  if (needsSessionData) {
    const { SessionDataService, ArraySessionData } = await load('@deepseek-ai/dsh-session-data')
    class MemorySessionDataService extends SessionDataService {
      async createData(header) {
        return new ArraySessionData({ header, events: [], inheritedEventCount: 0 }, this)
      }
    }
    await ctx.plugin(MemorySessionDataService)
  }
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
