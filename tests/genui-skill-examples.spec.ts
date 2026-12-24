// SKILL.md examples are copy-paste material: a model will reuse them verbatim,
// so an example that cannot render teaches a broken shape (the fence silently
// degrades to a code block on the user's machine).
//
// Fence conventions in SKILL.md:
//   ```dsh-ui                              -> must render (contract + repair + render gate)
//   <!-- genui-example:fragment -->\n```dsh-ui -> schema skeleton fragment, excluded from full-spec render check
//   <!-- genui-example:anti -->\n```dsh-ui-bad -> must be REJECTED (proves anti-example fails the guard)
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { processGenuiSpec, isRenderableProcess } from '../src/client/guard.ts'
import { validateRenderableChartSemantics } from '../src/plugin/chart-contract.ts'
import { isGenuiFenceLanguage } from '../src/shared/fence-language.ts'
import { extractDshUiFences } from '../src/plugin/fence-feedback.ts'

const skill = readFileSync(join(process.cwd(), 'SKILL.md'), 'utf8')

interface SkillFence {
  info: string
  body: string
  raw: string
  precedingLine: string
}

function extractSkillFences(doc: string): SkillFence[] {
  const fences: SkillFence[] = []
  const re = /^```([^\n]*)\n([\s\S]*?)\n```$/gm
  let match: RegExpExecArray | null
  while ((match = re.exec(doc)) !== null) {
    const before = doc.slice(0, match.index).trimEnd()
    const lastNl = before.lastIndexOf('\n')
    const precedingLine = (lastNl === -1 ? before : before.slice(lastNl + 1)).trim()
    fences.push({
      info: match[1]!.trim(),
      body: match[2]!,
      raw: match[0]!,
      precedingLine,
    })
  }
  return fences
}

const allFences = extractSkillFences(skill)
const good = allFences.filter(f => f.info === 'dsh-ui' && f.precedingLine !== '<!-- genui-example:fragment -->')
const fragments = allFences.filter(f => f.info === 'dsh-ui' && f.precedingLine === '<!-- genui-example:fragment -->')
const bad = allFences.filter(f => f.info === 'dsh-ui-bad')

const renders = (raw: string): boolean => {
  const spec = JSON.parse(raw)
  return validateRenderableChartSemantics(spec).length === 0 && isRenderableProcess(processGenuiSpec(spec))
}

describe('SKILL.md examples', () => {
  it('unifies all positive fences to dsh-ui with zero json dsh-ui headers', () => {
    expect(skill).not.toMatch(/```json\s+dsh-ui/)
    expect(isGenuiFenceLanguage('dsh-ui')).toBe(true)
    expect(isGenuiFenceLanguage('dsh-ui-bad')).toBe(false)
    expect(isGenuiFenceLanguage('json dsh-ui')).toBe(false)
    expect(good.length).toBeGreaterThanOrEqual(18)
    expect(fragments.length).toBeGreaterThanOrEqual(1)
    expect(bad.length).toBeGreaterThanOrEqual(1)
    // Without a no-component example a model learns "always emit something".
    expect(skill).toContain('正确地不套组件')
  })

  it('keeps user-visible example values language-neutral', () => {
    expect(skill).toContain('never emit these placeholders literally')
    expect(skill).toContain('"title":"<user-language text>"')
    expect(skill).not.toContain('"title":"可选标题"')
    expect(skill).not.toContain('"label":"已合并"')
    expect(skill).not.toContain('"columns":["方案","代价","判断"]')
    expect(skill).not.toContain('"label":"本周"')
  })

  for (const [i, fence] of good.entries()) {
    it(`example ${i + 1} matches runtime fence recognition and renders`, () => {
      expect(isGenuiFenceLanguage(fence.info)).toBe(true)
      const extracted = extractDshUiFences(fence.raw)
      expect(extracted).toHaveLength(1)
      expect(extracted[0]!.raw.trim()).toBe(fence.body.trim())
      expect(renders(fence.body)).toBe(true)
    })
  }

  for (const [i, fence] of bad.entries()) {
    it(`anti-example ${i + 1} is ignored by fence parser and rejected by guard`, () => {
      expect(isGenuiFenceLanguage(fence.info)).toBe(false)
      expect(extractDshUiFences(fence.raw)).toHaveLength(0)
      // The doc claims this shape fails; if the guard ever accepts it, the
      // documentation is lying and this test says so.
      expect(renders(fence.body)).toBe(false)
    })
  }
})
