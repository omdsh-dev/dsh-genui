// Regression tests for CSV export formula neutralization (CWE-1236) and
// RFC 4180 carriage-return (\r) quoting in tableToCsv.
import { describe, expect, it } from 'vitest'
import { repairGenuiSpec } from '../src/client/guard.ts'
import { GENUI_COMPUTED_CELL } from '../src/client/spec.ts'
import type { GenuiComputedCell } from '../src/client/spec.ts'
import { tableToCsv } from '../src/client/table-export.ts'

describe('tableToCsv: formula neutralization and RFC 4180 CR escaping', () => {
  it('neutralizes formula trigger prefixes (=, +, -, @, \\t, \\r) and leading-whitespace formulas', () => {
    const csv = tableToCsv([
      ['eq', '=1+1'],
      ['plus', '+SUM(1,2)'],
      ['minus', '-1+1'],
      ['at', '@SUM(1,2)'],
      ['tab', '\t=1+1'],
      ['cr-start', '\r=1+1'],
      ['leading-space', '  =1+1'],
      ['leading-space-minus', ' -1+1'],
    ])
    const lines = csv.split('\n')
    expect(lines[0]).toBe("eq,'=1+1")
    expect(lines[1]).toBe('plus,"\'+SUM(1,2)"')
    expect(lines[2]).toBe("minus,'-1+1")
    expect(lines[3]).toBe('at,"\'@SUM(1,2)"')
    expect(lines[4]).toBe("tab,'\t=1+1")
    expect(lines[5]).toBe('cr-start,"\'\r=1+1"')
    expect(lines[6]).toBe("leading-space,'  =1+1")
    expect(lines[7]).toBe("leading-space-minus,' -1+1")
  })

  it('quotes cells containing carriage return (\\r) and escapes embedded double quotes', () => {
    const csv = tableToCsv([
      ['cr', 'safe\r=1+1'],
      ['cr-quote', 'a"b\rc'],
      ['formula-cr', '=HYPERLINK("https://evil.example","click")\r\nnext'],
    ])
    expect(csv).toBe([
      'cr,"safe\r=1+1"',
      'cr-quote,"a""b\rc"',
      'formula-cr,"\'=HYPERLINK(""https://evil.example"",""click"")\r\nnext"',
    ].join('\n'))
  })

  it('preserves legitimate signed numbers, native numbers, and GenuiComputedCell values', () => {
    const computedNegative: GenuiComputedCell = {
      [GENUI_COMPUTED_CELL]: true,
      value: -1234.5,
      formatted: '-1,234.50',
    }
    const computedSigned: GenuiComputedCell = {
      [GENUI_COMPUTED_CELL]: true,
      value: 5.6,
      formatted: '+5.6%',
    }
    const csv = tableToCsv([
      ['native-neg', -42.5],
      ['native-pos', 100],
      ['str-neg', '-42.5'],
      ['str-pos', '+5.6'],
      ['computed-neg', computedNegative],
      ['computed-pos', computedSigned],
    ])
    expect(csv.split('\n')).toEqual([
      'native-neg,-42.5',
      'native-pos,100',
      'str-neg,-42.5',
      'str-pos,+5.6',
      'computed-neg,"-1,234.50"',
      'computed-pos,+5.6%',
    ])
  })

  it('hardens end-to-end repairGenuiSpec -> tableToCsv output against formula and CR injection', () => {
    const repaired = repairGenuiSpec({
      items: [{
        type: 'table',
        export: true,
        columns: ['Item', 'Note'],
        rows: [
          ['eq', '=1+1'],
          ['plus', '+SUM(1,2)'],
          ['minus', '-1+1'],
          ['at', '@SUM(1,2)'],
          ['tab', '\t=1+1'],
          ['cr', 'safe\r=1+1'],
        ],
      }],
    })!
    const csv = tableToCsv((repaired.items[0] as { rows: Array<Array<string | number>> }).rows)
    const lines = csv.split('\n')
    expect(lines).toHaveLength(6)
    // First 5 rows: second column must not start with unneutralized formula trigger after unquoting.
    for (let i = 0; i < 5; i++) {
      const col2 = lines[i]!.slice(lines[i]!.indexOf(',') + 1)
      const unquoted = col2.startsWith('"') && col2.endsWith('"')
        ? col2.slice(1, -1).replace(/""/g, '"')
        : col2
      expect(unquoted.startsWith("'")).toBe(true)
    }
    // 6th row: cell containing \r must be wrapped in double quotes per RFC 4180.
    expect(lines[5]).toBe('cr,"safe\r=1+1"')
  })
})
