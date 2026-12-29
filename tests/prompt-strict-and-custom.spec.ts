import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { renderPrompt } from '@deepseek-ai/dsh-system-prompt'
import * as GenUI from '../src/plugin/index.ts'
import { mountSystemPrompt } from './helpers/host-session.ts'
import { Config, resolveConfig, DEFAULT_GENUI_CONFIG } from '../src/plugin/config.ts'
import {
  composeFenceText,
  composeReferenceText,
  customPromptCapacity,
  fitPromptText,
  GENUI_MINIMAL_SECTION_TEXT,
  GENUI_QUICK_REFERENCE,
  GENUI_SECTION_TEXT,
  GENUI_STRICT_SECTION_TEXT,
  strictSectionFromFull,
  validateCustomPrompt,
} from '../src/shared/fence-prompt.ts'
import {
  MAX_CUSTOM_PROMPT_CHARS,
  SYSTEM_PROMPT_BUDGET,
} from '../src/shared/prompt-limits.ts'

const FULL_HASH = '6bf5379246773e47989f9f739fc17b6a380ac4b029eb7747cd0fffdf22a0bcda'
const MINIMAL_HASH = '25f0a5e99a1971edc57bb1ddb0bfa0d3f409a39a7c40fb6d76adc482a99d4abe'

async function assemble(config?: GenUI.GenuiPluginConfig, skillTool = true) {
  const ctx = new Context()
  await mountSystemPrompt(ctx)
  if (skillTool) {
    const loader = { name: 'skill', parameters: { type: 'object', properties: { name: { type: 'string' } } }, output: { schema: { type: 'object', properties: { content: { type: 'string' } } } } }
    ctx.provide('tools', {
      register: () => () => {},
      get: (name: string) => name === 'skill' ? loader : undefined,
      getAll: () => [{ name: 'skill' }],
    } as never)
  }
  await ctx.plugin(GenUI, config)
  return { ctx, assembly: await ctx.systemPrompt.assemble({}) }
}

describe('strict fence tier and default compatibility', () => {
  it('pins the full and minimal texts against prompt drift', () => {
    expect(GENUI_SECTION_TEXT.length).toBe(1409)
    expect(createHash('sha256').update(GENUI_SECTION_TEXT).digest('hex')).toBe(FULL_HASH)
    expect(createHash('sha256').update(GENUI_MINIMAL_SECTION_TEXT).digest('hex')).toBe(MINIMAL_HASH)
  })

  it('derives strict from full with a graphic-able default rule and a component map', () => {
    expect(GENUI_STRICT_SECTION_TEXT).toBe(strictSectionFromFull(GENUI_SECTION_TEXT))
    expect(GENUI_STRICT_SECTION_TEXT).toContain('fenceSection: strict')
    expect(GENUI_STRICT_SECTION_TEXT).toContain('凡是可图形化的逻辑默认 MUST 出 dsh-ui 围栏')
    // mapping: flow / comparison / metrics / diagnosis
    expect(GENUI_STRICT_SECTION_TEXT).toContain('流程/链路/架构/状态机 → mermaid / steps / diagram')
    expect(GENUI_STRICT_SECTION_TEXT).toContain('排查诊断 → steps / diff / callout')
    expect(GENUI_STRICT_SECTION_TEXT).toContain('对比取舍/方案选型 → table / compare / choices')
    expect(GENUI_STRICT_SECTION_TEXT).toContain('指标/状态/进度/里程碑 → stat / progress / keyvalue / timeline')
    // true exceptions stay sparse
    expect(GENUI_STRICT_SECTION_TEXT).toContain('一句话事实、闲聊、用户明确要求纯文字')
    // no numeric KPI
    expect(GENUI_STRICT_SECTION_TEXT).toContain('无「每条必须出卡 / 至少 N 个组件」的数量 KPI')
    expect(GENUI_STRICT_SECTION_TEXT).not.toMatch(/至少\s*\d+\s*个组件/)
    expect(GENUI_STRICT_SECTION_TEXT).not.toContain('普通解释和短清单默认正文')
    // does not mutate full
    expect(GENUI_SECTION_TEXT).not.toContain('fenceSection: strict')
  })

  it('fits strict with the fallback reference inside the 3400 budget and preserves protected custom capacity floors', () => {
    const strictFence = composeFenceText({ fenceSection: 'strict', renderUiTool: true, customPrompt: '', promptMode: 'append' }, { skillAvailable: false, referenceUpdate: '' }) ?? ''
    const strictRef = composeReferenceText({ skillAvailable: false, referenceUpdate: '' }, strictFence)
    expect(strictFence.length + strictRef.length + 2).toBeLessThanOrEqual(SYSTEM_PROMPT_BUDGET)
    expect(customPromptCapacity({ fenceSection: 'strict', renderUiTool: true, promptMode: 'append' })).toBeGreaterThanOrEqual(500)
    expect(customPromptCapacity({ fenceSection: 'full', renderUiTool: true, promptMode: 'append' })).toBeGreaterThanOrEqual(700)
    expect(customPromptCapacity({ fenceSection: 'strict', renderUiTool: true, promptMode: 'append' }, { skillAvailable: true })).toBe(MAX_CUSTOM_PROMPT_CHARS)
    expect(customPromptCapacity({ fenceSection: 'full', renderUiTool: true, promptMode: 'append' }, { skillAvailable: true })).toBe(MAX_CUSTOM_PROMPT_CHARS)
    expect(customPromptCapacity({ fenceSection: 'full', renderUiTool: true, promptMode: 'override' })).toBe(MAX_CUSTOM_PROMPT_CHARS)
    expect(customPromptCapacity({ fenceSection: false, renderUiTool: true, promptMode: 'append' })).toBe(0)
  })

  it('includes field signatures for all recommended components in the fallback reference', () => {
    for (const component of [
      'chart', 'table', 'callout', 'stat', 'keyvalue', 'card', 'steps', 'choices', 'compare',
      'echart', 'diagram', 'mermaid', 'input', 'select', 'visual', 'diff', 'progress', 'timeline',
    ]) {
      expect(GENUI_QUICK_REFERENCE, `missing signature for ${component}`).toContain(`${component}:`)
    }
  })

  it('assembles strict guidance through the real plugin and keeps full the default', async () => {
    const { assembly } = await assemble({ fenceSection: 'strict' }, false)
    const text = assembly.sections.find(section => section.name === 'genui:fence')?.text ?? ''
    expect(text).toContain('fenceSection: strict')
    expect(text).toContain('流程/链路/架构/状态机 → mermaid / steps / diagram')
    expect(assembly.sections.find(section => section.name === 'genui:reference')?.text).toContain('## 组件词汇')
    const sections = assembly.sections.filter(section => section.name.startsWith('genui:'))
    expect(renderPrompt({ ...assembly, sections }).length).toBeLessThanOrEqual(SYSTEM_PROMPT_BUDGET)

    const { assembly: defaultAssembly } = await assemble()
    const { assembly: fullAssembly } = await assemble({ fenceSection: 'full' })
    expect(defaultAssembly.sections.find(s => s.name === 'genui:fence')?.text)
      .toBe(fullAssembly.sections.find(s => s.name === 'genui:fence')?.text)
  })
})

describe('custom prompt composition', () => {
  const base = { skillAvailable: false, referenceUpdate: '' }

  it('appends custom text after the base section and trims whitespace', () => {
    const text = composeFenceText({ fenceSection: 'full', renderUiTool: true, customPrompt: '  ALWAYS prefer diagrams.  ', promptMode: 'append' }, base)
    expect(text?.startsWith(GENUI_SECTION_TEXT.replace(GenUI.LOAD_GENUI_SKILL, 'Follow the GenUI reference in this system prompt.'))).toBe(true)
    expect(text?.endsWith('ALWAYS prefer diagrams.')).toBe(true)
    const ref = composeReferenceText(base, text)
    expect((text?.length ?? 0) + ref.length + 2).toBeLessThanOrEqual(SYSTEM_PROMPT_BUDGET)
  })

  it('override replaces the built-in section entirely', () => {
    const custom = 'You MUST use a mermaid diagram for every process explanation.'
    const text = composeFenceText({ fenceSection: 'strict', renderUiTool: true, customPrompt: custom, promptMode: 'override' }, base)
    expect(text).toBe(custom)
    expect(text).not.toContain('fenceSection: strict')
  })

  it('never injects anything when fenceSection is false, even with override', () => {
    expect(composeFenceText({ fenceSection: false, renderUiTool: true, customPrompt: 'hello', promptMode: 'override' }, base)).toBeUndefined()
    expect(composeFenceText({ fenceSection: false, renderUiTool: true, customPrompt: 'hello', promptMode: 'append' }, base)).toBeUndefined()
  })

  it('clips oversized appended text to the remaining 3400-character budget across all combinations', () => {
    const huge = 'x'.repeat(MAX_CUSTOM_PROMPT_CHARS)
    for (const fenceSection of ['full', 'strict', 'minimal', false] as const) {
      for (const promptMode of ['append', 'override'] as const) {
        for (const renderUiTool of [true, false]) {
          for (const skillAvailable of [true, false]) {
            const opts = { skillAvailable, referenceUpdate: '' }
            const text = composeFenceText({ fenceSection, renderUiTool, customPrompt: huge, promptMode }, opts) ?? ''
            const ref = composeReferenceText(opts, text)
            const total = text && ref ? text.length + ref.length + 2 : text.length + ref.length
            expect(total).toBeLessThanOrEqual(SYSTEM_PROMPT_BUDGET)
            if (fenceSection !== false) expect(text.endsWith('x')).toBe(true)
          }
        }
      }
    }
  })

  it('does not split surrogate pairs when clipping', () => {
    expect(fitPromptText('ab😀c', 3)).toBe('ab')
    expect(fitPromptText('abcdef', 3)).toBe('abc')
    expect(fitPromptText('abc', 10)).toBe('abc')
  })

  it('validates the 1200-character hard limit and per-tier capacity', () => {
    expect(validateCustomPrompt('a'.repeat(1200))).toEqual({ ok: true })
    expect(validateCustomPrompt('a'.repeat(1201))).toEqual({ ok: false, reason: 'too-long', length: 1201 })
    const capacity = customPromptCapacity({ fenceSection: 'strict', renderUiTool: true, promptMode: 'append' })
    expect(capacity).toBeLessThan(MAX_CUSTOM_PROMPT_CHARS)
  })

  it('exposes custom text through the plugin assembly in both modes', async () => {
    const { assembly } = await assemble({ fenceSection: 'full', customPrompt: 'CUSTOM HOOK', promptMode: 'append' }, false)
    const text = assembly.sections.find(section => section.name === 'genui:fence')?.text ?? ''
    expect(text).toContain('CUSTOM HOOK')
    expect(text).toContain('fenceSection: full')
    const sections = assembly.sections.filter(section => section.name.startsWith('genui:'))
    expect(renderPrompt({ ...assembly, sections }).length).toBeLessThanOrEqual(SYSTEM_PROMPT_BUDGET)

    const { assembly: overridden } = await assemble({ fenceSection: 'full', customPrompt: 'ONLY THIS', promptMode: 'override' }, false)
    expect(overridden.sections.find(section => section.name === 'genui:fence')?.text).toBe('ONLY THIS')
  })
})

describe('Config schema and live reads', () => {
  it('declares defaults, rejects unknown tiers and over-long prompts, accepts false', () => {
    const defaults = Config(undefined) as Record<string, { get(): unknown }>
    expect(defaults.fenceSection.get()).toBe('full')
    expect(defaults.renderUiTool.get()).toBe(true)
    expect(defaults.fenceFeedback.get()).toBe(true)
    expect(defaults.customPrompt.get()).toBe('')
    expect(defaults.promptMode.get()).toBe('append')
    const strict = Config({ fenceSection: 'strict' }) as Record<string, { get(): unknown }>
    expect(strict.fenceSection.get()).toBe('strict')
    const off = Config({ fenceSection: false }) as Record<string, { get(): unknown }>
    expect(off.fenceSection.get()).toBe(false)
    expect(() => Config({ fenceSection: 'nope' })).toThrow()
    expect(() => Config({ promptMode: 'merge' })).toThrow()
    expect(() => Config({ customPrompt: 'a'.repeat(1201) })).toThrow()
  })

  it('reads plain legacy objects and falls back safely on invalid input', () => {
    expect(resolveConfig()).toEqual(DEFAULT_GENUI_CONFIG)
    expect(resolveConfig({ fenceSection: 'minimal', renderUiTool: false, fenceFeedback: false })).toMatchObject({
      fenceSection: 'minimal', renderUiTool: false, fenceFeedback: false, customPrompt: '', promptMode: 'append',
    })
    expect(resolveConfig({ fenceSection: 'bogus' as never, promptMode: 'bogus' as never, customPrompt: 42 as never })).toEqual(DEFAULT_GENUI_CONFIG)
    expect(resolveConfig({ customPrompt: 'a'.repeat(2000) }).customPrompt.length).toBe(MAX_CUSTOM_PROMPT_CHARS)
  })

  it('reads the latest value from volatile references without remounting', async () => {
    const ctx = new Context()
    await mountSystemPrompt(ctx)
    const registered = new Map<string, unknown>()
    ctx.provide('tools', {
      register: (tool: unknown) => {
        const name = (tool as { name: string }).name
        registered.set(name, tool)
        return () => { registered.delete(name) }
      },
      get: () => undefined,
      getAll: () => [],
    } as never)
    const genui = await ctx.plugin(GenUI, { fenceSection: 'full' })
    expect([...registered.keys()].sort()).toEqual(['render_ui', 'validate_dsh_ui', 'write_visual_file'])
    // Simulate the Loader committing a volatile update into the live refs.
    const live = (ctx as unknown as { fiber?: { effectiveConfig?: Record<string, { get(): unknown; [k: symbol]: unknown }> } }).fiber?.effectiveConfig
    if (live === undefined) {
      // Older Cordis test harness: exercise resolveConfig with manually-created refs instead.
      const parsed = Config({ fenceSection: 'strict', customPrompt: 'LIVE' }) as unknown as Record<string, { get(): unknown; [k: symbol]: (v: unknown) => void }>
      const writeSym = Symbol.for('cosmokit.volatile.write')
      const cfg: Genui.GenuiPluginConfig = { get fenceSection() { return parsed.fenceSection!.get() as never }, get renderUiTool() { return parsed.renderUiTool!.get() as never }, get customPrompt() { return parsed.customPrompt!.get() as never }, get promptMode() { return parsed.promptMode!.get() as never } }
      expect(resolveConfig(cfg)).toMatchObject({ fenceSection: 'strict', customPrompt: 'LIVE' })
      parsed.fenceSection![writeSym]('minimal')
      parsed.renderUiTool![writeSym](false)
      expect(resolveConfig(cfg)).toMatchObject({ fenceSection: 'minimal', renderUiTool: false })
    }
    await genui.dispose()
    expect(registered.size).toBe(0)
  })

  it('applies live volatile config edits on the next assembly and tool sync without remounting', async () => {
    const ctx = new Context()
    await mountSystemPrompt(ctx)
    const registered = new Map<string, unknown>()
    ctx.provide('tools', {
      register: (tool: unknown) => {
        const name = (tool as { name: string }).name
        registered.set(name, tool)
        return () => { registered.delete(name) }
      },
      get: () => undefined,
      getAll: () => [],
    } as never)
    let live: Record<string, { get(): unknown; [k: symbol]: unknown }> | undefined
    const plugin = {
      inject: GenUI.inject,
      Config: GenUI.Config,
      apply(inner: Context, config: unknown) {
        live = config as typeof live
        GenUI.apply(inner, config as GenUI.GenuiPluginConfig)
      },
    }
    const fiber = await ctx.plugin(plugin, { fenceSection: 'full', customPrompt: '', promptMode: 'append' })
    expect(live).toBeDefined()
    expect([...registered.keys()].sort()).toEqual(['render_ui', 'validate_dsh_ui', 'write_visual_file'])
    const writeSym = Symbol.for('cosmokit.volatile.write') as unknown as symbol
    const write = (field: string, value: unknown): void => {
      (live![field] as unknown as Record<symbol, (v: unknown) => void>)[writeSym]!(value)
    }
    // Switch tier and append a custom prompt, then let the Loader notify the plugin.
    write('fenceSection', 'strict')
    write('customPrompt', 'LIVE CUSTOM PROMPT')
    ctx.emit('loader/volatile-update' as never, [] as never)
    const assembled = await ctx.systemPrompt.assemble({})
    const text = assembled.sections.find(section => section.name === 'genui:fence')?.text ?? ''
    expect(text).toContain('fenceSection: strict')
    expect(text).toContain('LIVE CUSTOM PROMPT')
    expect(text).toContain('流程/链路/架构/状态机 → mermaid / steps / diagram')
    // Turn render_ui off live: the registered tool disappears and its guidance is stripped.
    write('renderUiTool', false)
    ctx.emit('loader/volatile-update' as never, [] as never)
    expect([...registered.keys()].sort()).toEqual(['validate_dsh_ui', 'write_visual_file'])
    const noRender = (await ctx.systemPrompt.assemble({})).sections.find(section => section.name === 'genui:fence')?.text ?? ''
    expect(noRender).not.toContain('render_ui')
    // Override mode with fenceSection false removes the fence section entirely.
    write('fenceSection', false)
    const disabled = await ctx.systemPrompt.assemble({})
    expect(disabled.sections.find(section => section.name === 'genui:fence')).toBeUndefined()
    await fiber.dispose()
    expect(registered.size).toBe(0)
  })

  it('removes render_ui guidance from every tier when the tool is disabled', async () => {
    for (const fenceSection of ['full', 'minimal', 'strict'] as const) {
      const { assembly } = await assemble({ fenceSection, renderUiTool: false })
      const text = assembly.sections.find(section => section.name === 'genui:fence')!.text
      expect(text).not.toContain('render_ui')
    }
  })

  it('prunes validate_dsh_ui and render_ui guidance when validateVisible/renderUiVisible are false', () => {
    for (const fenceSection of ['full', 'strict', 'minimal'] as const) {
      const text = composeFenceText(
        { fenceSection, renderUiTool: true, customPrompt: '', promptMode: 'append' },
        { skillAvailable: false, referenceUpdate: '', renderUiVisible: false, validateVisible: false },
      ) ?? ''
      expect(text).toContain('dsh-ui')
      expect(text).not.toContain('render_ui')
      expect(text).not.toContain('validate_dsh_ui')
      expect(text).not.toContain('validated_json')
      expect(text).not.toContain('warning=block_markdown')
    }
  })
})
