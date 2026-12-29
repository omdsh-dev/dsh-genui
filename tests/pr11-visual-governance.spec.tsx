import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { render, fireEvent } from '@testing-library/react'
import { GenuiBlock } from '../src/client/GenuiBlock.tsx'
import { CheckboxNode } from '../src/client/blocks/checkbox.tsx'
import { CodeBlock, JsonTree } from '../src/client/standalone/primitive-adapter.tsx'
import type { AnswersState } from '../src/client/blocks/context.ts'

function readCss(rel: string): string {
  return readFileSync(join(process.cwd(), rel), 'utf8')
}

function makeAnswers(overrides: Partial<AnswersState> = {}): AnswersState {
  return {
    answers: {},
    multiAnswers: {},
    fields: {},
    computed: {},
    secretFields: new Set(),
    invalidNumericFields: new Set(),
    hidden: new Set(),
    conditionHidden: new Set(),
    registry: { members: new Map(), groups: [] },
    locked: false,
    round: 0,
    setAnswer: vi.fn(),
    setMultiAnswer: vi.fn(),
    setField: vi.fn(),
    visualStates: {},
    setVisualState: vi.fn(),
    clear: vi.fn(),
    setLocked: vi.fn(),
    ...overrides,
  }
}

describe('PR-11 visual system governance', () => {
  it('locks CheckboxNode when answers.locked is true', () => {
    const onAction = vi.fn()
    const answers = makeAnswers({ locked: true })
    const { getByRole } = render(
      <CheckboxNode
        node={{ type: 'checkbox', id: 'agree', label: '同意条款', checked: false }}
        onAction={onAction}
        answers={answers}
      />,
    )
    const input = getByRole('checkbox') as HTMLInputElement
    expect(input.disabled).toBe(true)
    fireEvent.click(input)
    expect(input.checked).toBe(false)
    expect(onAction).not.toHaveBeenCalled()
    expect(answers.setField).not.toHaveBeenCalled()
  })

  it('renders a static warning SVG icon inside truncatedFooter', () => {
    const { container } = render(
      <GenuiBlock
        spec={{ items: [{ type: 'text', text: '截断示例' }] }}
        truncated
      />,
    )
    const notice = container.querySelector('[data-genui-truncated-notice]')
    expect(notice).not.toBeNull()
    const svg = notice?.querySelector('svg[aria-hidden="true"]')
    expect(svg).not.toBeNull()
  })

  it('applies explicit button styling classes to standalone CodeBlock and JsonTree buttons', () => {
    const { container: codeContainer } = render(<CodeBlock code="const a = 1" lang="ts" />)
    const codeBtn = codeContainer.querySelector('button')
    expect(codeBtn).not.toBeNull()
    expect(codeBtn?.className.length).toBeGreaterThan(0)

    const { container: jsonContainer } = render(<JsonTree data={{ ok: true }} label="响应" copyable />)
    const jsonButtons = Array.from(jsonContainer.querySelectorAll('button'))
    expect(jsonButtons.length).toBe(2)
    for (const btn of jsonButtons) {
      expect(btn.className.length).toBeGreaterThan(0)
    }
  })

  it('removes left accent bars, fixes quizSummaryBar, and unifies peer surfaces', () => {
    const mainCss = readCss('src/client/GenuiBlock.module.css')
    const mapCss = readCss('src/client/blocks/map.module.css')
    const plotCss = readCss('src/client/PlotBlock.module.css')
    const ganttCss = readCss('src/client/blocks/gantt.module.css')
    const scheduleCss = readCss('src/client/blocks/schedule.module.css')
    const compareCss = readCss('src/client/blocks/compare.module.css')
    const socialCss = readCss('src/client/blocks/social-post.module.css')
    const choicesCss = readCss('src/client/blocks/choices.module.css')

    // No colored left accent bars on detailBody or map location
    expect(mainCss).not.toMatch(/\.detailBody\s*\{[^}]*inset 2px 0/)
    expect(mapCss).not.toMatch(/inset 3px 0/)

    // quizSummaryBar uses valid color token instead of percentage --dsl-g-tint
    const quizBar = /\.quizSummaryBar\s*\{([^}]*)\}/.exec(mainCss)
    expect(quizBar?.[1]).not.toMatch(/background:\s*var\(--dsl-g-tint/)
    expect(quizBar?.[1]).toMatch(/background:\s*var\(--dsl-g-hover/)

    // .button:disabled keeps cursor: not-allowed without pointer-events: none
    const btnDisabled = /\.button:disabled\s*\{([^}]*)\}/.exec(mainCss)
    expect(btnDisabled?.[1]).toMatch(/cursor:\s*not-allowed/)
    expect(btnDisabled?.[1]).not.toMatch(/pointer-events:\s*none/)

    // .linkText does not use misleading accent blue
    const linkText = /\.linkText\s*\{([^}]*)\}/.exec(mainCss)
    expect(linkText?.[1]).not.toMatch(/--dsl-g-ink-accent/)

    // All 5 in-card de-boxing rules exist
    expect(ganttCss).toMatch(/:global\(\[data-genui-card\]\)\s*\.shell/)
    expect(scheduleCss).toMatch(/:global\(\[data-genui-card\]\)\s*\.shell/)
    expect(compareCss).toMatch(/:global\(\[data-genui-card\]\)\s*\.frame/)
    expect(socialCss).toMatch(/:global\(\[data-genui-card\]\)\s*\.social/)
    expect(mainCss).toMatch(/\.card\s+\.media\s*\{/)

    // Top-level surfaces use --dsl-g-surface
    expect(plotCss).toMatch(/\.block\s*\{[^}]*background:\s*var\(--dsl-g-surface\)/)
    expect(choicesCss).toMatch(/\.list\s*\{[^}]*background:\s*var\(--dsl-g-surface\)/)
    expect(ganttCss).toMatch(/\.shell\s*\{[^}]*background:\s*var\(--dsl-g-surface\)/)
  })

  it('tokenizes TemplateDrawer font sizes and adds reduced-motion to ViewportControls', () => {
    const drawerCss = readCss('src/client/TemplateDrawer.module.css')
    const viewportCss = readCss('src/client/a11y/ViewportControls.module.css')

    expect(drawerCss).not.toMatch(/font-size:\s*1[123]px\s*;/)
    expect(viewportCss).toMatch(/var\(--dsl-g-dur-fast/)
    expect(viewportCss).toMatch(/var\(--dsl-g-ring/)
    expect(viewportCss).not.toMatch(/box-shadow:\s*0 0 0 4px/)
    expect(viewportCss).toMatch(/@media\s*\(prefers-reduced-motion:\s*reduce\)/)
  })
})
