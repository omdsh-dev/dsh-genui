import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import SkillRegistry from '@deepseek-ai/dsh-skill'
import * as GenUI from '../src/plugin/index.ts'
import { Config, resolveConfig } from '../src/plugin/config.ts'
import { mountSystemPrompt } from './helpers/host-session.ts'

function skillBody(path: string): string {
  return readFileSync(path, 'utf8').replace(/^---\n[\s\S]*?\n---\n/, '')
}

async function setup(config?: GenUI.GenuiPluginConfig | Record<string, unknown>) {
  const ctx = new Context()
  await mountSystemPrompt(ctx)
  await ctx.plugin(SkillRegistry)
  await ctx.plugin(GenUI, config as GenUI.GenuiPluginConfig)
  return ctx
}

describe('bundled skill mode', () => {
  it('defaults to full, accepts compact in the schema, and normalizes invalid values', () => {
    expect((Config(undefined) as Record<string, { get(): unknown }>).skillMode!.get()).toBe('full')
    expect((Config({ skillMode: 'compact' }) as Record<string, { get(): unknown }>).skillMode!.get()).toBe('compact')
    expect(() => Config({ skillMode: 'lean' })).toThrow()
    expect(resolveConfig().skillMode).toBe('full')
    expect(resolveConfig({ skillMode: 'compact' }).skillMode).toBe('compact')
    expect(resolveConfig({ skillMode: 'invalid' as never }).skillMode).toBe('full')
  })

  it('serves the complete bundled reference by default', async () => {
    const ctx = await setup()
    const skill = await ctx.skills.get('genui', {})
    expect(skill?.path).toBe(resolve('SKILL.md'))
    expect(skill?.resourceBase).toEqual({ kind: 'directory', path: resolve('.') })
    expect(skill?.content).toBe(skillBody('SKILL.md'))
  })

  it('serves the compact bundled reference while keeping the real resource directory', async () => {
    const ctx = await setup({ skillMode: 'compact' })
    const skill = await ctx.skills.get('genui', {})
    expect(skill?.path).toBe(resolve('SKILL.compact.md'))
    expect(skill?.resourceBase).toEqual({ kind: 'directory', path: resolve('.') })
    expect(skill?.content).toBe(skillBody('SKILL.compact.md'))
    expect(skill?.content.length).toBeLessThan(skillBody('SKILL.md').length)
  })

  it('applies mode changes on the next skill read without remounting', async () => {
    const ctx = new Context()
    await mountSystemPrompt(ctx)
    await ctx.plugin(SkillRegistry)
    let live: Record<string, { get(): unknown; [key: symbol]: unknown }> | undefined
    const plugin = {
      inject: GenUI.inject,
      Config: GenUI.Config,
      apply(inner: Context, config: unknown) {
        live = config as typeof live
        GenUI.apply(inner, config as GenUI.GenuiPluginConfig)
      },
    }
    await ctx.plugin(plugin, { skillMode: 'full' })
    const write = (value: string): void => {
      const ref = live!.skillMode as unknown as Record<symbol, (value: unknown) => void>
      ref[Symbol.for('cosmokit.volatile.write')]!(value)
    }
    expect((await ctx.skills.get('genui', {}))?.path).toBe(resolve('SKILL.md'))
    write('compact')
    const compact = await ctx.skills.get('genui', {})
    expect(compact?.path).toBe(resolve('SKILL.compact.md'))
    expect(compact?.content).toBe(skillBody('SKILL.compact.md'))
    write('full')
    expect((await ctx.skills.get('genui', {}))?.path).toBe(resolve('SKILL.md'))
  })
})
