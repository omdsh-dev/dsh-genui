import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { GENUI_NATIVE_TYPES } from '../src/client/genui-runtime/schema.ts'
import { GENUI_LIMITS } from '../src/client/genui-runtime/limits.ts'

const root = process.cwd()
const skillMd = readFileSync(join(root, 'SKILL.md'), 'utf8')
const skillCompactMd = readFileSync(join(root, 'SKILL.compact.md'), 'utf8')
const shardDir = join(root, 'docs/skill-shards')
const shardFiles = readdirSync(shardDir).filter(f => f.endsWith('.md')).sort()
const shards = shardFiles.map(file => ({
  file,
  path: `docs/skill-shards/${file}`,
  content: readFileSync(join(shardDir, file), 'utf8'),
}))
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { files: string[] }

describe('SKILL docs size, shard coverage, and schema contract gate', () => {
  it('enforces character budgets for SKILL.md, SKILL.compact.md, and every shard', () => {
    expect(skillMd.length).toBeLessThanOrEqual(32_000)
    expect(skillCompactMd.length).toBeLessThanOrEqual(10_000)
    expect(shards.length).toBeGreaterThanOrEqual(3)
    for (const shard of shards) {
      expect(shard.content.length, shard.path).toBeLessThanOrEqual(3_000)
      expect(skillCompactMd.length + shard.content.length, `compact + ${shard.path}`).toBeLessThanOrEqual(14_000)
    }
  })

  it('achieves 100% GENUI_NATIVE_TYPES coverage in SKILL.md and in SKILL.compact.md + shards', () => {
    const compactPlusShards = [skillCompactMd, ...shards.map(s => s.content)].join('\n')
    for (const type of GENUI_NATIVE_TYPES) {
      const pattern = new RegExp(`(?:\`${type}\`|"type"\\s*:\\s*"${type}"|-\\s+${type}:)`)
      expect(pattern.test(skillMd), `SKILL.md missing component type: ${type}`).toBe(true)
      expect(pattern.test(compactPlusShards), `SKILL.compact.md + shards missing component type: ${type}`).toBe(true)
    }
  })

  it('keeps documented field contracts and runtime limits aligned with schema.ts and limits.ts', () => {
    // 1. table.filterColumn is 0-11 integer, not string "列?"
    expect(skillCompactMd).not.toContain('"filterColumn":"列?"')
    expect(skillCompactMd).toContain('"filterColumn":0-11')
    expect(skillMd).toContain('"filterColumn":0-11')

    // 2. tabs[].items is required (no "空 tab 可以省略 items" contradiction)
    expect(skillMd).not.toContain('空 tab 可以省略')
    expect(skillMd).toContain('tabs[].items')
    expect(skillCompactMd).toContain('items` 必填')

    // 3. panel patch:true / removeIds and visual id / actions in both docs
    for (const doc of [skillMd, skillCompactMd]) {
      expect(doc).toContain('patch:true')
      expect(doc).toContain('removeIds')
      expect(doc).toContain('"id"')
      expect(doc).toContain('"actions"')
    }

    // 4. switch.id, when compound (and/or/not), and global runtime fields
    const combinedCompact = [skillCompactMd, ...shards.map(s => s.content)].join('\n')
    for (const doc of [skillMd, combinedCompact]) {
      expect(doc).toContain('switch')
      expect(doc).toContain('{"and":[...]}')
      expect(doc).toContain('{"or":[...]}')
      expect(doc).toContain('{"not":{...}}')
      for (const field of ['enableWhen', 'disabledReason', 'stateId', 'numericValues']) {
        expect(doc, `missing global field ${field}`).toContain(field)
      }
      expect(doc).toContain('between|around|evenly')
      expect(doc).toContain('top-start|top-end')
    }

    // 5. Key limits from limits.ts
    for (const doc of [skillMd, combinedCompact]) {
      expect(doc).toContain(String(GENUI_LIMITS.maxString))
      expect(doc).toContain(String(GENUI_LIMITS.maxMermaid))
      expect(doc).toContain(String(GENUI_LIMITS.maxTreeDepth))
      expect(doc).toContain(String(GENUI_LIMITS.maxNodes))
    }

    // 6. Chart/echart and keyvalue shorthands documented, numeric array ban removed
    expect(skillMd).not.toContain('不是 `[30,45]` 这样的纯数字数组')
    expect(skillCompactMd).not.toContain('不是纯数字')
    expect(skillMd).toContain('"labels"')
    expect(skillCompactMd).toContain('"labels"')
    expect(skillMd).toContain('[["键","值"]')
    expect(skillCompactMd).toContain('[["键","值"]')
  })

  it('removes unrelated noise and verifies every referenced doc file is packaged in package.json', () => {
    for (const doc of [skillMd, skillCompactMd]) {
      expect(doc).not.toContain("python - <<'PY'")
      expect(doc).not.toContain('scripts/genui-usage-audit.mjs')
      expect(doc).not.toContain('references/design-reference.md')
      expect(doc).not.toContain('182')
    }

    expect(pkg.files).toContain('docs/skill-shards')

    // Every local file referenced in SKILL.md / SKILL.compact.md / shards must exist on disk and be covered by package.json files
    const allDocs = [skillMd, skillCompactMd, ...shards.map(s => s.content)].join('\n')
    const refs = new Set<string>()
    for (const match of allDocs.matchAll(/(?:docs\/[A-Za-z0-9._/-]+\.md|ICON-NAMES\.md|scripts\/[A-Za-z0-9._/-]+\.mjs)/g)) {
      refs.add(match[0])
    }
    expect(refs.size).toBeGreaterThan(0)
    for (const ref of refs) {
      expect(existsSync(join(root, ref)), `referenced file missing on disk: ${ref}`).toBe(true)
      const covered = pkg.files.some(entry => entry === ref || ref.startsWith(`${entry.replace(/\/$/, '')}/`))
      expect(covered, `referenced file missing from package.json files: ${ref}`).toBe(true)
    }
  })
})
