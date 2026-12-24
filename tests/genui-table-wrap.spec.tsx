// @vitest-environment jsdom
// `table.wrap: true` — opt-in prose layout for long-text tables (#382).
//
// Why opt-in: the data-table voice (`.table { width: max-content }` +
// `white-space: nowrap` on th/td, with `.tableWrap` scrolling on overflow) is
// deliberate and was itself a fix (#326). A grid of short values should stay
// compact. But when a column carries full sentences, that same layout stretches
// the table past the message column and the reader has to drag a horizontal
// scrollbar to see the rest of the row.
//
// The contract pinned here:
//   1. `wrap: true` puts the prose marker on the scroll wrapper, so the
//      stylesheet's descendant rules take effect;
//   2. omitting `wrap` (or `false`) keeps the exact DOM a data table had — no
//      extra class, no layout change;
//   3. the stylesheet declares the prose layout with the two guards that keep
//      #326's column-collapse bug from coming back: wrapping long tokens with
//      a readable minimum column width;
//   4. the base data-table rules are still intact (nowrap + max-content).
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { GenuiBlock } from '../src/client/GenuiBlock.tsx'
import type { GenuiSpec } from '../src/client/spec.ts'
import { processGenuiSpec } from '../src/client/guard.ts'

afterEach(cleanup)

/** A sentence-length cell: exactly the content that used to force a scrollbar. */
const LONG_CELL = '复制 bili-duty 那份清单成 ~/.dsh/profiles/bili-duty-xj/，追加 llm-pi-ai 条目，重启后 headless 会话才会用这份配置。'

function proseSpec(wrap?: boolean): GenuiSpec {
  const table = {
    type: 'table' as const,
    columns: ['方案', '具体改动'],
    rows: [
      ['另建一个 profile（推荐）', LONG_CELL],
      ['真能修的路', '把清单直接加到 desktop profile 的 cordis.patch.yml 里'],
    ],
    ...(wrap === undefined ? {} : { wrap }),
  }
  return { items: [table] }
}

/** The table's direct parent is the scroll wrapper (`.tableWrap`). */
function wrapperOf(container: HTMLElement): HTMLElement {
  const table = container.querySelector('table')
  expect(table).not.toBeNull()
  return table!.parentElement as HTMLElement
}

describe('table.wrap default prose layout and wrap: false opt-out', () => {
  it('validates the public boolean field and preserves both true and explicit false', () => {
    // New rule: tables wrap prose text columns by default (`wrap !== false`), so
    // `guard.ts` must preserve explicit `wrap: false` for dense numeric-only wide tables.
    for (const wrap of [true, false]) {
      const result = processGenuiSpec(proseSpec(wrap))
      expect(result.errors).toEqual([])
      expect(result.spec?.items[0]).toMatchObject({ type: 'table', wrap })
    }
    const value = proseSpec(true)
    expect(processGenuiSpec({ items: [{ ...value.items[0], wrap: 'true' }] }).errors.join(' ')).toContain('wrap')
  })
  it('marks the scroll wrapper by default and when wrap is true', () => {
    for (const spec of [proseSpec(), proseSpec(true)]) {
      const { container } = render(<GenuiBlock spec={spec} />)
      expect(wrapperOf(container).className).toContain('tableWrapProse')
    }
  })

  it('uses the nowrap data-table DOM when wrap is explicitly false', () => {
    const { container } = render(<GenuiBlock spec={proseSpec(false)} />)
    expect(wrapperOf(container).className).not.toContain('tableWrapProse')
  })

  it('renders the same cells in both modes (wrap is layout only)', () => {
    const wrapped = render(<GenuiBlock spec={proseSpec(true)} />).container
    const plain = render(<GenuiBlock spec={proseSpec()} />).container
    expect(wrapped.textContent).toBe(plain.textContent)
    expect(wrapped.querySelectorAll('td')).toHaveLength(plain.querySelectorAll('td').length)
    // No cell-level marker changes: wrapping is the table's mode, not a rewrite
    // of each cell's whitespace contract (tdMultiline/tdCode stay untouched).
    expect(wrapped.querySelectorAll('td[class*="tdMultiline"]')).toHaveLength(0)
    expect(wrapped.querySelectorAll('td[class*="tdCode"]')).toHaveLength(0)
  })

  it('keeps multi-line cells on their own whitespace rules under wrap', () => {
    const { container } = render(<GenuiBlock spec={{
      items: [{ type: 'table', columns: ['A', 'B'], rows: [['x', '第一行\n第二行']], wrap: true }],
    }} />)
    const td = container.querySelectorAll('td')[1]!
    expect(td.className).toContain('tdMultiline')
  })

  it('keeps numeric columns on one line in default prose mode and omits marker when wrap is false', () => {
    const { container } = render(<GenuiBlock spec={{
      items: [{ type: 'table', columns: ['日期', '金额'], rows: [['2026-12-08', '1,234,567.89']] }],
    }} />)
    // ISO dates and numeric columns stay nowrap under default prose wrapping.
    const cells = container.querySelectorAll('td')
    expect(cells[0]!.className).toContain('tdNumNowrap')
    expect(cells[1]!.className).toContain('tdNumNowrap')
    const plain = render(<GenuiBlock spec={{
      items: [{ type: 'table', columns: ['金额'], rows: [['1,234,567.89']], wrap: false }],
    }} />).container
    expect(plain.querySelectorAll('td')[0]!.className).not.toContain('tdNumNowrap')
  })

  it('pins the numeric nowrap rule next to the prose box', () => {
    const css = readFileSync(join(process.cwd(), 'src/client/GenuiBlock.module.css'), 'utf8')
    // Numeric columns keep single-line values under the prose rule.
    expect(css).toMatch(/\.tableWrapProse > \.table td\.tdNumNowrap\s*\{[^}]*white-space:\s*nowrap[^}]*overflow-wrap:\s*normal/)
  })

  it('pins the prose stylesheet contract and the #326 guards', () => {
    // jsdom does not compute CSS-module styles, so the contract is asserted on
    // the stylesheet source — same approach as the #249/#326 regression specs.
    const css = readFileSync(join(process.cwd(), 'src/client/GenuiBlock.module.css'), 'utf8')
    // The prose table tracks its container instead of sizing to max-content.
    expect(css).toMatch(/\.tableWrapProse > \.table\s*\{[^}]*width:\s*100%[^}]*min-width:\s*0[^}]*table-layout:\s*auto/)
    // Long tokens participate in intrinsic sizing; the readable floor, rather
    // than preserving an unbreakable token, protects narrow columns.
    expect(css).toMatch(/\.tableWrapProse > \.table[^{}]*\{[^}]*white-space:\s*normal[^}]*overflow-wrap:\s*anywhere[^}]*min-width:\s*6em/)
    // The data-table defaults (#326) stay untouched by the opt-in.
    expect(css).toMatch(/\.table\s*\{[^}]*width:\s*max-content[^}]*min-width:\s*100%/)
    expect(css).toMatch(/\.table th\s*\{[^}]*white-space:\s*nowrap/)
    expect(css).toMatch(/\.table td\s*\{[^}]*white-space:\s*nowrap/)
    // Prose inline code wraps across lines: each fragment closes its own box
    // and opts out of backdrop-filter so glass skins never blur across sibling text.
    expect(css).toMatch(/\.tableWrapProse > \.table[^{}]*\.inlineCode\s*\{[^}]*box-decoration-break:\s*clone[^}]*backdrop-filter:\s*none/)
  })
})
