import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { renderPrompt } from '@deepseek-ai/dsh-system-prompt'
import * as GenUI from '../src/plugin/index.ts'
import { createRenderUiTool, createValidateDshUiTool } from '../src/plugin/tool.ts'
import {
  GENUI_MINIMAL_SECTION_TEXT,
  GENUI_QUICK_REFERENCE,
  GENUI_SECTION_TEXT,
  composeFenceText,
  composeReferenceText,
} from '../src/shared/fence-prompt.ts'
import { SYSTEM_PROMPT_BUDGET } from '../src/shared/prompt-limits.ts'
import { mountSystemPrompt } from './helpers/host-session.ts'

const skillMd = readFileSync(join(process.cwd(), 'SKILL.md'), 'utf8')
const skillCompactMd = readFileSync(join(process.cwd(), 'SKILL.compact.md'), 'utf8')
const skillDesc = /description:\s*"([^"]+)"/.exec(skillMd)?.[1] ?? ''
const toolSize = (tool: { name: string; description: string; parameters?: unknown; output?: { schema?: unknown } }) =>
  JSON.stringify({ name: tool.name, description: tool.description, parameters: tool.parameters, output: tool.output?.schema }).length

describe('prompt overhead budgets and off-tier short-circuit', () => {
  it('keeps default fixed overhead <= 3400 chars (<= 3800 with dshGo)', async () => {
    const renderUiSize = toolSize(createRenderUiTool())
    const validateSize = toolSize(createValidateDshUiTool(true))
    const defaultTotal = GENUI_SECTION_TEXT.length + renderUiSize + validateSize + skillDesc.length
    expect(defaultTotal).toBeLessThanOrEqual(3400)

    const ctx = new Context()
    await mountSystemPrompt(ctx)
    ctx.provide('dshGo', { panel: () => () => {}, on: () => () => {}, refresh: () => {} } as never)
    const plugin = await ctx.plugin(GenUI)
    const assembly = await ctx.systemPrompt.assemble({})
    const nativeText = assembly.sections.find(s => s.name === 'genui:native')?.text ?? ''
    expect(nativeText.length).toBeGreaterThan(0)
    expect(defaultTotal + nativeText.length).toBeLessThanOrEqual(3800)
    expect(nativeText).not.toContain('If the user is using the native App')
    await plugin.dispose()
  })

  it('short-circuits off-tier (fenceSection: false, renderUiTool: false) with 0 tools, 0 native prompt, 0 skill scans', async () => {
    const ctx = new Context()
    await mountSystemPrompt(ctx)
    const registered = new Map<string, { name: string }>()
    const loader = {
      name: 'skill',
      parameters: { type: 'object', properties: { name: { type: 'string' } } },
      output: { schema: { type: 'object', properties: { content: { type: 'string' } } } },
    }
    registered.set('skill', loader)
    ctx.provide('tools', {
      register: (tool: { name: string }) => {
        registered.set(tool.name, tool)
        return () => { registered.delete(tool.name) }
      },
      get: (name: string) => registered.get(name),
      getAll: () => [...registered.values()],
    } as never)
    const listSpy = vi.fn(async () => [{ name: 'genui', description: skillDesc, invocation: { modelInvocable: true, userInvocable: true } }])
    const getSpy = vi.fn(async () => ({ name: 'genui', content: skillMd, invocation: { modelInvocable: true, userInvocable: true } }))
    ctx.provide('skills', { registerProvider: () => () => {}, list: listSpy, get: getSpy } as never)
    const ensureSpy = vi.fn(async () => '/tmp')
    ctx.provide('workingDirectory', { ensure: ensureSpy } as never)
    ctx.provide('dshGo', { panel: () => () => {}, on: () => () => {}, refresh: () => {} } as never)

    const plugin = await ctx.plugin(GenUI, { fenceSection: false, renderUiTool: false })
    expect(registered.has('render_ui')).toBe(false)
    expect(registered.has('validate_dsh_ui')).toBe(false)

    const assembly = await ctx.systemPrompt.assemble({ scope: { session: {} } as never })
    expect(assembly.sections.find(s => s.name === 'genui:fence')).toBeUndefined()
    expect(assembly.sections.find(s => s.name === 'genui:reference')).toBeUndefined()
    expect(assembly.sections.find(s => s.name === 'genui:native')).toBeUndefined()
    expect(listSpy).not.toHaveBeenCalled()
    expect(getSpy).not.toHaveBeenCalled()
    expect(ensureSpy).not.toHaveBeenCalled()
    // Residual overhead is at most the skill catalog description (<= 255 chars)
    expect(skillDesc.length).toBeLessThanOrEqual(255)
    await plugin.dispose()
  })

  it('fits strict + skillAvailable: false inside SYSTEM_PROMPT_BUDGET without truncating FIELD_EXAMPLES', () => {
    const fence = composeFenceText(
      { fenceSection: 'strict', renderUiTool: true, customPrompt: '', promptMode: 'append' },
      { skillAvailable: false, referenceUpdate: '' },
    )!
    const ref = composeReferenceText({ skillAvailable: false, referenceUpdate: '' }, fence)
    expect(fence.length + 2 + ref.length).toBeLessThanOrEqual(SYSTEM_PROMPT_BUDGET)
    expect(ref).toBe(GENUI_QUICK_REFERENCE)
    for (const key of ['file-tree:', 'schedule/gantt:', 'map:', 'qrcode:', '行内富文本:']) {
      expect(ref).toContain(key)
    }
  })

  it('includes LANGUAGE and Secrets ban guardrails on minimal and tool-only fallback paths', () => {
    expect(GENUI_MINIMAL_SECTION_TEXT).toContain('LANGUAGE')
    expect(GENUI_MINIMAL_SECTION_TEXT).toContain('Secrets ban')
    expect(GENUI_MINIMAL_SECTION_TEXT).toContain('<user-language text>')
    expect(GENUI_MINIMAL_SECTION_TEXT).not.toContain('"Example"')

    const toolOnlyRef = composeReferenceText({ skillAvailable: false, referenceUpdate: '' }, undefined)
    expect(toolOnlyRef).toContain('LANGUAGE')
    expect(toolOnlyRef).toContain('Secrets ban')
  })

  it('resolves cross-surface contradictions across SKILL.md, tool.ts, and dsh-go-native.ts', () => {
    expect(skillMd).not.toContain('不是工具调用')
    const renderUi = createRenderUiTool()
    const panelDesc = ((renderUi.parameters as { properties: { spec: { properties: { panel: { description: string } } } } }).properties.spec.properties.panel.description)
    expect(panelDesc).toContain('tool row')
    expect(panelDesc).toContain('session panel')
    expect(panelDesc).not.toContain('instead of the message flow')

    const vtool = createValidateDshUiTool(true)
    expect(vtool.description).toContain('≥3 nodes or table')
    expect(vtool.description).toContain('≤2 nodes without table')
    // Tool schemas remain string-only for providers that reject bare objects.
    expect(vtool.description).toContain('as a JSON string')
    expect(vtool.description).toContain('emit=original_spec')
  })
})

describe('componentReference() hardening for user-overridden skills', () => {
  it('returns 0 chars for compact-based override, backtick/punctuation edits, and renamed subheadings', () => {
    const compactBody = skillCompactMd.replace(/^---\n[\s\S]*?\n---\n/, '').trim()
    expect(GenUI.componentReference(skillCompactMd, compactBody)).toBe('')

    const fullBody = skillMd.replace(/^---\n[\s\S]*?\n---\n/, '').trim()
    // Remove a backtick in table, tweak punctuation in carousel, rename ### subheadings
    const tweaked = fullBody
      .replace('- `table`：', '- table：')
      .replace('横向滚动轨道，最多 24 项', '横向滚动轨道, 最多 24 项')
      .replace('### 布局', '### Layout Components')
      .replace('### 展示', '### Display Components')
    expect(GenUI.componentReference(skillMd, tweaked)).toBe('')
  })

  it('still detects and injects minimal patch when a real component definition is deleted', () => {
    const fullBody = skillMd.replace(/^---\n[\s\S]*?\n---\n/, '').trim()
    const missingMapBullet = fullBody.replace(/- `locations` 必填[^\n]+\n/, '')
    const patch = GenUI.componentReference(skillMd, missingMapBullet)
    expect(patch).toContain('locations')
    expect(patch).not.toContain('- chart:')
  })

  it('accounts for genui:native within SYSTEM_PROMPT_BUDGET during assembly', async () => {
    const ctx = new Context()
    await mountSystemPrompt(ctx)
    ctx.provide('dshGo', { panel: () => () => {}, on: () => () => {}, refresh: () => {} } as never)
    const plugin = await ctx.plugin(GenUI, { fenceSection: 'strict' })
    const assembly = await ctx.systemPrompt.assemble({})
    const genuiSections = assembly.sections.filter(s => s.name.startsWith('genui:'))
    expect(renderPrompt({ ...assembly, sections: genuiSections }).length).toBeLessThanOrEqual(SYSTEM_PROMPT_BUDGET)
    await plugin.dispose()
  })
})
