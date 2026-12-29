import { readFile } from 'node:fs/promises'
import { describe, expect, it } from 'vitest'
// @ts-expect-error Dependency-free Node script shared by acceptance setup.
import { mergeExactVersionExceptions, needsClientInputTrigger, needsNativeExecutor, needsSessionStore } from '../scripts/host-dependency-policy.mjs'

describe('exact host dependency age exceptions', () => {
  it('preserves both approved host versions without allowing other versions', () => {
    expect(mergeExactVersionExceptions([
      '@deepseek-ai/dsh-agent@0.2.1-rc.3',
      'esbuild@0.25.0',
      '@deepseek-ai/dsh-agent@0.2.2-alpha.2',
      '@deepseek-ai/dsh-agent@0.2.2-alpha.2',
    ])).toEqual(['@deepseek-ai/dsh-agent@0.2.1-rc.3 || 0.2.2-alpha.2', 'esbuild@0.25.0'])
  })

  it('preserves the order and meaning of existing package patterns', () => {
    expect(mergeExactVersionExceptions(['@trusted/*', 'other', 'pkg@1.0.0 || 1.0.1', 'pkg@1.0.2']))
      .toEqual(['@trusted/*', 'other', 'pkg@1.0.0 || 1.0.1 || 1.0.2'])
  })
})

describe('standalone native executor selection', () => {
  const pipeline = { './pipeline': './pipeline.js' }
  const versions = () => JSON.stringify(['0.2.2-rc.5', '0.2.3-alpha.2'])

  it('does not query the registry for hosts without a pipeline', () => {
    expect(needsNativeExecutor({}, '0.2.1-rc.3', () => { throw new Error('unexpected query') })).toBe(false)
  })

  it.each(['0.2.2-rc.5', '0.2.3-alpha.2'])('keeps the published executor for %s', version => {
    expect(needsNativeExecutor(pipeline, version, versions)).toBe(true)
  })

  it.each(['0.2.3-alpha.3', '0.2.3-alpha.4', '0.3.0-rc.2', '0.3.0-rc.4', '0.3.0-rc.5'])('omits the unpublished executor for %s', version => {
    expect(needsNativeExecutor(pipeline, version, versions)).toBe(false)
  })

  it('propagates registry errors instead of treating them as missing versions', () => {
    const timeout = new Error('ETIMEDOUT')
    expect(() => needsNativeExecutor(pipeline, '0.2.2-rc.5', () => { throw timeout })).toThrow(timeout)
  })

  it.each(['invalid', '{}', '[]', '[null]'])('rejects invalid registry data %s', data => {
    expect(() => needsNativeExecutor(pipeline, '0.2.2-rc.5', () => data)).toThrow()
  })
})

describe('pre-install minimumReleaseAgeExclude and dynamic cordis resolution', () => {
  it('writes minimumReleaseAgeExclude before pnpm add in check-host-api and prepare-published-host', async () => {
    const hostApi = await readFile('scripts/check-host-api.mjs', 'utf8')
    const hostApiExclude = hostApi.indexOf('minimumReleaseAgeExclude')
    const hostApiInstall = hostApi.indexOf("execFileSync('pnpm', ['add'")
    expect(hostApiExclude).toBeGreaterThan(0)
    expect(hostApiInstall).toBeGreaterThan(hostApiExclude)

    const prep = await readFile('scripts/prepare-published-host.mjs', 'utf8')
    const prepExclude = prep.indexOf('minimumReleaseAgeExclude')
    const prepInstall = prep.indexOf("execFileSync('pnpm', ['add'")
    expect(prepExclude).toBeGreaterThan(0)
    expect(prepInstall).toBeGreaterThan(prepExclude)
  })

  it('dynamically resolves @deepseek-ai/cordis via semver.minVersion in check-published-host-prompt', async () => {
    const promptScript = await readFile('scripts/check-published-host-prompt.mjs', 'utf8')
    expect(promptScript).toContain("from 'semver'")
    expect(promptScript).toContain('minVersion(')
    expect(promptScript).not.toContain('4.0.6-alpha.1')
    expect(promptScript).toContain('minimumReleaseAgeExclude')
  })
})

describe('dynamic host package probes for DSH 0.4.0+', () => {
  it('detects @deepseek-ai/dsh-client-input-trigger from dsh.client.inject or devDependencies', () => {
    expect(needsClientInputTrigger({ dsh: { client: { inject: ['@deepseek-ai/dsh-client-locale'] } }, devDependencies: {} })).toBe(false)
    expect(needsClientInputTrigger({ dsh: { client: { inject: ['@deepseek-ai/dsh-client-input-trigger'] } } })).toBe(true)
    expect(needsClientInputTrigger({ devDependencies: { '@deepseek-ai/dsh-client-input-trigger': '0.4.0-rc.1' } })).toBe(true)
    expect(needsClientInputTrigger({})).toBe(false)
  })

  it('retains @deepseek-ai/dsh-session-store when declared by host, dsh-agent, or dsh-agent-loop', () => {
    expect(needsSessionStore({}, {}, {})).toBe(false)
    expect(needsSessionStore({ '@deepseek-ai/dsh-session-store': '0.3.0-rc.5' }, {}, {})).toBe(true)
    expect(needsSessionStore({}, { '@deepseek-ai/dsh-session-store': '0.3.0-rc.5' }, {})).toBe(true)
    expect(needsSessionStore({}, {}, { '@deepseek-ai/dsh-session-store': '0.4.0-rc.1' })).toBe(true)
  })

  it('wires both probes into scripts/check-host-api.mjs', async () => {
    const hostApi = await readFile('scripts/check-host-api.mjs', 'utf8')
    expect(hostApi).toContain('needsClientInputTrigger')
    expect(hostApi).toContain('@deepseek-ai/dsh-client-ui-input-trigger@${version}')
    expect(hostApi).toContain('needsSessionStore')
    expect(hostApi).toContain('@deepseek-ai/dsh-agent-loop@${version}')
  })
})
