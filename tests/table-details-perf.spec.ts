import { describe, expect, it, vi } from 'vitest'

vi.mock('../src/client/table-details.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/client/table-details.ts')>()
  return {
    ...actual,
    prepareTableRows: vi.fn(actual.prepareTableRows),
    tableRowsForDetails: vi.fn(actual.tableRowsForDetails),
    isTableDetailReachable: vi.fn(actual.isTableDetailReachable),
  }
})

import * as tableDetails from '../src/client/table-details.ts'
import { processGenuiSpec } from '../src/client/guard.ts'
import { walkGenuiNodes } from '../src/client/walk-spec.ts'
import { collectHiddenKeys } from '../src/client/conditions.ts'
import type { GenuiSpec } from '../src/client/spec.ts'

function buildDetailedTableSpec(rowCount: number) {
  const columns = Array.from({ length: 8 }, (_, i) => `Col ${i + 1}`)
  const rows = Array.from({ length: rowCount }, (_, r) =>
    Array.from({ length: 8 }, (_, c) => `R${r + 1}C${c + 1}`),
  )
  const details = Array.from({ length: rowCount }, (_, r) => [
    { type: 'text', content: `Detail for row ${r + 1}` },
  ])
  return {
    items: [{ type: 'table', columns, rows, details }],
  }
}

describe('table detail reachability and linear repair complexity', () => {
  it('matches isTableDetailReachable across group header rows, bounds, object rows, and derived columns', () => {
    const groupedTable = {
      columns: ['Group / Item', 'Value', 'Note'],
      types: ['group', 'text', 'text'],
      rows: [
        ['Section A', '', ''],
        ['Item 1', '10', 'ok'],
        ['Section B', '', ''],
        ['Item 2', '20', 'ok'],
      ],
    }
    const groupedRows = tableDetails.tableRowsForDetails(groupedTable)
    for (const idx of [-1, 0, 1, 2, 3, 4, 10]) {
      expect(tableDetails.isTableRowDetailReachable(groupedRows, idx, groupedTable.types))
        .toBe(tableDetails.isTableDetailReachable(groupedTable, idx))
    }
    expect(tableDetails.isTableRowDetailReachable(groupedRows, 0, groupedTable.types)).toBe(false)
    expect(tableDetails.isTableRowDetailReachable(groupedRows, 1, groupedTable.types)).toBe(true)
    expect(tableDetails.isTableRowDetailReachable(groupedRows, 2, groupedTable.types)).toBe(false)
    expect(tableDetails.isTableRowDetailReachable(groupedRows, 3, groupedTable.types)).toBe(true)

    const objectTable = {
      columns: [{ key: 'name', title: 'Name' }, { key: 'score', title: 'Score' }],
      rows: [{ name: 'Alice', score: 95 }, { name: 'Bob', score: 88 }],
    }
    const objectRows = tableDetails.tableRowsForDetails(objectTable)
    expect(objectRows).toEqual([['Alice', 95], ['Bob', 88]])
    expect(tableDetails.isTableRowDetailReachable(objectRows, 0)).toBe(true)
    expect(tableDetails.isTableRowDetailReachable(objectRows, 1)).toBe(true)
    expect(tableDetails.isTableRowDetailReachable(objectRows, 2)).toBe(false)

    const derivedTable = {
      rows: [
        ['Name', 'Score'],
        ['Alice', 95],
      ],
    }
    const derivedRows = tableDetails.tableRowsForDetails(derivedTable)
    expect(derivedRows).toEqual([['Alice', 95]])
    expect(tableDetails.isTableRowDetailReachable(derivedRows, 0)).toBe(true)
    expect(tableDetails.isTableRowDetailReachable(derivedRows, 1)).toBe(false)
  })

  it('preserves group header suppression, extra-detail truncation, and invalid detail diagnostics', () => {
    const raw = {
      items: [{
        type: 'table',
        columns: ['Category', 'Metric'],
        types: ['group', 'text'],
        rows: [
          ['Group 1', ''],
          ['Row 1', '100'],
          ['Row 2', '200'],
        ],
        details: [
          [{ type: 'text', content: 'Should be suppressed on group header' }],
          [{ type: 'text', content: 'Visible detail' }],
          null,
          [{ type: 'text', content: 'Extra detail beyond row count' }],
        ],
      }],
    }
    const result = processGenuiSpec(raw)
    expect(result.errors.some(e => e.includes('details must not contain more entries than rows'))).toBe(true)
    const table = result.repaired?.items[0]
    expect(table?.type).toBe('table')
    if (table?.type === 'table') {
      expect(table.details).toHaveLength(3)
      expect(table.details?.[0]).toBeNull()
      expect(table.details?.[1]).toEqual([{ type: 'text', content: 'Visible detail' }])
      expect(table.details?.[2]).toBeNull()
    }
  })

  it('handles non-array detail items and condition visibility inside reachable details', () => {
    const raw = {
      items: [
        { type: 'select', id: 'mode', options: ['a', 'b'] },
        {
          type: 'table',
          columns: ['Name', 'Val'],
          types: ['group', 'text'],
          rows: [
            ['Header', ''],
            ['Data', '1'],
          ],
          details: [
            'not-an-array',
            [{ type: 'input', id: 'secret', label: 'Secret', when: { field: 'mode', op: 'eq', value: 'b' } }],
          ],
        },
      ],
    }
    const result = processGenuiSpec(raw)
    // Group header row detail is unreachable so non-array entry on row 0 is skipped by validator.
    expect(result.errors).toEqual([])
    expect(result.repaired).not.toBeNull()
    const hidden = collectHiddenKeys(result.repaired!.items, { fields: { mode: 'a' }, answers: {}, multiAnswers: {} })
    expect(hidden.has('secret')).toBe(true)
    const visible = collectHiddenKeys(result.repaired!.items, { fields: { mode: 'b' }, answers: {}, multiAnswers: {} })
    expect(visible.has('secret')).toBe(false)
  })

  it('does not call tableRowsForDetails when table has no details', () => {
    const tableRowsSpy = vi.mocked(tableDetails.tableRowsForDetails)
    tableRowsSpy.mockClear()

    const spec: GenuiSpec = {
      items: [{
        type: 'table',
        columns: ['A', 'B'],
        rows: [['1', '2'], ['3', '4']],
      }],
    }
    const visited: string[] = []
    walkGenuiNodes(spec, node => visited.push(node.type))
    collectHiddenKeys(spec.items, { fields: {}, answers: {}, multiAnswers: {} })
    expect(visited).toEqual(['table'])
    expect(tableRowsSpy).not.toHaveBeenCalled()
  })

  it('keeps table row repair count constant (O(1) passes, not O(R)) as row count scales', () => {
    const prepareSpy = vi.mocked(tableDetails.prepareTableRows)
    const rowsForDetailsSpy = vi.mocked(tableDetails.tableRowsForDetails)
    const reachableSpy = vi.mocked(tableDetails.isTableDetailReachable)

    prepareSpy.mockClear()
    rowsForDetailsSpy.mockClear()
    reachableSpy.mockClear()
    const small = processGenuiSpec(buildDetailedTableSpec(10))
    const smallCalls = prepareSpy.mock.calls.length + rowsForDetailsSpy.mock.calls.length
    expect(small.errors).toEqual([])
    expect(reachableSpy).not.toHaveBeenCalled()

    prepareSpy.mockClear()
    rowsForDetailsSpy.mockClear()
    reachableSpy.mockClear()
    const large = processGenuiSpec(buildDetailedTableSpec(50))
    const largeCalls = prepareSpy.mock.calls.length + rowsForDetailsSpy.mock.calls.length
    expect(large.errors).toEqual([])
    expect(reachableSpy).not.toHaveBeenCalled()

    // Hoisting repair out of row loops ensures the total number of full-table repairs
    // per processGenuiSpec is invariant to row count R (previously 814 calls for 50 rows).
    expect(largeCalls).toBe(smallCalls)
    expect(largeCalls).toBeLessThanOrEqual(20)
  })
})
