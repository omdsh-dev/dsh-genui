import { GENUI_COMPUTED_CELL } from './spec.ts'
import type { GenuiComputedCell, GenuiTable } from './spec.ts'

type TableCell = GenuiTable['rows'][number][number]

const PLAIN_NUMBER_RE = /^[+-]?\d+(?:\.\d+)?$/
const CSV_FORMULA_PREFIX_RE = /^[\t\r]|^\s*[=+\-@]/

function isComputedCell(value: unknown): value is GenuiComputedCell {
  return value !== null && typeof value === 'object' && Object.hasOwn(value, GENUI_COMPUTED_CELL)
}

/** Display the same computed value in the table and in its exports. */
export function tableCellText(value: unknown): string {
  if (isComputedCell(value)) {
    return value.formatted
  }
  return String(value ?? '')
}

function neutralizeCsvFormula(value: unknown, text: string): string {
  if (typeof value === 'number' && Number.isFinite(value)) return text
  if (isComputedCell(value) && Number.isFinite(value.value)) return text
  if (PLAIN_NUMBER_RE.test(text)) return text
  return CSV_FORMULA_PREFIX_RE.test(text) ? `'${text}` : text
}

/** Markdown table text for the copy action (pipes escaped). */
export function tableToMarkdown(columns: string[], rows: Array<Array<TableCell>>): string {
  const escape = (v: unknown): string => String(v ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ')
  const head = `| ${columns.map(escape).join(' | ')} |`
  const rule = `| ${columns.map(() => '---').join(' | ')} |`
  const body = rows.map(row => `| ${columns.map((_c, i) => escape(tableCellText(row[i]))).join(' | ')} |`)
  return [head, rule, ...body].join('\n')
}

/** CSV text for the copy action, with formula neutralization and RFC 4180 quoting. */
export function tableToCsv(rows: Array<Array<TableCell>>): string {
  const cell = (v: unknown): string => {
    const s = neutralizeCsvFormula(v, tableCellText(v))
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }
  return rows.map(row => row.map(cell).join(',')).join('\n')
}
