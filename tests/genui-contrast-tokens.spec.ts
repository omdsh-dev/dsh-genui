import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { STANDALONE_THEME_CSS } from '../src/client/artifact/standalone-theme.ts'
import { resolvePalette } from '../src/client/blocks/diagram/theme.ts'
import { parseCssVariables } from './helpers/standalone.ts'

type RGB = [number, number, number]
type RGBA = [number, number, number, number]

function srgbToLinear(channel: number): number {
  const c = channel / 255
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
}

function relativeLuminance([r, g, b]: RGB): number {
  return 0.2126 * srgbToLinear(r) + 0.7152 * srgbToLinear(g) + 0.0722 * srgbToLinear(b)
}

function contrastRatio(a: RGB, b: RGB): number {
  const l1 = relativeLuminance(a)
  const l2 = relativeLuminance(b)
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)
}

function compositeOver(fg: RGBA, bg: RGB): RGB {
  const a = fg[3]
  return [
    fg[0] * a + bg[0] * (1 - a),
    fg[1] * a + bg[1] * (1 - a),
    fg[2] * a + bg[2] * (1 - a),
  ]
}

function parseColor(raw: string): RGBA {
  const value = raw.trim()
  if (value === 'transparent') return [0, 0, 0, 0]
  if (value === 'white') return [255, 255, 255, 1]
  if (value === 'black') return [0, 0, 0, 1]
  if (value.startsWith('#')) {
    const hex = value.slice(1)
    const full = hex.length === 3 ? hex.split('').map(ch => ch + ch).join('') : hex
    return [
      Number.parseInt(full.slice(0, 2), 16),
      Number.parseInt(full.slice(2, 4), 16),
      Number.parseInt(full.slice(4, 6), 16),
      1,
    ]
  }
  const rgbaMatch = /^rgba?\(([^)]+)\)$/i.exec(value)
  if (rgbaMatch !== null) {
    const parts = rgbaMatch[1]!.split(/[\s,/]+/).filter(Boolean)
    return [
      Number.parseFloat(parts[0]!),
      Number.parseFloat(parts[1]!),
      Number.parseFloat(parts[2]!),
      parts[3] === undefined ? 1 : Number.parseFloat(parts[3]!),
    ]
  }
  throw new Error(`Unsupported color literal: ${raw}`)
}

function splitTopLevel(input: string, sep: string): string[] {
  const out: string[] = []
  let depth = 0
  let start = 0
  for (let i = 0; i < input.length; i++) {
    const ch = input[i]
    if (ch === '(') depth++
    else if (ch === ')') depth--
    else if (ch === sep && depth === 0) {
      out.push(input.slice(start, i).trim())
      start = i + 1
    }
  }
  out.push(input.slice(start).trim())
  return out
}

function resolveExpression(expr: string, vars: Record<string, string>, depth = 0): string {
  if (depth > 20) throw new Error(`Cyclic CSS variable reference: ${expr}`)
  let current = expr.trim()
  while (current.includes('var(')) {
    const idx = current.indexOf('var(')
    let paren = 0
    let end = -1
    for (let i = idx + 3; i < current.length; i++) {
      if (current[i] === '(') paren++
      else if (current[i] === ')') {
        paren--
        if (paren === 0) { end = i; break }
      }
    }
    if (end === -1) throw new Error(`Unclosed var() in ${current}`)
    const inner = current.slice(idx + 4, end)
    const [name, ...fallbackParts] = splitTopLevel(inner, ',')
    const resolved = vars[name!] !== undefined
      ? resolveExpression(vars[name!]!, vars, depth + 1)
      : resolveExpression(fallbackParts.join(', '), vars, depth + 1)
    current = current.slice(0, idx) + resolved + current.slice(end + 1)
  }
  return current
}

function evalColor(expr: string, vars: Record<string, string>): RGBA {
  const resolved = resolveExpression(expr, vars).trim()
  if (resolved.startsWith('color-mix(')) {
    const inner = resolved.slice('color-mix('.length, -1)
    const parts = splitTopLevel(inner, ',')
    // color-mix(in srgb, <color1> <pct>%, <color2>)
    const first = parts[1]!
    const second = parts[2]!
    const pctMatch = /^(.*)\s+([\d.]+)%$/.exec(first)
    if (pctMatch === null) throw new Error(`Expected percentage in color-mix: ${resolved}`)
    const pct = Number.parseFloat(pctMatch[2]!) / 100
    const c1 = evalColor(pctMatch[1]!, vars)
    const c2 = evalColor(second, vars)
    const a1 = c1[3] * pct
    const a2 = c2[3] * (1 - pct)
    const a = a1 + a2
    if (a === 0) return [0, 0, 0, 0]
    return [
      (c1[0] * a1 + c2[0] * a2) / a,
      (c1[1] * a1 + c2[1] * a2) / a,
      (c1[2] * a1 + c2[2] * a2) / a,
      a,
    ]
  }
  return parseColor(resolved)
}

function loadThemeVars(mode: 'light' | 'dark'): Record<string, string> {
  const tokensCss = readFileSync(join(process.cwd(), 'src/client/tokens.module.css'), 'utf8')
  const hostLight = parseCssVariables(STANDALONE_THEME_CSS, ':root')
  const hostDark = parseCssVariables(STANDALONE_THEME_CSS, 'body[data-ds-dark-theme]')
  const dslLight = parseCssVariables(tokensCss, ':root, body')
  const dslDark = parseCssVariables(tokensCss, 'body[data-ds-dark-theme]')
  if (mode === 'light') return { ...hostLight, ...dslLight }
  return { ...hostLight, ...dslLight, ...hostDark, ...dslDark }
}

describe('global design tokens single source of truth', () => {
  it('lifts all --dsl-g-* tokens to tokens.module.css and removes duplicates from GenuiBlock, PlotBlock, and popover', () => {
    const tokensCss = readFileSync(join(process.cwd(), 'src/client/tokens.module.css'), 'utf8')
    const genuiCss = readFileSync(join(process.cwd(), 'src/client/GenuiBlock.module.css'), 'utf8')
    const plotCss = readFileSync(join(process.cwd(), 'src/client/PlotBlock.module.css'), 'utf8')
    const popoverTsx = readFileSync(join(process.cwd(), 'src/client/blocks/popover.tsx'), 'utf8')

    expect(tokensCss).toContain(':root, body {')
    expect(tokensCss).toContain('body[data-ds-dark-theme] {')
    expect(genuiCss).not.toMatch(/^\s*--dsl-g-[a-z0-9-]+\s*:/m)
    expect(plotCss).not.toMatch(/^\s*--dsl-g-[a-z0-9-]+\s*:/m)
    expect(popoverTsx).not.toContain('syncTheme')
    expect(popoverTsx).not.toContain('MutationObserver')
    expect(popoverTsx).not.toContain('--dsl-g-link')
  })
})

describe('WCAG 2.2 AA contrast regression checks', () => {
  for (const mode of ['light', 'dark'] as const) {
    it(`meets WCAG 2.2 AA (>= 4.5:1 text, >= 3:1 control border) in ${mode} theme`, () => {
      const vars = loadThemeVars(mode)
      const pageBg = compositeOver(evalColor('var(--dsw-alias-bg-base)', vars), [255, 255, 255])
      const surface = compositeOver(evalColor('var(--dsl-g-surface)', vars), pageBg)

      const accentWash = compositeOver(evalColor('color-mix(in srgb, var(--dsl-g-accent) var(--dsl-g-tint), transparent)', vars), surface)
      const successWash = compositeOver(evalColor('color-mix(in srgb, var(--dsw-alias-state-success-primary) var(--dsl-g-tint), transparent)', vars), surface)
      const warnWash = compositeOver(evalColor('color-mix(in srgb, var(--dsw-alias-state-warn-primary) var(--dsl-g-tint), transparent)', vars), surface)
      const dangerWash = compositeOver(evalColor('color-mix(in srgb, var(--dsw-alias-state-error-primary) var(--dsl-g-tint), transparent)', vars), surface)

      const inkAccent = compositeOver(evalColor('var(--dsl-g-ink-accent)', vars), surface)
      const inkSuccess = compositeOver(evalColor('var(--dsl-g-ink-success)', vars), surface)
      const inkWarn = compositeOver(evalColor('var(--dsl-g-ink-warn)', vars), surface)
      const inkDanger = compositeOver(evalColor('var(--dsl-g-ink-danger)', vars), surface)
      const inkMuted = compositeOver(evalColor('var(--dsl-g-ink-muted)', vars), surface)
      const accentFill = compositeOver(evalColor('var(--dsl-g-accent-fill)', vars), surface)
      const inkOnAccent = compositeOver(evalColor('var(--dsl-g-ink-on-accent)', vars), accentFill)
      const borderControl = compositeOver(evalColor('var(--dsl-g-border-control)', vars), surface)

      // Semantic badges, buttons, callout titles, statDelta, choices, gantt summaryNow
      expect(contrastRatio(inkAccent, accentWash), `${mode} ink-accent on wash`).toBeGreaterThanOrEqual(4.5)
      expect(contrastRatio(inkSuccess, successWash), `${mode} ink-success on wash`).toBeGreaterThanOrEqual(4.5)
      expect(contrastRatio(inkWarn, warnWash), `${mode} ink-warn on wash`).toBeGreaterThanOrEqual(4.5)
      expect(contrastRatio(inkDanger, dangerWash), `${mode} ink-danger on wash`).toBeGreaterThanOrEqual(4.5)
      expect(contrastRatio(inkMuted, surface), `${mode} ink-muted on surface`).toBeGreaterThanOrEqual(4.5)

      // Primary button, choices submit, gantt today pill, compare slider knob
      expect(contrastRatio(inkOnAccent, accentFill), `${mode} ink-on-accent on accent-fill`).toBeGreaterThanOrEqual(4.5)

      // Form control boundary (WCAG 2.2 SC 1.4.11 >= 3:1)
      expect(contrastRatio(borderControl, surface), `${mode} border-control on surface`).toBeGreaterThanOrEqual(3.0)

      // Gantt bars (default, success, warning, danger, muted)
      const ganttDefaultFill = compositeOver(evalColor('color-mix(in srgb, var(--dsl-g-accent) 86%, #0b1630)', vars), surface)
      const ganttSuccessFill = compositeOver(evalColor('color-mix(in srgb, var(--dsw-alias-state-success-primary) 56%, #042f14)', vars), surface)
      const ganttWarnFill = compositeOver(evalColor('color-mix(in srgb, var(--dsw-alias-state-warn-primary) 52%, #451a03)', vars), surface)
      const ganttDangerExpr = mode === 'dark'
        ? 'color-mix(in srgb, var(--dsw-alias-state-error-primary) 72%, #450a0a)'
        : 'color-mix(in srgb, var(--dsw-alias-state-error-primary) 86%, #450a0a)'
      const ganttDangerFill = compositeOver(evalColor(ganttDangerExpr, vars), surface)
      const ganttMutedFill = compositeOver(evalColor('color-mix(in srgb, var(--dsw-alias-label-secondary) 84%, #0f172a)', vars), surface)

      expect(contrastRatio(inkOnAccent, ganttDefaultFill), `${mode} gantt default bar`).toBeGreaterThanOrEqual(4.5)
      expect(contrastRatio([255, 255, 255], ganttSuccessFill), `${mode} gantt success bar`).toBeGreaterThanOrEqual(4.5)
      expect(contrastRatio([255, 255, 255], ganttWarnFill), `${mode} gantt warning bar`).toBeGreaterThanOrEqual(4.5)
      expect(contrastRatio([255, 255, 255], ganttDangerFill), `${mode} gantt danger bar`).toBeGreaterThanOrEqual(4.5)
      expect(contrastRatio(inkOnAccent, ganttMutedFill), `${mode} gantt muted bar`).toBeGreaterThanOrEqual(4.5)

      // Social post links & warning/error counters
      const socialLinkX = mode === 'light' ? parseColor('#0f6ebd') : parseColor('#5cc0ff')
      const socialLinkLi = mode === 'light' ? parseColor('#0a66c2') : parseColor('#70b5f9')
      const socialWarn = mode === 'light' ? parseColor('#946200') : parseColor('#f7b955')
      const socialError = mode === 'light' ? parseColor('#c41222') : parseColor('#ff7a80')
      expect(contrastRatio(compositeOver(socialLinkX, surface), surface), `${mode} social X link`).toBeGreaterThanOrEqual(4.5)
      expect(contrastRatio(compositeOver(socialLinkLi, surface), surface), `${mode} social LinkedIn link`).toBeGreaterThanOrEqual(4.5)
      expect(contrastRatio(compositeOver(socialWarn, surface), surface), `${mode} social warn`).toBeGreaterThanOrEqual(4.5)
      expect(contrastRatio(compositeOver(socialError, surface), surface), `${mode} social error`).toBeGreaterThanOrEqual(4.5)
    })
  }

  it('meets WCAG 2.2 AA (>= 4.5:1) for editorial diagram light and dark palettes', () => {
    for (const variant of ['editorial', 'dark'] as const) {
      const palette = resolvePalette(variant, undefined)
      const paper = compositeOver(parseColor(palette.paper), [255, 255, 255])
      const paper2 = compositeOver(parseColor(palette.paper2), [255, 255, 255])
      for (const [role, color] of [
        ['ink', palette.ink],
        ['muted', palette.muted],
        ['soft', palette.soft],
        ['accent', palette.accent],
        ['link', palette.link],
      ] as const) {
        const fg = compositeOver(parseColor(color), paper)
        expect(contrastRatio(fg, paper), `${variant} ${role} on paper`).toBeGreaterThanOrEqual(4.5)
        expect(contrastRatio(fg, paper2), `${variant} ${role} on paper2`).toBeGreaterThanOrEqual(4.5)
      }
    }
  })
})
