import { describe, expect, it } from 'vitest'
import {
  DEFAULT_MERMAID_SIZE,
  MAX_MERMAID_HEIGHT,
  MAX_MERMAID_MAX_WIDTH,
  MIN_MERMAID_HEIGHT,
  MIN_MERMAID_MAX_WIDTH,
  isValidMermaidSize,
  normalizeMermaidSize,
} from '../src/shared/mermaid-size.ts'
import { Config, DEFAULT_GENUI_CONFIG, resolveConfig } from '../src/plugin/config.ts'

describe('Mermaid size configuration', () => {
  it('defaults to unlimited height (auto) with a 720px max width and 520px height limit', () => {
    expect(DEFAULT_MERMAID_SIZE).toEqual({ mode: 'auto', height: 520, overflow: 'scroll', maxWidth: 720 })
    expect(normalizeMermaidSize(undefined)).toEqual(DEFAULT_MERMAID_SIZE)
    expect(normalizeMermaidSize({ mermaidHeightMode: 'bogus', mermaidOverflow: 'zoom', mermaidHeight: 'tall', mermaidMaxWidth: -1 }))
      .toEqual(DEFAULT_MERMAID_SIZE)
  })

  it('normalizes valid values and clamps nothing silently out of range', () => {
    expect(normalizeMermaidSize({ mermaidHeightMode: 'fixed', mermaidHeight: 400, mermaidOverflow: 'scale', mermaidMaxWidth: 900 }))
      .toEqual({ mode: 'fixed', height: 400, overflow: 'scale', maxWidth: 900 })
    expect(normalizeMermaidSize({ mermaidHeight: MIN_MERMAID_HEIGHT, mermaidMaxWidth: MAX_MERMAID_MAX_WIDTH }))
      .toMatchObject({ height: MIN_MERMAID_HEIGHT, maxWidth: MAX_MERMAID_MAX_WIDTH })
    expect(normalizeMermaidSize({ mermaidHeight: MAX_MERMAID_HEIGHT + 1, mermaidMaxWidth: MIN_MERMAID_MAX_WIDTH - 1 }))
      .toMatchObject({ height: DEFAULT_MERMAID_SIZE.height, maxWidth: DEFAULT_MERMAID_SIZE.maxWidth })
    expect(normalizeMermaidSize({ mermaidHeight: Number.NaN, mermaidMaxWidth: 800.6 })).toMatchObject({ height: 520, maxWidth: 801 })
  })

  it('validates editable drafts', () => {
    expect(isValidMermaidSize({ height: 520, maxWidth: 720 })).toBe(true)
    expect(isValidMermaidSize({ height: 199, maxWidth: 720 })).toBe(false)
    expect(isValidMermaidSize({ height: 520, maxWidth: 1601 })).toBe(false)
    expect(isValidMermaidSize({ height: Number.NaN, maxWidth: 720 })).toBe(false)
  })

  it('exposes volatile plugin config fields with defaults and range checks', () => {
    const defaults = Config(undefined) as Record<string, { get(): unknown }>
    expect(defaults.mermaidHeightMode!.get()).toBe('auto')
    expect(defaults.mermaidHeight!.get()).toBe(520)
    expect(defaults.mermaidOverflow!.get()).toBe('scroll')
    expect(defaults.mermaidMaxWidth!.get()).toBe(720)
    const fixed = Config({ mermaidHeightMode: 'fixed', mermaidHeight: 360, mermaidOverflow: 'scale', mermaidMaxWidth: 800 }) as Record<string, { get(): unknown }>
    expect(fixed.mermaidHeightMode!.get()).toBe('fixed')
    expect(fixed.mermaidHeight!.get()).toBe(360)
    expect(fixed.mermaidOverflow!.get()).toBe('scale')
    expect(fixed.mermaidMaxWidth!.get()).toBe(800)
    expect(() => Config({ mermaidHeightMode: 'bounded' })).toThrow()
    expect(() => Config({ mermaidOverflow: 'zoom' })).toThrow()
    expect(() => Config({ mermaidHeight: 100 })).toThrow()
    expect(() => Config({ mermaidHeight: 3000 })).toThrow()
    expect(() => Config({ mermaidMaxWidth: 100 })).toThrow()
  })

  it('resolveConfig falls back on invalid values and carries the sizing fields', () => {
    expect(resolveConfig()).toEqual(DEFAULT_GENUI_CONFIG)
    expect(resolveConfig({ mermaidHeightMode: 'fixed', mermaidHeight: 300, mermaidOverflow: 'scale', mermaidMaxWidth: 1000 })).toMatchObject({
      mermaidHeightMode: 'fixed', mermaidHeight: 300, mermaidOverflow: 'scale', mermaidMaxWidth: 1000,
    })
    expect(resolveConfig({ mermaidHeightMode: 'bogus' as never, mermaidHeight: 'x' as never, mermaidOverflow: 'zoom' as never, mermaidMaxWidth: 9999 })).toEqual(DEFAULT_GENUI_CONFIG)
  })
})
