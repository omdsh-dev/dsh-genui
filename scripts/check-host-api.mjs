import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { minVersion, satisfies } from 'semver'
import { parse, stringify } from 'yaml'
import { mergeExactVersionExceptions, needsClientInputTrigger, needsNativeExecutor, needsSessionStore } from './host-dependency-policy.mjs'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const hostRef = process.argv[2]
assert.match(hostRef ?? '', /^dsh-v\d+\.\d+\.\d+(?:-(?:alpha|beta|rc)\.\d+)?$/, '需要明确的 DSH 发布标签')
const version = hostRef.slice('dsh-v'.length)
const pkg = JSON.parse(await readFile(join(repoRoot, 'package.json'), 'utf8'))
const host = JSON.parse(execFileSync('pnpm', ['view', `@deepseek-ai/dsh@${version}`, '--json'], { encoding: 'utf8' }))
assert.equal(host.name, '@deepseek-ai/dsh')
assert.equal(host.version, version)
assert.ok(satisfies(process.versions.node, host.engines?.node ?? '*'), 'Node must satisfy the selected host runtime')
const core = ['@deepseek-ai/cordis', '@deepseek-ai/cordis-plugin-include', '@deepseek-ai/cordis-plugin-loader']
  .filter(name => host.dependencies[name] !== undefined)
  .map(name => {
    const exact = minVersion(host.dependencies[name])
    assert.ok(exact, `Expected a versioned host dependency: ${name}`)
    return `${name}@${exact.version}`
  })
const toolExports = JSON.parse(execFileSync('pnpm', ['view', `@deepseek-ai/dsh-tools@${version}`, 'exports', '--json'], { encoding: 'utf8' }))
const projectionPeers = JSON.parse(execFileSync('pnpm', ['view', `@deepseek-ai/dsh-session-projection@${version}`, 'peerDependencies', '--json'], { encoding: 'utf8' }) || '{}')
const agentPeers = JSON.parse(execFileSync('pnpm', ['view', `@deepseek-ai/dsh-agent@${version}`, 'peerDependencies', '--json'], { encoding: 'utf8' }) || '{}')
const agentLoopPeers = JSON.parse(execFileSync('pnpm', ['view', `@deepseek-ai/dsh-agent-loop@${version}`, 'peerDependencies', '--json'], { encoding: 'utf8' }) || '{}')
const inputTriggerMeta = JSON.parse(execFileSync('pnpm', ['view', `@deepseek-ai/dsh-client-ui-input-trigger@${version}`, '--json'], { encoding: 'utf8' }) || '{}')
const dshPackages = [...new Set([
  ...Object.keys(pkg.peerDependencies),
  ...Object.keys(pkg.devDependencies),
  ...('@deepseek-ai/dsh-session-data' in projectionPeers ? ['@deepseek-ai/dsh-session-data'] : []),
  ...(needsClientInputTrigger(inputTriggerMeta) ? ['@deepseek-ai/dsh-client-input-trigger'] : []),
])].filter(name => name.startsWith('@deepseek-ai/dsh-'))
  // Older hosts provide plugin records directly from dsh-session.
  .filter(name => name !== '@deepseek-ai/dsh-session-store' || needsSessionStore(host.dependencies, agentPeers, agentLoopPeers))
const executor = '@deepseek-ai/dsh-tool-executor-native'
if (needsNativeExecutor(toolExports, version, () =>
  execFileSync('pnpm', ['view', executor, 'versions', '--json'], { encoding: 'utf8' }),
)) {
  dshPackages.push(executor)
}
const checkRoot = await mkdtemp(join(tmpdir(), 'dsh-genui-host-api-'))

try {
  for (const name of ['package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', '.npmrc', 'tsconfig.json', 'tsdown.config.ts', 'vitest.config.ts', 'SKILL.md', 'SKILL.compact.md', 'ICON-NAMES.md']) {
    await cp(join(repoRoot, name), join(checkRoot, name))
  }
  await cp(join(repoRoot, 'src'), join(checkRoot, 'src'), { recursive: true })
  await cp(join(repoRoot, 'tests'), join(checkRoot, 'tests'), { recursive: true })
  // e2e-auth 等测试按 cwd 相对路径读取 scripts/ 源码，隔离目录需要一并拷贝
  await cp(join(repoRoot, 'scripts'), join(checkRoot, 'scripts'), { recursive: true })
  // skill-contract-gate 等测试校验 docs/ 下的分片与本地文档引用，隔离目录需要一并拷贝
  await cp(join(repoRoot, 'docs'), join(checkRoot, 'docs'), { recursive: true })
  // Map 的 CI/发布契约测试读取真实工作流；只复制需要的工作流输入。
  await mkdir(join(checkRoot, '.github/workflows'), { recursive: true })
  await cp(join(repoRoot, '.github/workflows/ci.yml'), join(checkRoot, '.github/workflows/ci.yml'))
  await cp(join(repoRoot, '.github/workflows/release.yml'), join(checkRoot, '.github/workflows/release.yml'))
  await cp(join(repoRoot, '.github/workflows/compatibility.yml'), join(checkRoot, '.github/workflows/compatibility.yml'))

  // 所有直接 DSH 依赖统一到目标版本，避免测试辅助包把另一版宿主混入检查。
  // pnpm 在隔离目录安装发布包，源码中的 import 由该目录的 node_modules 解析。
  // hostRuntimeClosure：发布宿主包在真实 App 内运行，部分 import 未在包内声明
  // （如 ui-primitives 直接 import clsx/shiki/simple-icons，client-store import
  // zustand/immer）。真实宿主由 App 外层提供这些依赖，隔离目录必须显式补齐，
  // 否则 vite 在模块加载阶段以 "Failed to resolve import" 拒绝整批测试文件。
  // 新宿主引入新的幽灵依赖时 vitest 会点名报错，届时在此追加。
  const hostRuntimeClosure = [
    'clsx', 'simple-icons', 'shiki', '@shikijs/langs', 'anser', 'diff',
    'mdast-util-gfm', 'mdast-util-math', 'micromark-extension-gfm',
    'micromark-extension-math', 'zustand', 'immer',
  ]
  const exactPackages = [
    ...core,
    ...dshPackages.map(name => `${name}@${version}`),
    ...hostRuntimeClosure.map(name => `${name}@${pkg.devDependencies[name]}`),
  ]
  const policyFile = join(checkRoot, 'pnpm-workspace.yaml')
  const policy = parse(await readFile(policyFile, 'utf8'))
  policy.minimumReleaseAgeExclude = mergeExactVersionExceptions([
    ...(policy.minimumReleaseAgeExclude ?? []),
    ...exactPackages,
  ])
  await writeFile(policyFile, stringify(policy))
  execFileSync('pnpm', ['add', '--save-dev', '--save-exact',
    ...exactPackages,
  ], { cwd: checkRoot, stdio: 'inherit' })
  const updatedPolicy = parse(await readFile(policyFile, 'utf8'))
  updatedPolicy.minimumReleaseAgeExclude = mergeExactVersionExceptions(updatedPolicy.minimumReleaseAgeExclude ?? [])
  await writeFile(policyFile, stringify(updatedPolicy))
  for (const name of dshPackages) {
    const installed = JSON.parse(await readFile(join(checkRoot, 'node_modules', name, 'package.json'), 'utf8'))
    assert.equal(installed.version, version, `${name} 必须使用 ${version} 的公开类型`)
  }
  execFileSync('pnpm', ['exec', 'tsc', '-p', 'tsconfig.json'], { cwd: checkRoot, stdio: 'inherit' })
  // 全量套件使用已安装宿主的公开类型和运行依赖执行。
  execFileSync('pnpm', ['exec', 'vitest', 'run'], { cwd: checkRoot, stdio: 'inherit' })
  execFileSync('pnpm', ['exec', 'tsdown'], { cwd: checkRoot, stdio: 'inherit' })
  console.log(`${hostRef} API typecheck、全量单元测试与 tsdown build 通过`)
} finally {
  await rm(checkRoot, { recursive: true, force: true })
}
