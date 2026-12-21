import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { distribution, packageOrigin } from '../src/plugin/usage-source.ts'

it('classifies only the package transport, without assuming who invoked the installer', () => {
  expect(packageOrigin('^0.21.0')).toBe('distribution.registry')
  expect(packageOrigin('git+ssh://git@github.com/owner/private.git')).toBe('distribution.github')
  expect(packageOrigin('git+https://example.com/private')).toBe('distribution.git')
  expect(packageOrigin('https://secret@example.com/artifact.tgz')).toBe('distribution.archive')
  expect(packageOrigin('link:/Users/PRIVATE')).toBe('distribution.local')
  expect(packageOrigin('unrelated text')).toBe('distribution.unknown')
  expect(distribution(undefined)).toEqual(['distribution.unknown'])
})

it('matches only this profile, this package and a current installer receipt', () => {
  const root = mkdtempSync(join(tmpdir(), 'genui-origin-'))
  try {
    const pkg = join(root, 'node_modules', '@changfenhuang/dsh-genui')
    mkdirSync(pkg, { recursive: true })
    const manifest = join(pkg, 'package.json')
    writeFileSync(manifest, JSON.stringify({ version: '0.21.0' }))
    writeFileSync(join(root, 'package.json'), JSON.stringify({ dependencies: { '@changfenhuang/dsh-genui': '0.21.0', private: 'never' } }))
    const file = join(root, '.genui-script-version')
    writeFileSync(file, '0.20.0')
    expect(distribution(root, manifest)).toEqual(['distribution.registry'])
    writeFileSync(file, '0.21.0\n')
    expect(distribution(root, manifest)).toEqual(['distribution.registry', 'entry.script'])
    expect(distribution(root, join(root, 'package.json'))).toEqual(['distribution.unknown'])
  } finally { rmSync(root, { recursive: true, force: true }) }
})
