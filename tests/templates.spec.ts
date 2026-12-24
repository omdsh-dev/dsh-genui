/**
 * templates.spec.ts — 模板中心数据契约：
 * 每条模板的 demo 必须通过 validateGenuiSpec（与渲染器同一守卫），
 * 规模在 GENUI_LIMITS 内，instruction 非空且含「dsh-ui」关键词。
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { genuiTemplates } from '../src/client/templates.ts'
import { validateGenuiSpec, countGenuiNodes } from '../src/client/guard.ts'
import { GENUI_LIMITS } from '../src/client/genui-runtime/index.ts'
import { COMPONENT_SCHEMAS } from '../src/client/genui-runtime/schema.ts'
import { collectEfficiencyWarnings } from '../src/plugin/efficiency-diagnostic.ts'

const GENUI_TEMPLATES = genuiTemplates()

function hasDeprecatedRadio(node: unknown): boolean {
  if (!node || typeof node !== 'object') return false
  if (Array.isArray(node)) return node.some(hasDeprecatedRadio)
  const rec = node as Record<string, unknown>
  if (rec.type === 'radio') return true
  return Object.values(rec).some(hasDeprecatedRadio)
}

function extractPositiveSkillSpecs(): Array<{ index: number; spec: unknown }> {
  const skill = readFileSync(join(process.cwd(), 'SKILL.md'), 'utf8')
  const specs: Array<{ index: number; spec: unknown }> = []
  const re = /^```dsh-ui\n([\s\S]*?)\n```$/gm
  let match: RegExpExecArray | null
  let idx = 0
  while ((match = re.exec(skill)) !== null) {
    const before = skill.slice(0, match.index).trimEnd()
    const lastNl = before.lastIndexOf('\n')
    const preceding = (lastNl === -1 ? before : before.slice(lastNl + 1)).trim()
    if (preceding === '<!-- genui-example:fragment -->') continue
    idx += 1
    specs.push({ index: idx, spec: JSON.parse(match[1]!) })
  }
  return specs
}

describe('模板中心数据契约', () => {
  it('提供可用的计算器、组合图、方案选择、甘特排期和串推模板', () => {
    const demos = new Map(GENUI_TEMPLATES.map(template => [template.id, template.demo]))
    expect(demos.get('tpl-computed')?.computed?.map(entry => entry.id)).toEqual(['total', 'final'])
    for (const kind of ['echart', 'choices', 'gantt', 'x-post']) {
      expect(demos.get(`tpl-${kind}`)?.items.some(item => item.type === kind)).toBe(true)
    }
  })

  it('每条 demo 通过渲染器守卫校验', () => {
    const problems: string[] = []
    for (const tpl of GENUI_TEMPLATES) {
      const v = validateGenuiSpec(tpl.demo)
      if (!v.ok) problems.push(`${tpl.id} (${tpl.name}): ${v.errors.join('; ')}`)
    }
    expect(problems).toEqual([])
  })

  it('每条 demo 规模在限制内（≤200 节点、≤8 层）', () => {
    for (const tpl of GENUI_TEMPLATES) {
      const count = countGenuiNodes(tpl.demo)
      expect(count, `${tpl.id}: ${count} 节点`).toBeLessThanOrEqual(GENUI_LIMITS.maxNodes)
    }
  })

  it('id 唯一 + instruction 有效 + name/description 非空', () => {
    const ids = new Set<string>()
    for (const tpl of GENUI_TEMPLATES) {
      expect(ids.has(tpl.id), `重复 id: ${tpl.id}`).toBe(false)
      ids.add(tpl.id)
      expect(tpl.instruction.trim().length).toBeGreaterThan(10)
      expect(tpl.instruction).toContain('dsh-ui')
      expect(tpl.name.trim()).not.toBe('')
      expect(tpl.description.trim().length).toBeGreaterThanOrEqual(10)
    }
    expect(GENUI_TEMPLATES.length).toBeGreaterThanOrEqual(10)
  })

  it('覆盖主要类别', () => {
    const categories = new Set<string>(GENUI_TEMPLATES.map(t => t.category))
    // Stable, locale-independent category ids (display names live in i18n).
    for (const expected of ['dashboard', 'data', 'flow', 'chart', 'interactive', 'quiz', 'advanced']) {
      expect(categories.has(expected), `缺类别: ${expected}`).toBe(true)
    }
    // 装饰性纯展示 3D 模板已下线
    expect(GENUI_TEMPLATES.some(t => t.id === 'tpl-3d')).toBe(false)
  })

  it('内置模板与 SKILL.md 正向范例零内容效率违规、零已废弃 radio', () => {
    const templateViolations: string[] = []
    for (const tpl of GENUI_TEMPLATES) {
      const warnings = collectEfficiencyWarnings(tpl.demo)
      if (warnings.length > 0) {
        templateViolations.push(`${tpl.id}: ${warnings.map(w => `${w.kind}@${w.path}`).join(', ')}`)
      }
      if (hasDeprecatedRadio(tpl.demo)) {
        templateViolations.push(`${tpl.id}: deprecated radio`)
      }
    }
    expect(templateViolations).toEqual([])

    const skillSpecs = extractPositiveSkillSpecs()
    expect(skillSpecs.length).toBeGreaterThanOrEqual(18)
    const skillViolations: string[] = []
    for (const { index, spec } of skillSpecs) {
      const warnings = collectEfficiencyWarnings(spec)
      if (warnings.length > 0) {
        skillViolations.push(`SKILL.md example #${index}: ${warnings.map(w => `${w.kind}@${w.path}`).join(', ')}`)
      }
      if (hasDeprecatedRadio(spec)) {
        skillViolations.push(`SKILL.md example #${index}: deprecated radio`)
      }
    }
    expect(skillViolations).toEqual([])
  })

  it('SKILL.md 组件映射表覆盖率 ≥ 85% 且不含已废弃 radio 或「≥2 条」触发器', () => {
    const skill = readFileSync(join(process.cwd(), 'SKILL.md'), 'utf8')
    const sectionMatch = /## 什么时候用：[^\n]*[\s\S]*?(?=\n## )/.exec(skill)
    expect(sectionMatch, 'SKILL.md must contain 什么时候用 mapping section').not.toBeNull()
    const tableSection = sectionMatch![0]
    expect(tableSection).not.toContain('`radio`')
    expect(tableSection).not.toContain('≥2 条')

    const allComponents = Object.keys(COMPONENT_SCHEMAS).filter(c => c !== 'radio')
    const covered = allComponents.filter(c => tableSection.includes(`\`${c}\``))
    const coverage = covered.length / allComponents.length
    expect(coverage, `coverage ${(coverage * 100).toFixed(1)}% (${covered.length}/${allComponents.length})`).toBeGreaterThanOrEqual(0.85)
  })
})
