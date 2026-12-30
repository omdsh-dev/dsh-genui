import { readFile } from 'node:fs/promises'
import { satisfies } from 'semver'
import { describe, expect, it } from 'vitest'

const pkg = JSON.parse(await readFile('package.json', 'utf8')) as {
  peerDependencies: Record<string, string>
  peerDependenciesMeta: Record<string, { optional: boolean }>
  engines: { dsh: string }
}
const dshPeers = Object.entries(pkg.peerDependencies).filter(([name]) => name.startsWith('@deepseek-ai/dsh-'))
const supportedRange = '^0.2.0-rc.1 <0.2.3-alpha.1 || ^0.2.1-alpha.1 <0.2.3-alpha.1 || ^0.2.2-alpha.2 <0.2.3-alpha.1 || ^0.2.3-alpha.2 || ^0.3.0-alpha.1 <0.4.0-0 || >=0.4.0-alpha.1 <0.4.1-0 || >=0.4.1-alpha.1 <0.5.0-0'
const compatibilityVersions = JSON.parse(await readFile('scripts/compat-host-versions.json', 'utf8')) as string[]
const versionCases = [
  ['0.1.2-rc.1', false],
  ['0.1.7-alpha.1', false],
  ['0.1.7-rc.2', false],
  ['0.2.0-rc.1', true],
  ['0.2.0-rc.2', true],
  ['0.2.0', true],
  ['0.2.1-alpha.1', true],
  ['0.2.1-alpha.3', true],
  ['0.2.1-rc.1', true],
  ['0.2.1-rc.2', true],
  ['0.2.1-rc.3', true],
  ['0.2.1', true],
  ['0.2.1-rc.4', true],
  ['0.2.1-rc.5', true],
  ['0.2.2-alpha.1', false],
  ['0.2.2-alpha.2', true],
  ['0.2.2-alpha.3', true],
  ['0.2.2-rc.1', true],
  ['0.2.2', true],
  ['0.2.3-alpha.1', false],
  ['0.2.3-alpha.2', true],
  ['0.2.3-alpha.3', true],
  ['0.2.3-alpha.4', true],
  ['0.3.0-alpha.1', true],
  ['0.3.0-rc.1', true],
  ['0.3.0-rc.2', true],
  ['0.3.0-rc.5', true],
  ['0.3.0', true],
  ['0.4.0-0', false],
  ['0.4.0-alpha.1', true],
  ['0.4.0-beta.1', true],
  ['0.4.0-rc.1', true],
  ['0.4.0', true],
  ['0.4.1-0', false],
  ['0.4.1-alpha.0', false],
  ['0.4.1-alpha.1', true],
  ['0.4.1-beta.1', true],
  ['0.4.1-rc.1', true],
  ['0.4.1', true],
  ['0.4.2', true],
  ['0.4.99', true],
  ['0.5.0-0', false],
  ['0.5.0-alpha.1', false],
  ['0.5.0', false],
  ['1.0.0', false],
] as const

describe('DSH peer version ranges', () => {
  it('declares optional session store and settings peers without requiring them on older hosts', () => {
    expect(dshPeers).toHaveLength(20)
    expect(pkg.peerDependencies['@deepseek-ai/dsh-session-store']).toBe(supportedRange)
    expect(pkg.peerDependenciesMeta['@deepseek-ai/dsh-session-store']?.optional).toBe(true)
    expect(pkg.peerDependencies['@deepseek-ai/dsh-settings']).toBe(supportedRange)
    expect(pkg.peerDependenciesMeta['@deepseek-ai/dsh-settings']?.optional).toBe(true)
    expect(pkg.peerDependencies['@deepseek-ai/dsh-client-ui-settings']).toBe(supportedRange)
    expect(pkg.peerDependenciesMeta['@deepseek-ai/dsh-client-ui-settings']?.optional).toBe(true)
  })

  it('accepts DSH 0.2.x, 0.3.0 and 0.4.0 Cordis peer versions', () => {
    const cordisRange = pkg.peerDependencies['@deepseek-ai/cordis']!
    for (const version of ['4.0.1', '4.0.6-alpha.1', '4.2.0-alpha.2', '4.2.1', '4.2.2-alpha.1', '4.2.2-alpha.3', '4.3.0']) {
      expect(satisfies(version, cordisRange), version).toBe(true)
      expect(satisfies(version, cordisRange, { includePrerelease: true }), version).toBe(true)
    }
  })

  it.each(versionCases)('%s matches the engine and all DSH peers', (version, expected) => {
    for (const [name, range] of [['engines.dsh', pkg.engines.dsh] as const, ...dshPeers]) {
      expect(satisfies(version, range), name).toBe(expected)
      // The Loader opts in to prereleases. Older 0.2.x caret ranges have different semantics.
      if (version.startsWith('0.4.') || version.startsWith('0.5.')) {
        expect(satisfies(version, range, { includePrerelease: true }), name).toBe(expected)
      }
    }
  })

  it('accepts every exact npm host in the release matrix in both SemVer modes', () => {
    expect(compatibilityVersions).toHaveLength(33)
    expect(compatibilityVersions).toEqual(expect.arrayContaining([
      '0.3.0-alpha.1', '0.3.0-rc.1', '0.3.0-rc.2', '0.3.0-rc.3', '0.3.0-rc.4', '0.3.0-rc.5',
      '0.4.0-alpha.1', '0.4.0-alpha.2', '0.4.0-alpha.3', '0.4.0-rc.1', '0.4.1-alpha.1',
    ]))
    expect(new Set(compatibilityVersions).size).toBe(compatibilityVersions.length)
    for (const version of compatibilityVersions) {
      expect(satisfies(version, pkg.engines.dsh), version).toBe(true)
      expect(satisfies(version, pkg.engines.dsh, { includePrerelease: true }), version).toBe(true)
    }
  })

  it('rejects the broken stock alpha even in the host’s prerelease mode', () => {
    const blockedHost = '0.2.3-alpha.1'
    expect(compatibilityVersions).not.toContain(blockedHost)
    expect(satisfies(blockedHost, pkg.engines.dsh, { includePrerelease: true })).toBe(false)
  })

  it('distinguishes future patch prereleases in the Loader and plain SemVer', () => {
    // Plain SemVer needs a comparator with the same major.minor.patch prerelease tuple.
    const future = '0.4.2-alpha.1'
    expect(satisfies(future, pkg.engines.dsh)).toBe(false)
    expect(satisfies(future, pkg.engines.dsh, { includePrerelease: true })).toBe(true)
  })

  it('uses the same range for every peer and engines.dsh', () => {
    expect(pkg.engines.dsh).toBe(supportedRange)
    expect(dshPeers.every(([, range]) => range === supportedRange)).toBe(true)
  })
})
